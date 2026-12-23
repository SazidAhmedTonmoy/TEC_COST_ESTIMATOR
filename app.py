#Main Code

from __future__ import annotations

from conest_app import __version__, takeoffs

import argparse
import gzip
from functools import lru_cache
import time
import sys
import json
import mimetypes
import os
import re
import sqlite3
import socket
import uuid
import tempfile
import threading
import traceback
import webbrowser
from zipfile import BadZipFile
from openpyxl.utils.exceptions import InvalidFileException
from email.parser import BytesParser
from email.policy import default as email_policy
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

from conest_app.catalog_match import interpret_request
from conest_app.catalog import (
    catalog_overview,
    create_manual_catalog_item,
    get_catalog_item,
    list_import_issues,
    list_sources,
    search_catalog,
    update_manual_catalog_item,
)
from conest_app.database import write_lock, connect, database_path, get_settings, initialize, update_settings
from conest_app.exporter import default_export_name, export_estimate
from conest_app.importer import import_workbook
from conest_app.projects import (
    add_catalog_line,
    calculate_project,
    create_project,
    delete_project_line,
    delete_project,
    list_projects,
    save_manual_estimate_item,
    update_project,
    update_project_line,
)
from conest_app.taxonomy import CATALOG_CATEGORIES, WORK_TYPES
from conest_app.utils import clean_text, safe_filename, utc_now
from conest_app.http_workspace import WorkspaceHTTP
from conest_app.http_productivity import ProductivityHTTP
from conest_app.productivity import capture_price
from conest_app import accounts, backups, import_preview
from conest_app.accounts import AccessError
from conest_app.workspace import update_workflow, register_project, visible_projects, check_revision, get_project


ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
IMPORT_DIR = ROOT / "data" / "imports"
EXPORT_DIR = ROOT / "data" / "exports"
MAX_UPLOAD_BYTES = 80 * 1024 * 1024
IMPORT_SLOTS = threading.BoundedSemaphore(2)

@lru_cache(maxsize=20)
def _public_asset_bytes(filename: str, modified_ns: int, size: int, compress: bool) -> bytes:
    """Only immutable-by-mtime public assets. No private exports enter this cache."""
    data=Path(filename).read_bytes()
    return gzip.compress(data, compresslevel=5, mtime=0) if compress else data


def _accepts_gzip(header: str) -> bool:
    for piece in header.lower().split(','):
        coding,*params=piece.strip().split(';')
        if coding not in ('gzip','*'):
            continue
        quality=1.0
        for param in params:
            param=param.strip()
            if param.startswith('q='):
                try: quality=float(param[2:])
                except ValueError: quality=0.0
        if quality>0: return True
    return False



class ApiError(Exception):
    def __init__(self, status: int, message: str):
        self.status = status
        self.message = message
        super().__init__(message)


