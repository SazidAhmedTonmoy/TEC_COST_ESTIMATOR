"""Code-managed upgrades for CLI, Passenger and direct database users.

Every public connect() calls ensure_database(). A process cache makes ordinary
requests cheap; an OS file lock serializes migrations between server workers.
No shipped database is copied over the live database.
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path

CURRENT_SCHEMA = 46
MIGRATION_KEY = 'v4.0.9-component-labour'
_local = threading.local()
_ready = {}
log = logging.getLogger(__name__)


class UpgradeError(RuntimeError):
    """An upgrade failed; requests must not run against a partial schema."""


def _identity(path):
    try:
        stat = path.stat()
        return stat.st_dev, stat.st_ino
    except FileNotFoundError:
        return None


def is_upgrading(path):
    return str(Path(path).resolve()) in getattr(_local, 'paths', set())


@contextmanager
def _process_lock(path, timeout=120):
    # Never unlink an advisory-lock file: other workers may hold its inode.
    fd = os.open(str(path), os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(fd, 'r+b') as handle:
        if os.name == 'nt':
            import msvcrt
            if handle.seek(0, 2) == 0:
                handle.write(b'0'); handle.flush()
            def acquire():
                handle.seek(0); msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            def release():
                handle.seek(0); msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            def acquire():
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            def release():
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        deadline = time.monotonic() + timeout
        while True:
            try:
                acquire(); break
            except (BlockingIOError, OSError):
                if time.monotonic() >= deadline:
                    raise UpgradeError('Another worker is upgrading the database. Please retry shortly.')
                time.sleep(.1)
        try:
            yield
        finally:
            release()


def _status(path, expected_version=CURRENT_SCHEMA, migration_key=MIGRATION_KEY):
    if not path.is_file() or path.stat().st_size == 0:
        return False, None
    from .database import _raw_connect
    with _raw_connect(path) as conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'schema_version' not in tables:
            return False, None
        row = conn.execute('SELECT version FROM schema_version LIMIT 1').fetchone()
        version = int(row[0]) if row else 0
        if version > CURRENT_SCHEMA:
            raise UpgradeError('This database belongs to newer application code. Deploy the matching newer code; do not downgrade the database.')
        if version != expected_version or 'app_migrations' not in tables:
            return False, version
        required = {
            'users': {'contact_number', 'avatar_version', 'has_avatar'},
            'quotes': {'canonical_hash', 'file_sha256'},
            'project_lines': {'reference_name'},
            'groups': {'nickname', 'revision'},
        }
        if (expected_version >= 32 or migration_key=='v3.4-team-directory') and 'tender_team_aliases' not in tables:return False,version
        present = {'user_avatars', 'lighting_import_receipts', 'lighting_photos', 'account_deletions'} <= tables
        if expected_version >= 25:
            required['project_user_access'] = {'project_id', 'user_id', 'granted_by', 'granted_at'}
        if expected_version >= 26:required['projects'] = {'labor_hours_markup'}
        if expected_version >= 27:required['projects'].update({'review_deadline', 'review_cycle'})
        if expected_version >= 28:required['project_lines'].update({'exclude_material_markup','exclude_hours_markup','exclude_final_markup'})
        if expected_version >= 33:required['project_lines'].add('area_allocations')
        if expected_version >= 36:required['project_lines'].add('highlight_level')
        if expected_version >= 39 and not {'takeoff_spaces','takeoff_files','takeoff_rows','takeoff_rules','takeoff_allowances'} <= tables:return False,version
        if expected_version >= 40:
            required['takeoff_rows'] = {'selected_rule','generation','sync_issue'}
            required['takeoff_rules'] = {'deleted'}
        if expected_version >= 45:
            required['dedicated_components'] = {'id','short_name','description','size','uom','unit_material','price_source','is_seed','version','updated_at'}
            required['catalog_components'] = {'dedicated_component_id','dedicated_excluded'}
        if expected_version >= 46:
            required['dedicated_components'].update({'labor_pricing','unit_hours','unit_labor_price','labor_source'})
        if expected_version >= 44:
            required['lighting_price_index'] = {'group_id','fixture_key','price_key','display_name','detected_type','source_symbols','hidden'}
            required['lighting_fittings'] = {'fixture_key','type_override','detected','added','removed','symbols','revision'}
        if expected_version >= 43:
            required['tender_revisions'] = {'working_project_id'}
        if expected_version >= 41:
            required['takeoff_rows'].add('description_override')
        if expected_version >= 38:required['project_lines'].add('alternative_supply_costs')
        if expected_version >= 37:required['projects'].add('dc_factor')
        if expected_version >= 34 and 'project_breakdown_areas' not in tables:return False,version
        if expected_version >= 35 and not {'user_team_memberships','project_breakdown_preferences'} <= tables:return False,version
        if expected_version >= 29:required['catalog_items']={'importance_rating'}
        if expected_version >= 32:
            required['projects'].add('excluded_categories')
            column=next((r for r in conn.execute('PRAGMA table_info(projects)') if r[1]=='excluded_categories'),None)
            if column is None or str(column[2]).upper()!='TEXT' or not column[3] or str(column[4] or '').strip('() ').strip("'\"")!='[]':
                return False,version
        present = present and all(table in tables and fields <= {r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')}
                                  for table, fields in required.items())
        # app_migrations uses a release-specific first-column name; positional
        # lookup avoids changing historical schemas just for bookkeeping.
        first = next(iter(conn.execute('PRAGMA table_info(app_migrations)')))[1]
        marker = conn.execute(f'SELECT 1 FROM app_migrations WHERE "{first}"=?', (migration_key,)).fetchone()
        return bool(present and marker), version


def _safety_backup(path, previous):
    """One encrypted pre-upgrade snapshot, separate from daily retention."""
    if not path.exists() or not path.stat().st_size:
        return None
    from .database import _raw_connect
    from .data_protection import private_directory, verify_encrypted_file
    from .snapshot_protection import publish_snapshot
    import tempfile
    folder = private_directory(path.parent / 'upgrade_backups')
    target = folder / f'{path.stem}-before-schema-{CURRENT_SCHEMA}.db.enc'
    # Preserve the first snapshot even after a failed/interrupted migration.
    if target.exists():
        verify_encrypted_file(target, purpose='backup:catalog', database=path)
        return target
    legacy = target.with_suffix('')
    # A previous release's original recovery copy remains intact. If present,
    # encrypt that first copy rather than a potentially half-migrated live DB.
    source_path = legacy if legacy.is_file() and not legacy.is_symlink() else path
    with tempfile.TemporaryDirectory(prefix='.schema-snapshot-', dir=folder) as temporary:
        pending = Path(temporary) / 'snapshot.db'
        pending.touch(mode=0o600)
        with _raw_connect(source_path) as source, _raw_connect(pending) as dest:
            deadline = time.monotonic() + 120
            def progress(status, remaining, total):
                if time.monotonic() > deadline:
                    raise UpgradeError('The safety backup timed out. Stop other database writers and restart the application.')
            source.backup(dest, pages=512, progress=progress)
            if dest.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise UpgradeError('The safety backup could not be verified; no upgrade was started.')
        publish_snapshot(pending, target, purpose='backup:catalog', database=path)
        metadata = target.with_suffix('.json')
        with os.fdopen(os.open(str(metadata), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w', encoding='utf-8') as handle:
            json.dump({'from_schema': previous, 'to_schema': CURRENT_SCHEMA,
                       'database': str(path), 'created_at': time.time(), 'encrypted': True}, handle)
        # One completed protected snapshot per database; do not prune the old
        # snapshot until a replacement has safely been created.
        for old in folder.glob(f'{path.stem}-before-schema-*.db.enc'):
            if old != target and not old.is_symlink():
                old.unlink(); old.with_suffix('.json').unlink(missing_ok=True)
        return target


def ensure_database(path=None):
    from .database import database_path, _raw_connect, _initialize_schema, write_lock
    target = (Path(path) if path is not None else database_path()).expanduser().resolve()
    key = str(target)
    if is_upgrading(target):
        return target
    identity = _identity(target)
    if identity is not None and _ready.get(key) == identity:
        return target
    with write_lock:
        if _identity(target) is not None and _ready.get(key) == _identity(target):
            return target
        target.parent.mkdir(parents=True, exist_ok=True)
        with _process_lock(target.with_name('.' + target.name + '.upgrade.lock')):
            ready, previous = _status(target)
            if not ready:
                backup = _safety_backup(target, previous)
                paths = getattr(_local, 'paths', set())
                _local.paths = paths | {key}
                try:
                    log.warning('Upgrading TEC Flow database to schema %s (safety backup: %s)', CURRENT_SCHEMA, backup)
                    # A complete schema-24 installation needs only the new
                    # access table, not another run of historical backfills.
                    if previous in (32,33,34,35,36,37,38,39,40,41,42,43,44,45,46):
                        pass  # Repair the current marker/column only; never replay historical data backfills.
                    elif previous == 31 and _status(target,31,'v3.3-workspace-memory')[0]:
                        pass  # Add the team alias table without replaying historical migrations.
                    elif previous == 30 and _status(target,30,'v3.3-contributions')[0]:
                        pass
                    elif previous == 29 and _status(target,29,'v3.1-catalog-rating')[0]:
                        pass
                    elif previous == 28 and _status(target,28,'v3.1-item-markups')[0]:
                        pass
                    elif previous == 27 and _status(target,27,'v3.0-review-workflow')[0]:
                        pass
                    elif previous == 26 and _status(target,26,'v2.4-labor-hours')[0]:
                        pass  # Only the review migration below is needed.
                    elif previous == 25 and _status(target,25,'v2.3.3-project-access')[0]:
                        from .release_v24_hours import initialize_hours
                        with _raw_connect(target) as conn:initialize_hours(conn)
                    elif previous == 24 and _status(target, 24, 'v2.3.1-import-profile-auto-upgrade')[0]:
                        from .release_v233 import initialize_v233
                        with _raw_connect(target) as conn:
                            initialize_v233(conn)
                            from .release_v24_hours import initialize_hours
                            initialize_hours(conn)
                    else:
                        _initialize_schema(target)
                    from .roles import upgrade_account_roles
                    with _raw_connect(target) as conn:
                        upgrade_account_roles(conn)
                    from .release_v30_review import initialize_review
                    with _raw_connect(target) as conn:
                        conn.execute('BEGIN IMMEDIATE')
                        initialize_review(conn)
                        from .release_v31_item_markups import initialize_item_markups
                        initialize_item_markups(conn)
                        from .release_v31_rating import initialize_rating
                        initialize_rating(conn)
                        conn.execute('CREATE INDEX IF NOT EXISTS idx_activity_actor ON project_activity(user_id,created_at)')
                        from .utils import utc_now
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v3.3-contributions',utc_now()))
                        conn.execute('CREATE TABLE IF NOT EXISTS user_workspace_state (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(user_id,key))')
                        conn.execute('CREATE TABLE IF NOT EXISTS document_uploads (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,filename TEXT NOT NULL,kind TEXT NOT NULL,created_at TEXT NOT NULL)')
                        conn.execute('CREATE INDEX IF NOT EXISTS document_upload_actor ON document_uploads(user_id,created_at)')
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v3.3-workspace-memory',utc_now()))
                        conn.execute('CREATE TABLE IF NOT EXISTS tender_team_aliases(name TEXT PRIMARY KEY COLLATE NOCASE, team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL)')
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v3.4-team-directory',utc_now()))
                        from .estimate_sections import initialize_sections
                        initialize_sections(conn)
                        if 'area_allocations' not in {r[1] for r in conn.execute('PRAGMA table_info(project_lines)')}:
                            conn.execute("ALTER TABLE project_lines ADD COLUMN area_allocations TEXT NOT NULL DEFAULT '[]'")
                        from .estimate_areas import initialize_breakdown_areas
                        initialize_breakdown_areas(conn)
                        from .teams import initialize_multi_team
                        initialize_multi_team(conn)
                        # Review highlights are project-wide, not browser-local.
                        if 'highlight_level' not in {r[1] for r in conn.execute('PRAGMA table_info(project_lines)')}:
                            conn.execute('ALTER TABLE project_lines ADD COLUMN highlight_level INTEGER NOT NULL DEFAULT 0 CHECK(highlight_level IN (0,1,2))')
                        if 'dc_factor' not in {r[1] for r in conn.execute('PRAGMA table_info(projects)')}:
                            conn.execute('ALTER TABLE projects ADD COLUMN dc_factor REAL NOT NULL DEFAULT 0 CHECK(dc_factor>=0)')
                        conn.execute("INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES('default_dc_factor','0',?)",(utc_now(),))
                        from .lighting_alternatives import initialize as initialize_alternatives
                        initialize_alternatives(conn)
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v3.9-lighting-alternatives',utc_now()))
                        from .takeoffs import initialize as initialize_takeoffs
                        initialize_takeoffs(conn)
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v3.9.3-linked-takeoffs',utc_now()))
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.1-workbook-revisions',utc_now()))
                        if conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.2-takeoff-descriptions',utc_now())).rowcount:
                            from .takeoff_revisions import migrate_reference_titles
                            migrate_reference_titles(conn)
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.3-pseudo-admin',utc_now()))
                        if 'working_project_id' not in {r[1] for r in conn.execute('PRAGMA table_info(tender_revisions)')}:
                            conn.execute('ALTER TABLE tender_revisions ADD COLUMN working_project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL')
                        conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_revision_working_project ON tender_revisions(working_project_id)')
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.5-editable-revisions',utc_now()))
                        from .light_library import initialize as initialize_light_library
                        initialize_light_library(conn)
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.7-light-library',utc_now()))
                        from .dedicated_components import initialize as initialize_dedicated
                        initialize_dedicated(conn)
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',('v4.0.8-dedicated-components',utc_now()))
                        conn.execute('INSERT OR IGNORE INTO app_migrations VALUES (?,?)',(MIGRATION_KEY,utc_now()))
                        conn.execute('UPDATE schema_version SET version=?',(CURRENT_SCHEMA,))
                    with _raw_connect(target) as conn:
                        if conn.execute('PRAGMA quick_check').fetchone()[0] != 'ok' or conn.execute('PRAGMA foreign_key_check').fetchone():
                            raise UpgradeError('Database verification failed after the upgrade. The pre-upgrade backup was retained.')
                    if not _status(target)[0]:
                        raise UpgradeError('Database upgrade did not finish. The pre-upgrade backup was retained.')
                except Exception as exc:
                    log.exception('Automatic TEC Flow database upgrade failed')
                    if isinstance(exc, UpgradeError):
                        raise
                    raise UpgradeError('Automatic database upgrade failed. Your administrator should check server permissions, free disk space and the server error log. The existing database has not been replaced.') from exc
                finally:
                    _local.paths = paths
            # Runs once per worker even when no schema upgrade is needed.
            # Validate the backup key and retire obsolete provider settings.
            from .data_protection import protect_database_settings
            with _raw_connect(target) as conn:
                credential_changed = protect_database_settings(conn)
            if credential_changed:
                with _raw_connect(target) as conn:
                    conn.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()
            _ready[key] = _identity(target)
    return target
