"""Editable teams and live team-based project access."""
from .roles import has_workspace_admin_access
from .utils import utc_now
from .accounts import AccessError


def initialize_teams(conn):
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS app_migrations(name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS teams(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL COLLATE NOCASE UNIQUE,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS project_teams(
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            team_id INTEGER NOT NULL REFERENCES teams(id),
            assigned_by INTEGER REFERENCES users(id), assigned_at TEXT NOT NULL,
            PRIMARY KEY(project_id,team_id)
        );
        CREATE TABLE IF NOT EXISTS tender_team_aliases(name TEXT PRIMARY KEY COLLATE NOCASE, team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL);
        CREATE INDEX IF NOT EXISTS idx_project_teams_team ON project_teams(team_id,project_id);
    ''')
    additions={'users':{'team_id':'INTEGER REFERENCES teams(id)'},'projects':{
        'created_by':'INTEGER REFERENCES users(id)', 'needs_admin_review':'INTEGER NOT NULL DEFAULT 0',
        'admin_reviewed_at':'TEXT', 'admin_reviewed_by':'INTEGER REFERENCES users(id)',
        'revision':'INTEGER NOT NULL DEFAULT 0'},
        'project_lines':{'revision':'INTEGER NOT NULL DEFAULT 0'},
        'sources':{'imported_by':'INTEGER REFERENCES users(id)'}}
    for table,fields in additions.items():
        existing={r['name'] for r in conn.execute(f'PRAGMA table_info({table})')}
        for name,definition in fields.items():
            if name not in existing:conn.execute(f'ALTER TABLE {table} ADD COLUMN {name} {definition}')
    conn.execute('CREATE INDEX IF NOT EXISTS idx_users_team ON users(team_id,role)')
    conn.commit()
    conn.execute('BEGIN IMMEDIATE')
    if not conn.execute("SELECT 1 FROM app_migrations WHERE name='v1.8-team-roster'").fetchone():
        from .initial_roster import INITIAL_ROSTER
        now=utc_now()
        for name in ("Internal Team", "Eman's Team"):
            conn.execute('INSERT OR IGNORE INTO teams(name,created_at,updated_at) VALUES (?,?,?)',(name,now,now))
        team_ids={r['name']:r['id'] for r in conn.execute('SELECT id,name FROM teams')}
        # Apply the requested roster once. Later restarts preserve changed passwords,
        # renamed teams, role changes and membership edits.
        for entry in INITIAL_ROSTER:
            username,name,encoded,role,team=entry
            found=conn.execute('SELECT id FROM users WHERE username=? COLLATE NOCASE',(username,)).fetchone()
            values=(name,encoded,role,team_ids.get(team),now)
            if found:
                conn.execute('''UPDATE users SET name=?,password_hash=?,role=?,team_id=?,updated_at=?,
                    is_active=1,must_change_password=1 WHERE id=?''',(*values,found['id']))
                conn.execute('DELETE FROM sessions WHERE user_id=?',(found['id'],))
            else:
                conn.execute('''INSERT INTO users(name,password_hash,role,team_id,updated_at,username,
                    created_at,job_title,must_change_password) VALUES (?,?,?,?,?,?,?,'',1)''',(*values,username,now))
        # Preserve existing users outside the supplied roster and give regular
        # users a default team where no team was previously available.
        conn.execute("UPDATE users SET team_id=? WHERE role='user' AND team_id IS NULL",(team_ids['Internal Team'],))
        conn.execute("UPDATE users SET team_id=NULL WHERE role='admin'")
        conn.execute('''INSERT OR IGNORE INTO project_teams(project_id,team_id,assigned_by,assigned_at)
            SELECT a.project_id,u.team_id,a.assigned_by,a.assigned_at FROM project_assignments a
            JOIN users u ON u.id=a.user_id WHERE u.team_id IS NOT NULL''')
        conn.execute('''UPDATE projects SET created_by=(SELECT user_id FROM project_activity a
            WHERE a.project_id=projects.id AND a.action='Created project' ORDER BY a.id LIMIT 1)
            WHERE created_by IS NULL''')
        conn.execute('INSERT INTO app_migrations VALUES (?,?)',('v1.8-team-roster',now))
    # Retain the historic migration marker, but bundled starter credentials
    # must finish password setup before accessing business data.
    if not conn.execute("SELECT 1 FROM app_migrations WHERE name='v1.13-existing-roster-ready'").fetchone():
        from .initial_roster import INITIAL_ROSTER
        for entry in INITIAL_ROSTER:
            conn.execute('UPDATE users SET must_change_password=1 WHERE password_hash=?',(entry[2],))
        conn.execute('INSERT INTO app_migrations VALUES (?,?)',('v1.13-existing-roster-ready',utc_now()))
    conn.commit()


def initialize_multi_team(conn):
    conn.execute('''CREATE TABLE IF NOT EXISTS user_team_memberships(
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id,team_id))''')
    conn.execute('CREATE INDEX IF NOT EXISTS idx_multi_team ON user_team_memberships(team_id,user_id)')
    conn.execute("INSERT OR IGNORE INTO user_team_memberships(user_id,team_id) SELECT id,team_id FROM users WHERE role IN ('user','pseudo_admin') AND team_id IS NOT NULL")


def user_team_ids(conn,user_id):
    return [r[0] for r in conn.execute('SELECT team_id FROM user_team_memberships WHERE user_id=? ORDER BY team_id',(user_id,))]


def set_user_teams(conn,user_id,team_ids,preferred=None):
    if not isinstance(team_ids,list) or len(team_ids)>250 or any(type(x) is not int or x<=0 for x in team_ids):
        raise ValueError('Choose valid teams')
    ids=sorted(set(team_ids))
    if ids:
        found={r[0] for r in conn.execute('SELECT id FROM teams WHERE id IN ('+','.join('?' for _ in ids)+')',ids)}
        if len(found)!=len(ids):raise ValueError('Choose an existing team')
    conn.execute('DELETE FROM user_team_memberships WHERE user_id=?',(user_id,))
    conn.executemany('INSERT INTO user_team_memberships(user_id,team_id) VALUES(?,?)',[(user_id,tid) for tid in ids])
    old=conn.execute('SELECT team_id,role FROM users WHERE id=?',(user_id,)).fetchone()
    primary=preferred if preferred in ids else old['team_id'] if old['team_id'] in ids else (ids[0] if ids else None)
    if old['role']=='admin':primary=None
    conn.execute('UPDATE users SET team_id=?,updated_at=? WHERE id=?',(primary,utc_now(),user_id))


def team_default_homepage(conn,team_id,name):
    row=conn.execute('SELECT value FROM settings WHERE key=?',(f'team_homepage:{team_id}',)).fetchone()
    if row and row['value'] in ('estimator','tenders'):return row['value']
    return 'estimator' if team_uses_estimator(conn,team_id,name) else 'tenders'


def effective_homepage(conn,user_id,role,team_ids,primary_id=None):
    row=conn.execute('SELECT value FROM settings WHERE key=?',(f'user_homepage:{user_id}',)).fetchone()
    if row and row['value'] in ('estimator','tenders'):return row['value']
    if role=='admin':return 'estimator'
    if not team_ids:return 'estimator' if role=='pseudo_admin' else 'tenders'
    chosen=primary_id if primary_id in team_ids else team_ids[0]
    team=conn.execute('SELECT name FROM teams WHERE id=?',(chosen,)).fetchone()
    return team_default_homepage(conn,chosen,team['name']) if team else 'tenders'


def team_uses_estimator(conn, team_id, name):
    """Preference for reporting only, stored in the existing settings table.

    Existing TEC AU/Eman's teams default off; all other teams default on.
    An administrator's explicit selection always wins, including after a rename.
    """
    row = conn.execute('SELECT value FROM settings WHERE key=?',
        (f'team_uses_estimator:{team_id}',)).fetchone()
    if row is not None:
        return row['value'] == '1'
    return name.strip().casefold() not in {'tec au team', 'tec au', "eman's team"}


def validate_team(conn, role, team_id):
    if role=='admin': return None
    if team_id in (None,''):return None
    if type(team_id) is not int or not conn.execute('SELECT 1 FROM teams WHERE id=?',(team_id,)).fetchone():
        raise ValueError('Choose a valid team')
    return team_id


def list_teams(conn, user):
    where='' if has_workspace_admin_access(user['role']) else ' WHERE id IN (SELECT team_id FROM user_team_memberships WHERE user_id=?)'
    args=() if has_workspace_admin_access(user['role']) else (user['id'],)
    result=[]
    for row in conn.execute('SELECT * FROM teams'+where+' ORDER BY name COLLATE NOCASE',args):
        team=dict(row)
        team['uses_estimator']=team_uses_estimator(conn,team['id'],team['name'])
        team['default_homepage']=team_default_homepage(conn,team['id'],team['name'])
        team['members']=[dict(u) for u in conn.execute('''SELECT u.id,u.name,u.username,u.is_active FROM users u
            JOIN user_team_memberships ut ON ut.user_id=u.id
            WHERE ut.team_id=? AND u.role IN ('user','pseudo_admin') ORDER BY u.name COLLATE NOCASE''',(team['id'],))]
        result.append(team)
    return result


def save_team(conn, payload, actor, team_id=None):
    if actor['role']!='admin':raise AccessError(403,'Administrator access is required')
    if set(payload)-{'name','member_ids','uses_estimator','default_homepage'}:raise ValueError('Unknown team field')
    if 'uses_estimator' in payload and type(payload['uses_estimator']) is not bool:
        raise ValueError('Choose whether the team uses Estimator')
    if 'default_homepage' in payload and payload['default_homepage'] not in ('estimator','tenders'):
        raise ValueError('Choose Estimator or Tenders as the team homepage')
    current=conn.execute('SELECT * FROM teams WHERE id=?',(team_id,)).fetchone() if team_id else None
    if team_id and not current:raise LookupError('Team not found')
    name=str(payload.get('name',current['name'] if current else '')).strip()
    if not 1<=len(name)<=100:raise ValueError('Team name must contain 1 to 100 characters')
    now=utc_now()
    if current:
        conn.execute('INSERT INTO tender_team_aliases VALUES(?,?) ON CONFLICT(name) DO UPDATE SET team_id=excluded.team_id',(current['name'],team_id))
        conn.execute('UPDATE teams SET name=?,updated_at=? WHERE id=?',(name,now,team_id))
    else:team_id=conn.execute('INSERT INTO teams(name,created_at,updated_at) VALUES (?,?,?)',(name,now,now)).lastrowid
    if 'uses_estimator' in payload:
        conn.execute('''INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at''',
            (f'team_uses_estimator:{team_id}', '1' if payload['uses_estimator'] else '0', now))
    if 'default_homepage' in payload:
        conn.execute('''INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at''',
            (f'team_homepage:{team_id}',payload['default_homepage'],now))
    if 'member_ids' in payload:
        ids=payload['member_ids']
        if not isinstance(ids,list) or len(ids)>500 or any(type(i) is not int or i<=0 for i in ids):
            raise ValueError('Choose valid team members')
        for uid in ids:
            member=conn.execute('SELECT role FROM users WHERE id=?',(uid,)).fetchone()
            if not member or member['role'] not in ('user','pseudo_admin'):raise ValueError('Choose a User or Pseudo Admin for team membership')
        before={r[0] for r in conn.execute('SELECT user_id FROM user_team_memberships WHERE team_id=?',(team_id,))}
        selected=set(ids)
        for uid in before-selected:
            rest=[tid for tid in user_team_ids(conn,uid) if tid!=team_id]
            set_user_teams(conn,uid,rest)
        for uid in selected-before:
            set_user_teams(conn,uid,user_team_ids(conn,uid)+[team_id])
    return next(t for t in list_teams(conn,actor) if t['id']==team_id)


def delete_team(conn, team_id, actor):
    if actor['role']!='admin':raise AccessError(403,'Administrator access is required')
    row=conn.execute('SELECT name FROM teams WHERE id=?',(team_id,)).fetchone()
    if not row:raise LookupError('Team not found')
    conn.execute('INSERT INTO tender_team_aliases VALUES(?,?) ON CONFLICT(name) DO UPDATE SET team_id=excluded.team_id',(row['name'],team_id))
    for (uid,) in conn.execute('SELECT user_id FROM user_team_memberships WHERE team_id=?',(team_id,)).fetchall():
        set_user_teams(conn,uid,[tid for tid in user_team_ids(conn,uid) if tid!=team_id])
    conn.execute('DELETE FROM project_teams WHERE team_id=?',(team_id,))
    conn.execute('DELETE FROM teams WHERE id=?',(team_id,))
    conn.execute('DELETE FROM settings WHERE key IN (?,?)',(f'team_uses_estimator:{team_id}',f'team_homepage:{team_id}'))
    return {'success':True}