class ConEstHandler(ProductivityHTTP, WorkspaceHTTP, BaseHTTPRequestHandler):
    server_version = f"TECFlow/{__version__}"

    def send_response(self, code, message=None):
        if code >= 200:
            self._runtime_response_status = code
        super().send_response(code, message)

    def setup(self):
        super().setup()
        self.connection.settimeout(120)

    def parse_request(self):
        valid=super().parse_request()
        self._request_started=time.perf_counter()
        return valid

    def log_message(self, fmt: str, *args: object) -> None:
        message=re.sub(r"/share/project/[A-Za-z0-9_-]+", "/share/project/[redacted]", fmt % args)
        print(f"[{self.log_date_time_string()}] {self.address_string()} {message}")

    def _security_headers(self) -> None:
        started=getattr(self,'_request_started',None)
        if started is not None:
            elapsed=(time.perf_counter()-started)*1000
            self.send_header('Server-Timing',f'request;dur={elapsed:.1f}')
            if elapsed>=2000 and self.path.startswith('/api/'):
                print(f'ConEst slow request pid={os.getpid()} {self.command} {urlparse(self.path).path} {elapsed:.0f}ms',file=sys.stderr,flush=True)
        if self.response_cookie:
            self.send_header('Set-Cookie', self.response_cookie)
            self.response_cookie = None
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        # Allow WASM compilation only inside the pinned OCR worker. The page
        # and all other application routes retain the existing script policy.
        from conest_app.browser_ocr_assets import is_ocr_worker
        if is_ocr_worker(urlparse(self.path).path):
            policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'none'"
        else:
            policy = ("default-src 'self'; img-src 'self' data:; style-src 'self'"
                      + (" 'unsafe-inline'" if self.path.startswith("/tenders") else "")
                      + "; script-src 'self'; connect-src 'self'; worker-src 'self'")
        self.send_header("Content-Security-Policy", policy)

    def _send_json(self, payload: object, status: int = 200) -> None:
        payload = self._public_payload(payload)
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if status == 503:
            self.send_header('Retry-After', '2')
        self._security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path: Path, download_name: str | None = None) -> None:
        if not path.is_file():
            raise ApiError(404, "File not found")
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        # Compress public code styles and vector artwork once per file version.
        # Downloads, user data and JSON API responses are never cached here.
        public_static = not download_name and path.suffix.lower() in ('.js', '.css', '.svg')
        should_gzip = public_static and _accepts_gzip(self.headers.get('Accept-Encoding', ''))
        if public_static:
            stat=path.stat()
            body=_public_asset_bytes(str(path), stat.st_mtime_ns, stat.st_size, should_gzip and stat.st_size >= 1024)
        else:
            body=path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        if public_static:
            self.send_header('Vary','Accept-Encoding')
            if should_gzip and stat.st_size >= 1024:
                self.send_header('Content-Encoding','gzip')
        if download_name:
            self.send_header('Cache-Control', 'no-store')
            quoted = quote(download_name)
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quoted}")
        else:
            # Only versioned public assets are cached; HTML and exports stay fresh.
            query_version=parse_qs(urlparse(self.path).query).get('v',[''])[0]
            fingerprint=bool(re.fullmatch(r'(?:app|styles|theme)\.[a-f0-9]{12}\.(?:js|css)', path.name))
            versioned_asset=public_static and (fingerprint or bool(re.fullmatch(r'[A-Za-z0-9._-]{1,50}', query_version)))
            # Fingerprints can be kept longer. Version query strings require a
            # version bump on release and are limited to a one-week cache.
            cache='public, max-age=31536000, immutable' if fingerprint else 'public, max-age=604800, immutable' if versioned_asset else 'no-cache'
            self.send_header('Cache-Control', cache)
        self._security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _json_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise ApiError(400, "Invalid Content-Length") from exc
        if length <= 0:
            return {}
        if length > MAX_UPLOAD_BYTES:
            raise ApiError(413, "Request is too large")
        raw = self.rfile.read(length)
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(400, "Invalid JSON body") from exc
        if not isinstance(value, dict):
            raise ApiError(400, "JSON body must be an object")
        return value

    def _multipart_file(self, field_name: str = "file") -> tuple[str, bytes]:
        name, data = self._multipart_files(field_name, 1, first_only=True)[0]
        return safe_filename(name), data

    def _multipart_files(self, field_name, limit, *, first_only=False):
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type.lower():
            raise ApiError(400, "Expected multipart/form-data")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise ApiError(400, "Invalid Content-Length") from exc
        if length <= 0 or length > MAX_UPLOAD_BYTES:
            raise ApiError(413 if length > MAX_UPLOAD_BYTES else 400, "Invalid upload size")
        raw = self.rfile.read(length)
        message = BytesParser(policy=email_policy).parsebytes(
            f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + raw
        )
        files = []
        for part in message.iter_parts():
            if part.get_param("name", header="content-disposition") != field_name:
                continue
            filename = part.get_filename() or "upload.xlsx"
            files.append((filename, part.get_payload(decode=True) or b""))
            if first_only:
                break
            if len(files) > limit:
                raise ApiError(400, f"Choose up to {limit} workbooks per upload.")
        if files:
            return files
        raise ApiError(400, f"Missing upload field '{field_name}'")

    def _route(self) -> tuple[str, dict[str, list[str]]]:
        parsed = urlparse(self.path)
        return parsed.path, parse_qs(parsed.query)

    def _handle_error(self, exc: Exception) -> None:
        if isinstance(exc, (ApiError, AccessError)):
            self._send_json({"success": False, "error": exc.message}, exc.status)
            return
        if isinstance(exc, LookupError):
            self._send_json({"success": False, "error": str(exc)}, 404)
            return
        if isinstance(exc, sqlite3.IntegrityError):
            self._send_json({"success": False, "error": "This change conflicts with an existing or linked record. Refresh the page and check the details."}, 400)
            return
        if isinstance(exc, ValueError):
            self._send_json({"success": False, "error": str(exc)}, 400)
            return
        if isinstance(exc, sqlite3.OperationalError) and ("locked" in str(exc) or "busy" in str(exc)):
            self._send_json({"success": False, "error": "The database is busy. Please retry shortly."}, 503)
            return
        from conest_app.auto_upgrade import UpgradeError
        from conest_app.quotation_parser import ImportDependencyError
        if isinstance(exc, (UpgradeError, ImportDependencyError)):
            self._send_json({"success": False, "error": str(exc)}, 503)
            return
        reference = uuid.uuid4().hex[:12]
        print(f"TEC Flow server error reference: {reference}", flush=True)
        traceback.print_exc()
        self._send_json({"success": False, "error": f"The server could not complete this request. Error reference: {reference}. Ask your administrator to check the server log.", "error_reference": reference}, 500)

    def _workspace_tools_route(self,path):
        from conest_app.workspace_tools import route
        return route(self,path)

    def _tender_route(self, path):
        if not (path == '/tenders' or path.startswith('/tenders/') or path.startswith('/api/tenders/')):
            return False
        from conest_app.tender_http import route
        route(self,path)
        return True

    def _dashboard_payload(self):
        with self._read_connection() as conn:
            catalog = catalog_overview(conn)
            counts = {
                "catalog_items": catalog["usable_catalog_groups"],
                "catalog_groups": catalog["catalog_groups"],
                "source_variants": catalog["source_variants"],
                "reference_only_variants": catalog["reference_only_variants"],
                "components": conn.execute("SELECT COUNT(*) FROM catalog_components").fetchone()[0],
                "source_files": conn.execute("SELECT COUNT(DISTINCT file_sha256) FROM sources").fetchone()[0],
                "source_sheets": conn.execute("SELECT COUNT(*) FROM sources").fetchone()[0],
                "projects": conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0],
                "review_issues": conn.execute("SELECT COUNT(*) FROM import_issues WHERE resolved=0").fetchone()[0],
            }
            projects = visible_projects(conn, self.user)
            sources = list_sources(conn)[:8]
            categories = list(dict.fromkeys([*CATALOG_CATEGORIES,
                *(row[0] for row in conn.execute("SELECT DISTINCT category FROM catalog_items WHERE is_active=1 ORDER BY category")),
                *(row[0] for row in conn.execute("SELECT DISTINCT category_snapshot FROM project_lines ORDER BY category_snapshot") if row[0])]))
        return {"success": True, "counts": counts, "catalog": catalog, "projects": projects, "sources": sources,
                         "manual_options": {"categories": categories, "work_types": WORK_TYPES}}

    def _settings_payload(self):
        with self._read_connection() as conn:
            settings = get_settings(conn)
        return {"success": True, "settings": settings}

    def do_GET(self) -> None:  # noqa: N802
        try:
            path, query = self._route()
            if path == '/api/admin/runtime-metrics':
                self._guard(path)
                if self.user['role'] != 'admin':
                    raise ApiError(403, 'Administrator access is required')
                from conest_app.runtime_metrics import runtime_snapshot
                self._send_json(runtime_snapshot())
                return
            if path == '/api/admin/startup-diagnostics':
                # Read the captured failure without opening the Tender store:
                # diagnostics must remain available when that startup fails.
                self._guard(path)
                if self.user['role'] != 'admin':
                    raise ApiError(403, 'Administrator access is required')
                diagnostic_query = parse_qs(urlparse(self.path).query, keep_blank_values=True)
                references = diagnostic_query.get('reference')
                if references is not None and (
                    len(references) != 1 or not re.fullmatch(r'[a-f0-9]{12}', references[0])
                ):
                    raise ApiError(400, 'Use the 12-character error reference shown on the error screen')
                from conest_app.startup_diagnostics import read_failure
                diagnostic = read_failure(references[0] if references is not None else None)
                if diagnostic is None:
                    self._send_json({
                        'success': False,
                        'error_code': 'STARTUP_DIAGNOSTIC_NOT_FOUND',
                        'error': 'No saved startup diagnostic was found. Open Tenders and press Retry once, then refresh this page.',
                    }, 404)
                    return
                self._send_json({'success': True, 'diagnostic': diagnostic})
                return
            from conest_app.project_sharing import route as sharing_route
            if sharing_route(self,path):return
            if path == '/api/bootstrap':
                self._guard('/api/auth/session')
                payload={'success':True,'user':self.user,'csrf_token':accounts.csrf_token(self.session_token)}
                if not self.user['must_change_password']:
                    payload['settings']=self._settings_payload()['settings']
                    payload['dashboard']=self._dashboard_payload()
                from conest_app.tender_http import send
                send(self,self._public_payload(payload));return
            if self._workspace_tools_route(path):return
            if self._tender_route(path):return
            if self._productivity_route(path) or self._workspace_route(path):
                return
            self._guard(path)
            if path.startswith('/api/takeoff/') or '/takeoff' in path and path.startswith('/api/projects/'):
                from conest_app.takeoff_http import route as takeoff_route
                if takeoff_route(self,path,IMPORT_SLOTS):
                    return
            if path == "/":
                self._send_file(ASSETS / "index.html")
                return
            if path.startswith("/assets/"):
                relative = Path(path.removeprefix("/assets/"))
                if relative.name != str(relative) or relative.name.startswith("."):
                    raise ApiError(404, "Asset not found")
                self._send_file(ASSETS / relative)
                return
            if path == "/api/health":
                with connect() as conn:
                    schema = conn.execute('SELECT version FROM schema_version').fetchone()[0]
                checks = None
                if query.get('check', [''])[0] == 'tenders':
                    from conest_app.runtime_health import tender_readiness, startup_failure
                    try:
                        checks = tender_readiness()
                    except Exception as exc:
                        self._send_json(startup_failure(exc, 'TENDERS_STARTUP_FAILED'), 503)
                        return
                backups.register_runtime()
                payload = {"success": True, "status": "ok", "schema_version": schema, "release": __version__}
                if checks is not None:
                    payload['checks'] = checks
                self._send_json(payload)
                return
            if path == '/api/light-prices':
                from conest_app import light_prices
                result = light_prices.search(query.get('q',[''])[0], offset=query.get('offset',[0])[0],
                                             supplier=query.get('supplier',[]), include_hidden=query.get('include_hidden',['0'])[0]=='1')
                self._send_json({'success': True, **result})
                return
            if path == '/api/light-prices/backup':
                from conest_app import light_prices
                if self.user['role']!='admin':raise ApiError(403,'Administrator access is required')
                with tempfile.TemporaryDirectory() as folder:
                    output=Path(folder)/'conest_catalog.db'
                    with light_prices.connect() as source:
                        with sqlite3.connect(output) as target:source.backup(target)
                    self._send_file(output,'conest_catalog.db')
                return
            photo_match=re.fullmatch(r'/api/light-prices/(\d+)/photo',path)
            if photo_match:
                with self._read_connection() as conn:
                    photo=conn.execute('SELECT mime,image FROM lighting_photos WHERE group_id=?',(int(photo_match[1]),)).fetchone()
                if not photo:raise ApiError(404,'Light photo not found')
                body=bytes(photo['image'])
                self.send_response(200)
                self.send_header('Content-Type',photo['mime'])
                self.send_header('Content-Length',str(len(body)))
                self.send_header('Cache-Control','private, no-store')
                self._security_headers();self.end_headers();self.wfile.write(body)
                return
            light_match=re.fullmatch(r'/api/light-prices/(\d+)',path)
            if light_match:
                from conest_app import light_prices
                self._send_json({'success':True,'item':light_prices.detail(int(light_match[1]))});return
            if path == '/api/import-history':
                from conest_app.import_history import list_uploads
                with self._read_connection() as conn:
                    result = list_uploads(conn, self.user, query)
                self._send_json({'success': True, **result})
                return
            if path == "/api/dashboard":
                self._send_json(self._dashboard_payload());return
            if path == "/api/team-workload":
                # Retired: the old route returned individual names to team users.
                # Team activity is now an admin-only, anonymised summary.
                raise ApiError(410, "Individual workload reports have been retired. Administrators can use Team activity.")
            if path == "/api/team-summary":
                from conest_app.team_summary import summary
                result = summary(self.user, mode=query.get('mode', ['month'])[0],
                                 period=query.get('period', [''])[0])
                self._send_json({'success': True, **result});return
            if path == "/api/dedicated-components/suggestions":
                from conest_app.component_suggestions import search_suggestions
                with self._read_connection() as conn:
                    suggestions = search_suggestions(conn, query.get("q", [""])[0])
                self._send_json({"success": True, "suggestions": suggestions})
                return
            if path == "/api/dedicated-components":
                from conest_app.dedicated_components import list_components
                with self._read_connection() as conn:
                    components = list_components(conn)
                self._send_json({"success": True, "components": components})
                return
            if path == "/api/catalog/mapped-ids":
                with self._read_connection() as conn:
                    ids = sorted(takeoffs.mapped_catalog_ids(conn))
                self._send_json({"success": True, "ids": ids})
                return
            if path == "/api/catalog/search":
                page_info = {}
                term = query.get("q", [""])[0]
                limit = int(query.get("limit", ["20"])[0])
                category = query.get("category", [""])[0]
                include_incomplete = query.get("include_incomplete", ["0"])[0].lower() in {"1", "true", "yes"}
                group_variants = query.get("group_variants", ["1"])[0].lower() not in {"0", "false", "no"}
                with self._read_connection() as conn:
                    results = search_catalog(
                        conn,
                        term,
                        limit,
                        category=category,
                        include_incomplete=include_incomplete,
                        group_variants=group_variants,
                        recent_first=query.get("recent_first", ["0"])[0] == "1",
                        sort_by=query.get("sort", ["legacy"])[0],
                        offset=int(query.get("offset",["0"])[0]),page_info=page_info,
                    )
                    takeoffs.mark_catalog_items(conn, results)
                self._send_json({"success": True, "query": term, "results": results, **page_info})
                return
            match = re.fullmatch(r"/api/catalog/(\d+)", path)
            if match:
                with self._read_connection() as conn:
                    item = get_catalog_item(conn, int(match.group(1)))
                    if item:
                        takeoffs.mark_catalog_items(conn, [item])
                if not item:
                    raise ApiError(404, "Catalog item not found")
                self._send_json({"success": True, "item": item})
                return
            if path == "/api/projects":
                with self._read_connection() as conn:
                    projects = visible_projects(conn, self.user)
                self._send_json({"success": True, "projects": projects})
                return
            breakdown_status_match = re.fullmatch(r"/api/projects/(\d+)/breakdown/status", path)
            if breakdown_status_match:
                from conest_app.estimate_areas import breakdown_enabled
                from conest_app.workspace import require_project
                pid = int(breakdown_status_match.group(1))
                with self._read_connection() as conn:
                    require_project(conn, pid, self.user, 'view')
                    enabled = breakdown_enabled(conn, pid)
                self._send_json({'success': True, 'enabled': enabled})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/opportunities", path)
            if match:
                from conest_app.opportunity_journey import opportunities_for_estimate
                from conest_app.tenders import get_store
                items = opportunities_for_estimate(get_store(), int(match[1]))
                self._send_json({"success": True, "items": items})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/highlights", path)
            if match:
                # Light-weight viewer-safe poll. It returns no estimate pricing
                # and never reloads the active editor or replaces draft inputs.
                with self._read_connection() as conn:
                    marks=[{'id':row['id'],'level':row['highlight_level']}
                           for row in conn.execute('SELECT id,highlight_level FROM project_lines WHERE project_id=?',
                                                   (int(match[1]),))]
                self._send_json({'success':True,'highlights':marks})
                return
            match = re.fullmatch(r"/api/projects/(\d+)", path)
            if match:
                with self._read_connection() as conn:
                    project = self._project_payload(conn, calculate_project(conn, int(match.group(1))))
                self._send_json({"success": True, **project})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/export", path)
            if match:
                project_id = int(match.group(1))
                with self._read_connection() as conn:
                    estimate = calculate_project(conn, project_id)
                name = default_export_name(estimate["project"]["name"])
                with tempfile.TemporaryDirectory(prefix='conest-export-') as directory:
                    target = Path(directory) / name
                    export_estimate(estimate, target)
                    self._send_file(target, name)
                return
            if path == "/api/imports":
                with self._read_connection() as conn:
                    items = list_sources(conn)
                self._send_json({"success": True, "sources": items})
                return
            if path == "/api/import-issues":
                unresolved = query.get("unresolved", ["0"])[0] in {"1", "true"}
                with self._read_connection() as conn:
                    issues = list_import_issues(conn, unresolved)
                self._send_json({"success": True, "issues": issues})
                return
            if path == "/api/settings":
                self._send_json(self._settings_payload());return
            raise ApiError(404, "Route not found")
        except Exception as exc:
            self._handle_error(exc)

    def do_POST(self) -> None:  # noqa: N802
        try:
            path, _ = self._route()
            from conest_app.project_sharing import route as sharing_route
            if sharing_route(self,path):return
            if self._workspace_tools_route(path):return
            if self._tender_route(path):return
            if self._productivity_route(path) or self._workspace_route(path):
                return
            self._guard(path)
            if path.startswith('/api/takeoff/') or '/takeoff' in path and path.startswith('/api/projects/'):
                from conest_app.takeoff_http import route as takeoff_route
                if takeoff_route(self,path,IMPORT_SLOTS):
                    return
            if path == '/api/light-prices/preview':
                from conest_app import lighting_imports
                if not IMPORT_SLOTS.acquire(blocking=False):
                    raise ApiError(429, 'Other quotation files are being checked. Please retry shortly.')
                try:
                    filename, content = self._multipart_file()
                    result = lighting_imports.create_preview(filename, content, self.user,
                        lambda conn: self._authorize_connection(conn, path))
                    self._send_json({'success': True, **result})
                finally:
                    IMPORT_SLOTS.release()
                return
            if path == '/api/light-prices/import':
                from conest_app import lighting_imports
                if 'multipart/form-data' in self.headers.get('Content-Type', '').lower():
                    raise ApiError(409, 'Quotation imports now require a review. Refresh this page, choose the file, and click Check quotation before importing.')
                payload = self._json_body()
                result = lighting_imports.commit_preview(payload.get('preview_id'), payload.get('selected'), self.user,
                    lambda conn: self._authorize_connection(conn, path))
                self._send_json({'success': True, **result})
                return
            breakdown_toggle_match=re.fullmatch(r'/api/projects/(\d+)/breakdown/status',path)
            if breakdown_toggle_match:
                from conest_app.estimate_areas import set_breakdown_enabled
                payload=self._json_body();pid=int(breakdown_toggle_match.group(1))
                with self._write_connection() as conn:
                    result=self._project_payload(conn,set_breakdown_enabled(conn,pid,self.user,payload))
                    conn.commit()
                self._send_json({'success':True,**result});return
            breakdown_match=re.fullmatch(r'/api/projects/(\d+)/breakdown',path)
            if breakdown_match:
                from conest_app.estimate_areas import save_breakdown
                payload=self._json_body();pid=int(breakdown_match.group(1))
                with self._write_connection() as conn:
                    result=self._project_payload(conn,save_breakdown(conn,pid,self.user,payload))
                    conn.commit()
                self._send_json({'success':True,**result})
                return
            tools_match=re.fullmatch(r'/api/projects/(\d+)/(copy|reorder|sections/(?:remove|inclusion)|lines/(\d+)/(copy|components/reorder|components/(\d+)/(?:copy|remove)))',path)
            if tools_match:
                from conest_app import estimate_tools
                payload=self._json_body();pid=int(tools_match[1]);lid=int(tools_match[3]) if tools_match[3] else None
                with self._write_connection() as conn:
                    if tools_match[2]=='copy':
                        pid=estimate_tools.copy_project(conn,pid,self.user,payload)
                    elif tools_match[2]=='sections/remove':
                        estimate_tools.delete_section(conn,pid,self.user,payload)
                    elif tools_match[2]=='sections/inclusion':
                        estimate_tools.set_section_inclusion(conn,pid,self.user,payload)
                    elif tools_match[2]=='reorder':
                        estimate_tools.reorder_lines(conn,pid,payload)
                        self._audit(conn,pid,'Reordered categories' if 'scope_order' in payload else 'Reordered estimate items')
                    elif tools_match[4]=='copy':
                        estimate_tools.copy_line(conn,pid,lid,payload)
                        name=conn.execute('SELECT name_snapshot FROM project_lines WHERE id=?',(lid,)).fetchone()[0]
                        self._audit(conn,pid,'Copied estimate item',name)
                    else:
                        action=('remove' if path.endswith('/remove') else 'copy') if tools_match[5] else 'reorder'
                        estimate_tools.component_action(conn,pid,lid,payload,action,int(tools_match[5]) if tools_match[5] else None)
                        name=conn.execute('SELECT name_snapshot FROM project_lines WHERE id=?',(lid,)).fetchone()[0]
                        self._audit(conn,pid,'Removed estimate component' if action=='remove' else 'Copied component' if action=='copy' else 'Reordered components',name)
                    if tools_match[2]=='reorder' and isinstance(payload.get('_known_lines'),dict):
                        result=self._project_payload(conn,{'project':dict(get_project(conn,pid))})
                        result.update(estimate_order=True,line_order=payload['ids'],line_versions=[dict(row) for row in conn.execute('SELECT id,revision,sort_order,updated_at FROM project_lines WHERE project_id=?',(pid,))])
                    else:
                        result=self._project_payload(conn,calculate_project(conn,pid))
                        # Inclusion flags change without changing individual line revisions.
                        # Return every line on this action so the browser cannot reuse stale flags.
                        if tools_match[2]!='sections/inclusion':
                            result=self._estimate_delta(result,payload)
                    conn.commit()
                self._send_json({'success':True,**result},201)
                return
            manual_match = re.fullmatch(r"/api/projects/(\d+)/(?:manual-items|lines/(\d+)/manual-item)", path)
            if manual_match:
                payload = self._json_body()
                with self._write_connection() as conn:
                    result = save_manual_estimate_item(
                        conn, int(manual_match.group(1)), payload,
                        int(manual_match.group(2)) if manual_match.group(2) else None,
                    )
                    if result.get('catalog_saved'):capture_price(conn,result['item']['id'],self.user['id'],payload.get('item',{}),payload.get('item',{}).get('source_item_id'))
                    self._audit(conn, int(manual_match.group(1)), 'Saved manual estimate item', result['item']['name'])
                    result = self._estimate_delta(self._project_payload(conn, result),payload)
                    conn.commit()
                self._send_json({"success": True, **result}, 201)
                return
            rating_match=re.fullmatch(r'/api/catalog/(\d+)/rating',path)
            if rating_match:
                from conest_app.release_v31_rating import set_rating
                payload=self._json_body()
                with self._write_connection() as conn:
                    value=set_rating(conn,int(rating_match[1]),payload.get('importance_rating'))
                self._send_json({'success':True,'importance_rating':value})
                return
            dedicated = re.fullmatch(r"/api/dedicated-components(?:/(\d+))?", path)
            if dedicated:
                from conest_app.dedicated_components import save_component
                component_id = int(dedicated[1]) if dedicated[1] else None
                payload = self._json_body()
                with self._write_connection() as conn:
                    result = save_component(conn, payload, component_id, user_id=self.user['id'])
                    conn.commit()
                self._send_json({"success": True, **result}, 200 if component_id is not None else 201)
                return
            if path == "/api/catalog":
                payload = self._json_body()
                with self._write_connection() as conn:
                    item = create_manual_catalog_item(conn, payload)
                    takeoffs.mark_catalog_items(conn, [item])
                    capture_price(conn,item['id'],self.user['id'],payload, payload.get('source_item_id'))
                    conn.commit()
                self._send_json({"success": True, "item": item}, 201)
                return
            if path == "/api/projects":
                payload = self._json_body()
                with self._write_connection() as conn:
                    project = create_project(conn, payload)
                    project_id = project['project']['id']
                    register_project(conn, project_id, self.user)
                    workflow = {key: payload[key] for key in ('scope_of_work', 'submission_deadline', 'status', 'team_ids', 'is_published', 'assignee_ids') if key in payload}
                    if workflow:
                        update_workflow(conn, project_id, workflow, self.user)
                    project = self._project_payload(conn, calculate_project(conn, project_id))
                    conn.commit()
                self._send_json({"success": True, **project}, 201)
                return
            match = re.fullmatch(r"/api/projects/(\d+)/lines", path)
            if match:
                payload = self._json_body()
                with self._write_connection() as conn:
                    result = add_catalog_line(
                        conn,
                        int(match.group(1)),
                        int(payload.get("catalog_item_id", 0)),
                        payload.get("quantity", 1),
                        clean_text(payload.get("query")),
                    )
                    self._audit(conn, int(match.group(1)), 'Added estimate item', f"Catalog item {payload.get('catalog_item_id')}, quantity {payload.get('quantity', 1)}")
                    result = self._estimate_delta(self._project_payload(conn, result),payload)
                    conn.commit()
                self._send_json({"success": True, **result}, 201)
                return
            if path == "/api/catalog/match":
                payload = self._json_body()
                text = clean_text(payload.get("text"))
                if not text:
                    raise ValueError("text is required")
                with self._read_connection() as conn:
                    result = interpret_request(conn, text)
                    takeoffs.mark_catalog_items(conn, result["candidates"])
                self._send_json({"success": True, **result})
                return
            preview_commit=re.fullmatch(r'/api/import-previews/([a-f0-9]{32})/commit',path)
            if preview_commit:
                report=import_preview.commit_preview(preview_commit[1],self.user,self._json_body(),lambda conn:self._authorize_connection(conn,path))
                self._send_json({'success':True,'report':report},201)
                return
            if path in ("/api/imports", "/api/import-previews"):
                filename, content = self._multipart_file()
                if Path(filename).suffix.lower() not in {".xlsx", ".xlsm"}:
                    raise ValueError("Only .xlsx and .xlsm files are supported")
                if not content:
                    raise ValueError("Uploaded workbook is empty")
                IMPORT_DIR.mkdir(parents=True, exist_ok=True)
                timestamp = utc_now().replace(":", "").replace("+00:00", "Z")
                target = IMPORT_DIR / f"{timestamp}-{uuid.uuid4().hex[:12]}-{filename}"
                if not IMPORT_SLOTS.acquire(blocking=False):
                    raise ApiError(429, "Two workbooks are already processing. Please retry when an import finishes.")
                try:
                    target.write_bytes(content)
                    if path=='/api/import-previews':
                        report=import_preview.build_preview(target,filename,self.user,lambda conn:self._authorize_connection(conn,path))
                    else:
                        with write_lock:
                            with connect() as auth_conn:self._authorize_connection(auth_conn,path)
                            backups.create_backup('before-import',self.user['id'])
                            report = import_workbook(target, display_name=filename, initialize_database=False,
                                actor_id=self.user['id'], authorize=lambda conn: self._authorize_connection(conn, path))
                except (BadZipFile, InvalidFileException) as exc:
                    target.unlink(missing_ok=True)
                    raise ValueError("The upload is not a valid Excel workbook. Open it in Excel and save as .xlsx.") from exc
                except Exception:
                    target.unlink(missing_ok=True)
                    raise
                finally:
                    IMPORT_SLOTS.release()
                self._send_json({"success": True, "report": report}, 201)
                return
            raise ApiError(404, "Route not found")
        except Exception as exc:
            self._handle_error(exc)

    def do_PATCH(self) -> None:  # noqa: N802
        try:
            path, _ = self._route()
            if self._workspace_tools_route(path):return
            if self._tender_route(path):return
            if self._productivity_route(path) or self._workspace_route(path):
                return
            self._guard(path)
            payload = self._json_body()
            light_match = re.fullmatch(r'/api/light-prices/(\d+)', path)
            if light_match:
                from conest_app import light_prices
                with self._write_connection() as conn:
                    item=light_prices.update(conn,int(light_match[1]),payload,self.user)
                self._send_json({'success':True,'item':item})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/lines/(\d+)/highlight", path)
            if match:
                if set(payload) != {'level','expected_level'} or type(payload['level']) is not int or payload['level'] not in (0,1,2) or type(payload['expected_level']) is not int or payload['expected_level'] not in (0,1,2):
                    raise ValueError('Choose a valid highlight level (clear, yellow or red)')
                pid,lid=int(match[1]),int(match[2])
                with self._write_connection() as conn:
                    row=conn.execute('SELECT highlight_level FROM project_lines WHERE project_id=? AND id=?',(pid,lid)).fetchone()
                    if row is None:raise LookupError('Estimate item not found')
                    if row['highlight_level'] != payload['expected_level']:
                        raise ApiError(409,'Another user changed this highlight. The latest marker will be shown.')
                    conn.execute('UPDATE project_lines SET highlight_level=? WHERE project_id=? AND id=?',
                                 (payload['level'],pid,lid))
                    conn.commit()
                self._send_json({'success':True,'id':lid,'level':payload['level']})
                return
            match = re.fullmatch(r"/api/projects/(\d+)", path)
            if match:
                with self._write_connection() as conn:
                    # Builders belong to the project brief, managed by its owner/admin.
                    # A cached old form may still send the unchanged client field.
                    if 'builders' in payload or 'client' in payload:
                        from conest_app.builders import stored_builders, read_builders
                        from conest_app.workspace import require_project
                        current = get_project(conn, int(match.group(1)))
                        value = stored_builders(payload, current)
                        if read_builders({'client': value}) != read_builders(current):
                            require_project(conn, int(match.group(1)), self.user, 'manage')
                    project = update_project(conn, int(match.group(1)), payload)
                    self._audit(conn, int(match.group(1)), 'Updated estimate settings')
                    project = self._estimate_delta(self._project_payload(conn, project),payload)
                    conn.commit()
                self._send_json({"success": True, **project})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/lines/(\d+)", path)
            if match:
                with self._write_connection() as conn:
                    project = update_project_line(conn, int(match.group(1)), int(match.group(2)), payload)
                    self._audit(conn, int(match.group(1)), 'Updated estimate item', 'Line ' + match.group(2) + ': ' + json.dumps({k: payload[k] for k in ('quantity', 'category_snapshot', 'notes', 'name_snapshot', 'reference_name', 'size_snapshot', 'supply_quantity_override', 'supply_unit_cost_override', 'alternative_supply_costs') if k in payload}, ensure_ascii=False))
                    project = self._estimate_delta(self._project_payload(conn, project),payload)
                    conn.commit()
                self._send_json({"success": True, **project})
                return
            if path == "/api/settings":
                allowed = {
                    "default_material_markup", "default_labor_rate", "default_overhead_markup", "default_dc_factor",
                    "default_labor_hours_markup", "default_save_mode",
                    "currency", "default_crew_size", "default_hours_per_day"
                }
                values = {key: value for key, value in payload.items() if key in allowed}
                if "default_save_mode" in values and values["default_save_mode"] not in ("estimate", "update", "new"):
                    raise ValueError("Choose a valid default save destination")
                from conest_app.projects import crew_plan
                if 'default_crew_size' in values or 'default_hours_per_day' in values:
                    crew,hours=crew_plan({'crew_size':values.get('default_crew_size',2),'hours_per_day':values.get('default_hours_per_day',8)})
                    if 'default_crew_size' in values:values['default_crew_size']=crew
                    if 'default_hours_per_day' in values:values['default_hours_per_day']=hours
                if "default_dc_factor" in values:
                    from conest_app.projects import dc_factor
                    values["default_dc_factor"] = dc_factor(values["default_dc_factor"])
                if "default_labor_hours_markup" in values:
                    from conest_app.projects import labor_hours_markup
                    values["default_labor_hours_markup"]=labor_hours_markup(values["default_labor_hours_markup"])
                with self._write_connection() as conn:
                    update_settings(conn, values)
                    conn.commit()
                    settings = get_settings(conn)
                self._send_json({"success": True, "settings": settings})
                return
            raise ApiError(404, "Route not found")
        except Exception as exc:
            self._handle_error(exc)

    def do_PUT(self) -> None:  # noqa: N802
        try:
            path, _ = self._route()
            if self._workspace_tools_route(path):return
            if self._tender_route(path):return
            if self._productivity_route(path) or self._workspace_route(path):
                return
            self._guard(path)
            match = re.fullmatch(r"/api/catalog/(\d+)", path)
            if not match:
                raise ApiError(404, "Route not found")
            payload = self._json_body()
            with self._write_connection() as conn:
                capture_price(conn,int(match.group(1)),self.user['id'],{'source':'Before catalog edit'})
                item = update_manual_catalog_item(conn, int(match.group(1)), payload)
                takeoffs.mark_catalog_items(conn, [item])
                capture_price(conn,item['id'],self.user['id'],payload)
                conn.commit()
            self._send_json({"success": True, "item": item})
        except Exception as exc:
            self._handle_error(exc)

    def do_DELETE(self) -> None:  # noqa: N802
        try:
            path, _ = self._route()
            if self._workspace_tools_route(path):return
            if self._tender_route(path):return
            if self._productivity_route(path) or self._workspace_route(path):
                return
            self._guard(path)
            if path.startswith('/api/takeoff/') or '/takeoff' in path and path.startswith('/api/projects/'):
                from conest_app.takeoff_http import route as takeoff_route
                if takeoff_route(self,path,IMPORT_SLOTS):
                    return
            preview_match = re.fullmatch(r'/api/light-prices/previews/([a-f0-9]{32})', path)
            if preview_match:
                from conest_app import lighting_imports
                with self._read_connection() as conn:
                    lighting_imports.cancel_preview(preview_match[1], self.user)
                self._send_json({'success': True})
                return

            payload = self._json_body()
            catalog_match = re.fullmatch(r"/api/catalog/(\d+)", path)
            if catalog_match:
                from conest_app.catalog import delete_catalog_item
                with self._write_connection() as conn:
                    result=delete_catalog_item(conn,int(catalog_match[1]))
                    conn.commit()
                self._send_json({'success':True,**result})
                return
            project_match = re.fullmatch(r"/api/projects/(\d+)", path)
            if project_match:
                with self._write_connection() as conn:
                    check_revision(get_project(conn, int(project_match.group(1))), payload)
                    self._audit(conn, int(project_match.group(1)), 'Deleted project')
                    result = self._project_payload(conn, delete_project(conn, int(project_match.group(1))))
                    conn.commit()
                self._send_json({"success": True, **result})
                return
            match = re.fullmatch(r"/api/projects/(\d+)/lines/(\d+)", path)
            if match:
                with self._write_connection() as conn:
                    line = conn.execute("SELECT * FROM project_lines WHERE project_id=? AND id=?", (int(match[1]),int(match[2]))).fetchone()
                    if not line: raise LookupError("Estimate line not found")
                    check_revision(line, payload)
                    project = delete_project_line(conn, int(match.group(1)), int(match.group(2)))
                    self._audit(conn, int(match.group(1)), 'Removed estimate item', 'Line ' + match.group(2))
                    project = self._estimate_delta(self._project_payload(conn, project),payload)
                    conn.commit()
                self._send_json({"success": True, **project})
                return
            raise ApiError(404, "Route not found")
        except Exception as exc:
            self._handle_error(exc)


