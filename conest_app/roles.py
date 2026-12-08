"""Role boundaries for Estimator and Tenders work."""


def has_workspace_admin_access(role):
    return role in ('admin', 'pseudo_admin')


def upgrade_account_roles(conn):
    """Extend the original users CHECK while retaining IDs and every incoming FK."""
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").fetchone()[0]
    if "'pseudo_admin'" in ddl:
        return
    original = "CHECK(role IN ('admin','user'))"
    if original not in ddl:
        raise ValueError('Unrecognised users role constraint')
    conn.execute('PRAGMA foreign_keys=OFF')
    conn.execute('PRAGMA legacy_alter_table=ON')
    try:
        conn.execute('BEGIN IMMEDIATE')
        indexes = conn.execute("""SELECT sql FROM sqlite_master WHERE tbl_name='users'
                                  AND type IN ('index','trigger') AND sql IS NOT NULL""").fetchall()
        sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name='users'").fetchone()
        conn.execute('ALTER TABLE users RENAME TO users_before_pseudo_admin')
        conn.execute(ddl.replace(original, "CHECK(role IN ('admin','user','pseudo_admin'))"))
        conn.execute('INSERT INTO users SELECT * FROM users_before_pseudo_admin')
        conn.execute('DROP TABLE users_before_pseudo_admin')
        for entry in indexes:
            conn.execute(entry[0])
        if sequence:
            conn.execute("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='users'", (sequence[0],))
        if conn.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('Account relationship check failed')
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.execute('PRAGMA legacy_alter_table=OFF')
        conn.execute('PRAGMA foreign_keys=ON')
