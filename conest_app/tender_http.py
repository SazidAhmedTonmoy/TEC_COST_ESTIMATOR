"""Tender routes share ConEst sessions, password policy and CSRF checks."""
from .roles import has_workspace_admin_access
import gzip
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from . import tenders, accounts
from .accounts import AccessError
from .browser_ocr_assets import OCR_PREFIX, OCR_MIME

ROOT=Path(__file__).resolve().parents[1]

def send(handler, body, mime='application/json; charset=utf-8', filename=None, cache='no-store', compress=True):
    if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False,separators=(',',':')).encode()
    def accepts_gzip(value):
        choices={}
        for entry in value.lower().split(','):
            parts=entry.strip().split(';');quality=1.0
            for param in parts[1:]:
                if param.strip().startswith('q='):
                    try:quality=float(param.strip()[2:])
                    except ValueError:quality=0
            choices[parts[0].strip()]=quality
        return choices.get('gzip',choices.get('*',0))>0
    compressed=compress and len(body)>1024 and accepts_gzip(handler.headers.get('Accept-Encoding',''))
    if compressed:body=gzip.compress(body,compresslevel=5)
    handler.send_response(200)
    handler.send_header('Content-Type',mime)
    handler.send_header('Content-Length',str(len(body)))
    handler.send_header('Cache-Control',cache)
    handler.send_header('Vary','Accept-Encoding')
    if compressed:handler.send_header('Content-Encoding','gzip')
    if filename:handler.send_header('Content-Disposition',f'attachment; filename="{filename}"')
    handler._security_headers();handler.end_headers();handler.wfile.write(body)

