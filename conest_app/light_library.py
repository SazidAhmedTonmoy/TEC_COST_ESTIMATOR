"""Search index for quoted luminaires. Quotes and component rows stay intact."""
import json
import re
from decimal import Decimal

from .accounts import AccessError
from .light_labels import clean_name, detect_symbols, detect_type, is_clutter, normalize_symbols
from .utils import clean_text, json_dumps, stable_hash


def initialize(conn):
    # Called inside the startup migration transaction, including after a legacy merge.
    conn.execute("""CREATE TABLE IF NOT EXISTS lighting_fittings(
        fixture_key TEXT PRIMARY KEY, type_override TEXT NOT NULL DEFAULT '',
        detected TEXT NOT NULL DEFAULT '[]', added TEXT NOT NULL DEFAULT '[]',
        removed TEXT NOT NULL DEFAULT '[]', symbols TEXT NOT NULL DEFAULT '[]',
        revision INTEGER NOT NULL DEFAULT 0)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS lighting_price_index(
        group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
        fixture_key TEXT NOT NULL REFERENCES lighting_fittings(fixture_key),
        price_key TEXT NOT NULL, display_name TEXT NOT NULL, detected_type TEXT NOT NULL,
        source_symbols TEXT NOT NULL, hidden INTEGER NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_light_price_key ON lighting_price_index(price_key)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_light_fixture ON lighting_price_index(fixture_key)")
    ids = [r[0] for r in conn.execute("""SELECT g.id FROM groups g LEFT JOIN lighting_price_index p
                                      ON g.id=p.group_id WHERE p.group_id IS NULL ORDER BY g.id""")]
    index_groups(conn, ids)


def _fold(value):
    return clean_text(value).casefold()


def _model(supplier, cat, title):
    return [_fold(supplier), _fold(cat), _fold(title)]


def _price_key(item, fixture, title):
    # Compare the actual bill of materials per fitting, not the number of
    # fittings ordered or just the rounded dollar amount on the card.
    if item['connected_unit_ex'] is None:
        return 'incomplete-' + str(item['id'])
    divisor = Decimal(str(item['base_qty']))

    def ratio(value):
        if value is None:
            return None
        return str((Decimal(str(value)) / divisor).normalize())

    parts = []
    for line in item['components']:
        if not line['included']:
            continue
        name = line['description'] or ''
        model = _model(line['supplier'], line['cat_no'], clean_name(name, detect_symbols(name)))
        parts.append(json_dumps([model, ratio(line['quantity']), line['unit_ex'], ratio(line['resolved_total_ex'])]))
    return stable_hash([fixture, _fold(title), _fold(item['primary_unit']), sorted(parts)])


def _index_row(item, existing_key=None):
    primary = item['components'][0] if item['components'] else {}
    original = primary.get('original') or {}
    raw = original.get('Description') or primary.get('raw_description') or item['description'] or ''
    raw = str(raw)
    symbols = detect_symbols(item['description'], item['type_code'])
    source_tags = detect_symbols(raw, item['type_code'])
    symbols = list(dict.fromkeys(symbols + source_tags))
    title = clean_name(item['description'], symbols)
    # A working name, nickname or price correction does not change the identity
    # of the product supplied, or detach its previously assigned drawing tags.
    model = _model(original.get('Supplier') or item['supplier'], original.get('Cat No') or item['cat_no'],
                   clean_name(raw, source_tags))
    fixture = existing_key or stable_hash(model)
    hidden = is_clutter(title) and all(is_clutter(c['description']) for c in item['components'][1:] if c['included'])
    return (item['id'], fixture, _price_key(item, fixture, title), title, detect_type(title),
            json_dumps(symbols), int(hidden))


def _refresh_fitting(conn, key, changes=None):
    """Carry manual additions and explicit removals across subsequent imports."""
    changes = changes or {}
    current = conn.execute('SELECT * FROM lighting_fittings WHERE fixture_key=?', (key,)).fetchone()
    tags = conn.execute('''SELECT source_symbols FROM lighting_price_index
                           WHERE fixture_key=? ORDER BY group_id''', (key,))
    detected = list(dict.fromkeys(tag for row in tags for tag in json.loads(row[0])))
    added, removed = json.loads(current['added']), json.loads(current['removed'])
    if 'symbols' in changes:
        chosen = changes['symbols']
        removed = [s for s in dict.fromkeys(removed + detected) if s not in chosen]
        added = [s for s in chosen if s not in detected]
    symbols = list(dict.fromkeys([s for s in detected if s not in removed] + added))
    data = (changes.get('light_type', current['type_override']), json_dumps(detected),
            json_dumps(added), json_dumps(removed), json_dumps(symbols))
    if data != tuple(current[c] for c in ('type_override', 'detected', 'added', 'removed', 'symbols')):
        conn.execute("""UPDATE lighting_fittings SET type_override=?,detected=?,added=?,removed=?,symbols=?,
                        revision=revision+1 WHERE fixture_key=?""", (*data, key))


def index_groups(conn, ids, changes=None):
    """Index existing and new quotes in batches, in the same transaction as the source."""
    from .light_prices import _get_items
    touched = set()
    for start in range(0, len(ids), 250):
        batch = ids[start:start+250]
        # Keep the original fitting identity even if a user supplies a missing
        # catalogue number, or edits a legacy record without a source snapshot.
        marks = ','.join('?' for _ in batch)
        existing = dict(conn.execute(f'SELECT group_id,fixture_key FROM lighting_price_index WHERE group_id IN ({marks})', batch))
        rows = [_index_row(item, existing.get(item['id'])) for item in _get_items(conn, batch)]
        keys = {row[1] for row in rows}
        conn.executemany('INSERT OR IGNORE INTO lighting_fittings(fixture_key) VALUES(?)', [(k,) for k in keys])
        conn.executemany("""INSERT INTO lighting_price_index
            (group_id,fixture_key,price_key,display_name,detected_type,source_symbols,hidden)
            VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(group_id) DO UPDATE SET price_key=excluded.price_key,
            display_name=excluded.display_name,detected_type=excluded.detected_type,
            source_symbols=excluded.source_symbols,hidden=excluded.hidden""", rows)
        touched.update(keys)
    for key in touched:
        _refresh_fitting(conn, key, changes)


def label_changes(payload, before):
    changes = {}
    if 'light_type' in payload or 'symbols' in payload:
        version = payload.get('labels_revision')
        if type(version) is not int or version != before['labels_revision']:
            raise AccessError(409, 'The shared light type or drawing symbols changed. Reopen the light and try again.')
    if 'symbols' in payload:
        changes['symbols'] = normalize_symbols(payload['symbols'])
    if 'light_type' in payload:
        value = payload['light_type']
        if not isinstance(value, str) or len(value.strip()) > 80 or not value.isprintable():
            raise ValueError('Enter a light type up to 80 characters long.')
        changes['light_type'] = clean_text(value)
    return changes


def annotate(conn, items, detail=False):
    if not items:
        return
    by_id = {item['id']:item for item in items}
    marks = ','.join('?' for _ in items)
    for row in conn.execute(f"""SELECT p.*,f.type_override,f.symbols,f.detected,f.revision,
        (SELECT COUNT(*) FROM lighting_price_index x WHERE x.price_key=p.price_key) AS source_count
        FROM lighting_price_index p JOIN lighting_fittings f ON f.fixture_key=p.fixture_key
        WHERE p.group_id IN ({marks})""", tuple(by_id)):
        item = by_id[row['group_id']]
        item.update(display_name=row['display_name'], light_type=row['type_override'] or row['detected_type'],
                    symbols=json.loads(row['symbols']), source_count=row['source_count'],
                    hidden=bool(row['hidden'] and not row['type_override']))
        if detail:
            item.update(detected_type=row['detected_type'], detected_symbols=json.loads(row['detected']),
                        labels_revision=row['revision'], type_overridden=bool(row['type_override']), sources=[])
            if row['source_count'] > 1:
                item['sources'] = [dict(s) for s in conn.execute("""SELECT g.id,
                    COALESCE(g.reference_override,q.reference) AS reference,
                    COALESCE(g.project_override,q.project) AS project,
                    COALESCE(g.quote_date_override,q.quote_date) AS quote_date
                    FROM lighting_price_index p JOIN groups g ON g.id=p.group_id
                    JOIN quotes q ON q.id=g.quote_id WHERE p.price_key=?
                    ORDER BY quote_date DESC,q.id DESC,g.id""", (row['price_key'],))]


def search_ids(conn, query, suppliers, include_hidden, limit, offset):
    clauses, params = [], []
    if not include_hidden:
        clauses.append("(p.hidden=0 OR f.type_override<>'')")
    for term in _fold(query).split()[:12]:
        # Match complete drawing tags. D1 must not return the D10 fitting.
        if re.fullmatch(r'[a-z]{1,5}[-_]?\d{1,3}(?:\.\d{1,2})?[a-z]{0,2}', term):
            # A catalogue code or component specification can also resemble a
            # symbol. Preserve those searches without bringing removed tags back
            # from the original supplier description.
            clauses.append("""(instr(lower(f.symbols),?)>0 OR light_token(?,
                CASE WHEN instr(lower(p.source_symbols),?)>0 THEN
                    p.display_name||' '||coalesce(g.cat_no,'')||' '||
                    coalesce(g.project_override,q.project,'')||' '||coalesce(g.reference_override,q.reference,'')
                ELSE coalesce(g.search_text,'') END ||' '||coalesce(g.nickname,'')||' '||
                coalesce(g.notes,'')||' '||coalesce(nullif(f.type_override,''),p.detected_type)))""")
            params.extend((json_dumps(term), term, json_dumps(term)))
        else:
            clauses.append("""instr(lower(coalesce(g.search_text,'')||' '||coalesce(g.nickname,'')||' '||
                coalesce(g.description,'')||' '||f.symbols||' '||coalesce(nullif(f.type_override,''),p.detected_type)),?)>0""")
            params.append(term)
    if suppliers:
        marks = ','.join('?' for _ in suppliers)
        clauses.append(f"""(g.supplier COLLATE NOCASE IN ({marks}) OR EXISTS (SELECT 1 FROM lines sl
                        WHERE sl.group_id=g.id AND sl.supplier COLLATE NOCASE IN ({marks})))""")
        params.extend(suppliers + suppliers)
    conn.create_function('light_token', 2, lambda token, text:
                         int(bool(re.search(r'(?<!\w)' + re.escape(token) + r'(?!\w)', text, re.I))))
    where = ' AND '.join(clauses) or '1=1'
    source = f"""FROM lighting_price_index p JOIN lighting_fittings f ON f.fixture_key=p.fixture_key
                 JOIN groups g ON g.id=p.group_id JOIN quotes q ON q.id=g.quote_id WHERE {where}"""
    total = conn.execute(f'SELECT COUNT(DISTINCT p.price_key) {source}', params).fetchone()[0]
    ids = conn.execute(f"""WITH matches AS (
        SELECT g.id, q.id AS quote_id, COALESCE(g.quote_date_override,q.quote_date) AS stamp,
            ROW_NUMBER() OVER (PARTITION BY p.price_key ORDER BY COALESCE(g.quote_date_override,q.quote_date)
            DESC,q.id DESC,g.id) AS rank {source})
        SELECT id FROM matches WHERE rank=1 ORDER BY stamp DESC,quote_id DESC,id LIMIT ? OFFSET ?""",
        (*params, limit, offset))
    return total, [r[0] for r in ids]