class ConEstServer(ThreadingHTTPServer):
    request_queue_size = 64
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, *args, **kwargs):
        self._database_keeper = None
        self._backup_thread = None
        self._next_backup_check = 0
        from conest_app.request_limits import request_gate
        self._connection_slots = threading.BoundedSemaphore(request_gate.limit + request_gate.queue_limit)
        super().__init__(*args, **kwargs)
        try:
            # Keep the WAL open throughout service. Request connections never
            # become the last connection and run an uncoordinated close checkpoint.
            self._database_keeper = connect()
            self._database_keeper.execute('SELECT version FROM schema_version').fetchone()
        except Exception:
            self.server_close()
            raise

    @staticmethod
    def _busy_response(request):
        body = b'{"success":false,"error":"The server is busy. Please retry shortly."}'
        response = (b'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n'
                    b'Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\n'
                    b'Retry-After: 2\r\nX-Content-Type-Options: nosniff\r\nContent-Length: '
                    + str(len(body)).encode() + b'\r\n\r\n' + body)
        try:
            request.settimeout(1)
            request.sendall(response)
        except OSError:
            pass

    def process_request(self, request, client_address):
        # ThreadingHTTPServer otherwise creates an unbounded number of threads.
        if not self._connection_slots.acquire(blocking=False):
            from conest_app.runtime_metrics import runtime_metrics
            runtime_metrics.observe('other', 503, 0, rejection='connections_full')
            self._busy_response(request)
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._connection_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._connection_slots.release()

    def finish_request(self, request, client_address):
        from conest_app.request_limits import request_gate
        from conest_app.runtime_metrics import runtime_metrics
        started = time.perf_counter()
        handler = None
        with request_gate.enter() as (admitted, reason, queue_ms):
            try:
                if admitted:
                    handler = self.RequestHandlerClass(request, client_address, self)
                else:
                    self._busy_response(request)
            finally:
                status = getattr(handler, '_runtime_response_status', 500) if admitted else 503
                runtime_metrics.observe(getattr(handler, 'path', 'other'), status,
                                        (time.perf_counter() - started) * 1000, queue_ms, reason)

    def service_actions(self):
        import time
        if time.monotonic()>=self._next_backup_check and not (self._backup_thread and self._backup_thread.is_alive()):
            self._next_backup_check=time.monotonic()+60
            def run_backup():
                try:backups.daily_backup()
                except Exception as exc:print('Daily database backup failed:',exc)
                try:
                    from conest_app import tenders, opportunities
                    if backups.tender_path().is_file():
                        opportunities.process_due(tenders.get_store())
                        tenders.get_store().ensure_followups()
                except Exception as exc:print('Opportunity deadline check failed:',exc)
            self._backup_thread=threading.Thread(target=run_backup,daemon=True)
            self._backup_thread.start()

    def server_close(self):
        super().server_close()
        if self._backup_thread:self._backup_thread.join(timeout=30)
        from conest_app import tenders
        tenders.close_store()
        if self._database_keeper is not None:
            self._database_keeper.close()
            self._database_keeper = None


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the TEC Flow web application.")
    parser.add_argument("--host", default=os.environ.get("CONEST_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("CONEST_PORT", "8080")))
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    initialize()
    IMPORT_DIR.mkdir(parents=True, exist_ok=True)
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    server = ConEstServer((args.host, args.port), ConEstHandler)
    display_host = "127.0.0.1" if args.host in {"0.0.0.0", "::"} else args.host
    url = f"http://{display_host}:{args.port}"
    print("\nTEC Flow is ready")
    print(f"  Open:     {url}")
    if args.host == "0.0.0.0":
        try:
            addresses = sorted({r[4][0] for r in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
                                if not r[4][0].startswith("127.")})
            for address in addresses:
                print(f"  Team URL: http://{address}:{args.port}")
        except OSError:
            pass
    print(f"  Database: {database_path()}")
    print("  Press Ctrl+C to stop.\n")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping TEC Flow...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