def route(h,path):
    try:
        if path=='/tenders' or path.startswith('/tenders/'):
            if h.command!='GET':raise tenders.ValidationError('Method not allowed',405)
            if path.startswith(OCR_PREFIX):
                name=path.removeprefix(OCR_PREFIX)
                mime=OCR_MIME.get(name)
                if not mime:raise tenders.ValidationError('Not found',404)
                root=ROOT/'tenders_web/assets/ocr-v6.0.1'
                asset=root/name
                if any(path.is_symlink() for path in (root, root.parent, root.parent.parent, asset)) or not asset.is_file() or asset.resolve().parent!=root.resolve():
                    raise tenders.ValidationError('Browser OCR assets are missing. Rebuild the Tender frontend.',404)
                # The model is already gzipped: send it as a normal file, not
                # a transport-encoded response. Never expose arbitrary paths.
                send(h,asset.read_bytes(),mime,cache='public, max-age=31536000, immutable',compress=not name.endswith('.gz'))
            elif path.startswith('/tenders/assets/'):
                import mimetypes
                name=path.removeprefix('/tenders/assets/')
                if Path(name).name!=name or name.startswith('.'):raise tenders.ValidationError('Not found',404)
                asset=ROOT/'tenders_web/assets'/name
                if not asset.is_file():raise tenders.ValidationError('Not found',404)
                send(h,asset.read_bytes(),mimetypes.guess_type(name)[0] or 'application/octet-stream',cache='public, max-age=31536000, immutable')
            else:h._send_file(ROOT/'tenders_web/index.html')
            return
        project_schedules = parse_qs(urlsplit(h.path).query).get('projectSchedules') == ['1']

        def response_data(data):
            return tenders.live_teams(tenders.reminder_view(data, h.user['id'], project_schedules))

        if path=='/api/tenders/bootstrap' and h.command=='GET':
            h._guard('/api/auth/session')
            payload={'user':h.user,'csrf_token':accounts.csrf_token(h.session_token)}
            if not h.user['must_change_password']:
                try:
                    data={k:v for k,v in tenders.get_store().all_data().items() if k not in ('report','projectSummary')}
                    data['settings']={**data['settings'],'author':h.user['name']};data['teams']=tenders.submission_teams()
                    payload['data']=response_data(data)
                except Exception as exc:
                    from .runtime_health import startup_failure
                    h._send_json(startup_failure(exc,'TENDERS_STARTUP_FAILED'),503)
                    return
            send(h,payload);return
        h._guard(path)
        store=tenders.get_store()
        from .opportunity_http import route as opportunity_route
        if opportunity_route(h,path,store,send):return
        if path in ('/api/tenders/builder-contacts', '/api/tenders/builder-contacts/export.xlsx'):
            from . import builder_contacts
            if h.command == 'GET' and path.endswith('/export.xlsx'):
                send(h,builder_contacts.export_workbook(store),
                     'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                     'TEC-Flow-Builder-Contacts.xlsx');return
            if h.command == 'GET':
                send(h,builder_contacts.directory(store,h.user));return
            if h.command == 'POST' and path == '/api/tenders/builder-contacts':
                send(h,builder_contacts.save(store,h._json_body(),h.user));return
            if h.command == 'DELETE' and path == '/api/tenders/builder-contacts':
                send(h,builder_contacts.delete(store,h._json_body(),h.user));return
            raise tenders.ValidationError('Method not allowed',405)
        if path=='/api/tenders/data' and h.command=='GET':
            data={k:v for k,v in store.all_data().items() if k not in ('report','projectSummary')};data['settings']={**data['settings'],'author':h.user['name']};data['teams']=tenders.submission_teams()
            send(h,response_data(data));return
        if h.command not in ('POST','DELETE'):raise tenders.ValidationError('Not found',404)
        body=h._json_body()
        if path=='/api/tenders/export.xlsx' and h.command=='POST':
            from .tender_export import export_workbook
            ids=body.get('ids')
            if not isinstance(ids,list) or any(not isinstance(i,str) for i in ids):raise tenders.ValidationError('Choose submissions to export.')
            data = store.all_data()
            if not project_schedules:
                data = tenders.reminder_view(data, h.user['id'])
            send(h,export_workbook(tenders.live_teams(data),ids,tenders.text(body.get('description'),'Filters',limit=4000)),
                 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','TEC-Tenders.xlsx');return
        if path=='/api/tenders/import' and h.command=='POST':
            import base64
            import binascii
            from .tender_import import import_workbook, MAX_BYTES
            encoded=body.get('content')
            if not isinstance(encoded,str) or len(encoded)>((MAX_BYTES+2)//3)*4:
                raise tenders.ValidationError('Choose a workbook smaller than 15 MB.')
            try:content=base64.b64decode(encoded,validate=True)
            except (ValueError,binascii.Error):raise tenders.ValidationError('Invalid workbook upload.')
            mode=body.get('mode','preview')
            if mode not in ('preview','apply'):raise tenders.ValidationError('Invalid import action.')
            expected=tenders.text(body.get('token'),'Preview token',required=True,limit=100) if mode=='apply' else None
            if mode=='apply':
                from .backups import create_tender_backup
                create_tender_backup('before-import',h.user['id'])
            result=import_workbook(store,tenders.text(body.get('filename'),'Filename',required=True,limit=255),content,h.user,expected)
            if mode=='apply':store.ensure_followups(force=True)
            send(h,result);return
        if path=='/api/tenders/submissions' and h.command=='DELETE':
            send(h,response_data(store.delete_submission(body,h.user)));return
        if path=='/api/tenders/reminders' and h.command=='DELETE':
            send(h,response_data(store.delete_reminder(body,h.user,personal=not project_schedules)));return
        routes={'open-awarded/contact':store.save_awarded_contact,'submissions':store.save_submission,'submissions/batch':store.save_submissions,'chases':store.add_chase,'chases/edit':store.edit_chase,'reminders':store.save_reminder}
        kind=path.removeprefix('/api/tenders/')
        if kind not in routes or h.command!='POST':raise tenders.ValidationError('Not found',404)
        body['author']=h.user['name'];body['_actor_id']=h.user['id']
        sid=body.get('submissionId')
        if kind=='reminders' and body.get('id'):
            with store.connect() as db:sid=store.find(db,'reminders',body['id'])['submission_id']
        if kind in ('reminders','chases'):
            result = routes[kind](body, project_admin=project_schedules and has_workspace_admin_access(h.user['role']))
        else:
            result = routes[kind](body)
        if kind in ('submissions','submissions/batch'):
            store.ensure_followups(force=True)
        if kind=='reminders':
            # Refresh the combined inbox immediately after scheduling/changing
            # a reminder; polling still uses the normal throttled sweep.
            from .opportunities import process_due
            process_due(store,force=True)
        if kind in ('submissions','submissions/batch','open-awarded/contact'):sid=result['id']
        send(h,response_data(store.delta(sid)))
    except tenders.ValidationError as e:
        h._send_json({'error':str(e)},e.status)
