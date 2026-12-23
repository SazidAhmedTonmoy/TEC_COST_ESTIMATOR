"""Shared base material rates and labour defaults. Catalog rows carry their resolved cost for every
existing calculation path. Estimate and revision snapshots remain independent.
All writes use the caller's database transaction.
"""
from __future__ import annotations

from collections import Counter, defaultdict
import json
import math

from .database import refresh_catalog_index
from .dedicated_match import SEEDS, match_component, compatible_unit
from .utils import clean_text, utc_now


def initialize(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS dedicated_components(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        short_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        description TEXT NOT NULL, size TEXT NOT NULL, uom TEXT NOT NULL,
        unit_material REAL CHECK(unit_material IS NULL OR unit_material >= 0),
        price_source TEXT NOT NULL DEFAULT 'unset',
        is_seed INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)""")
    fields = {r[1] for r in conn.execute('PRAGMA table_info(dedicated_components)')}
    for name, definition in (
        ('labor_pricing', "TEXT NOT NULL DEFAULT 'hours'"),
        ('unit_hours', 'REAL NOT NULL DEFAULT 0'),
        ('unit_labor_price', 'REAL NOT NULL DEFAULT 0'),
        ('labor_source', "TEXT NOT NULL DEFAULT 'unset'"),
    ):
        if name not in fields:
            conn.execute(f'ALTER TABLE dedicated_components ADD COLUMN {name} {definition}')
    cols = {r[1] for r in conn.execute('PRAGMA table_info(catalog_components)')}
    if 'dedicated_component_id' not in cols:
        conn.execute('ALTER TABLE catalog_components ADD COLUMN dedicated_component_id INTEGER REFERENCES dedicated_components(id)')
    if 'dedicated_excluded' not in cols:
        conn.execute('ALTER TABLE catalog_components ADD COLUMN dedicated_excluded INTEGER NOT NULL DEFAULT 0')
    conn.execute('CREATE INDEX IF NOT EXISTS idx_dedicated_usage ON catalog_components(dedicated_component_id,catalog_item_id)')
    for item in SEEDS:
        conn.execute("""INSERT OR IGNORE INTO dedicated_components
            (short_name,description,size,uom,is_seed,updated_at)
            VALUES (:short_name,:description,:size,:uom,1,:now)""", {**item, 'now': utc_now()})
    if _backfill(conn):
        refresh_catalog_index(conn)
    _infer_linked_labor(conn)


def list_components(conn):
    return [dict(r) for r in conn.execute("""SELECT d.*, COUNT(c.id) AS row_count,
            COUNT(DISTINCT c.catalog_item_id) AS catalog_count
        FROM dedicated_components d LEFT JOIN catalog_components c ON c.dedicated_component_id=d.id
        GROUP BY d.id ORDER BY d.id""")]


def registry(conn):
    return {r['id']: dict(r) for r in conn.execute('SELECT * FROM dedicated_components')}


def _set_initial_price(conn, entry, value):
    # An explicitly set zero is valid and must never be overwritten by an import.
    if entry['unit_material'] is not None:
        return
    conn.execute("""UPDATE dedicated_components SET unit_material=?, price_source='catalog',
                    updated_at=?, version=version+1 WHERE id=? AND unit_material IS NULL""",
                 (value, utc_now(), entry['id']))
    entry.update(unit_material=value, price_source='catalog', version=entry['version'] + 1)
    _propagate(conn, entry)


def _propagate(conn, entry):
    conn.execute("""UPDATE catalog_components SET unit_material=?
        WHERE dedicated_component_id=? AND unit_material<>?""",
        (entry['unit_material'], entry['id'], entry['unit_material']))


def _labor_tuple(row):
    basis = row.get('labor_pricing', 'hours')
    if basis not in ('hours', 'fixed'):
        raise ValueError('Select hours or fixed labour pricing.')
    name = 'unit_hours' if basis == 'hours' else 'unit_labor_price'
    value = row.get(name)
    try:
        amount = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError('Enter labour per unit.') from None
    if isinstance(value, bool) or not math.isfinite(amount) or not 0 <= amount <= 1e9:
        raise ValueError('Labour per unit must be between 0 and 1,000,000,000.')
    return (basis, amount, 0.0) if basis == 'hours' else (basis, 0.0, amount)


def _observe_labor(counter, row):
    try:
        basis, hours, fixed = _labor_tuple(row)
    except ValueError:
        return
    # Zero can be intentional, e.g. fixings included in assembly labour.
    counter[basis, float(format(hours, '.15g')), float(format(fixed, '.15g'))] += 1


def _initial_labor(conn, entry, observations):
    if observations and entry['labor_source'] == 'unset':
        basis, hours, fixed = observations.most_common(1)[0][0]
        conn.execute("""UPDATE dedicated_components SET labor_pricing=?, unit_hours=?,
            unit_labor_price=?, labor_source='catalog', updated_at=?, version=version+1
            WHERE id=? AND labor_source='unset'""", (basis, hours, fixed, utc_now(), entry['id']))
        entry.update(labor_pricing=basis, unit_hours=hours, unit_labor_price=fixed,
                     labor_source='catalog', version=entry['version'] + 1)


def _infer_linked_labor(conn, only_id=None):
    """Choose an observed allowance without rewriting the source rows."""
    entries = registry(conn)
    observations = defaultdict(Counter)
    for row in conn.execute("""SELECT c.dedicated_component_id, c.labor_pricing,
            c.unit_hours, c.unit_labor_price
        FROM catalog_components c JOIN catalog_items i ON i.id=c.catalog_item_id
        JOIN dedicated_components d ON d.id=c.dedicated_component_id
        WHERE d.labor_source='unset' AND (? IS NULL OR d.id=?)
          AND i.work_type NOT IN ('supply_only','installation_only') AND c.is_supply_copy=0
        ORDER BY i.is_active DESC, i.updated_at DESC, c.id DESC""", (only_id, only_id)):
        _observe_labor(observations[row[0]], dict(row))
    for key, choices in observations.items():
        _initial_labor(conn, entries[key], choices)


def workbook_rates(conn, assemblies, *, persist=False):
    """Forecast one shared price across a batch, including an empty library.
    Previewing must not change the library. On commit use only selected records.
    """
    entries = registry(conn)
    if all(item['unit_material'] is not None and (not persist or item['labor_source'] != 'unset')
           for item in entries.values()):
        return entries
    observations = defaultdict(Counter)
    allowances = defaultdict(Counter)
    for assembly in assemblies:
        if not isinstance(assembly, dict):
            assembly = vars(assembly)
        if assembly.get('work_type') == 'installation_only':
            continue
        for row in assembly['components']:
            if not isinstance(row, dict):
                row = vars(row)
            price = row.get('unit_material')
            if row.get('is_supply_copy'):
                continue
            key = match_component(row, entries)
            if key is None:
                continue
            if entries[key]['unit_material'] is None and price and 0 < price <= 1e9:
                observations[key][float(format(price, '.15g'))] += 1
            if persist and assembly.get('work_type') != 'supply_only' and entries[key]['labor_source'] == 'unset':
                _observe_labor(allowances[key], row)
    for key, choices in allowances.items():
        _initial_labor(conn, entries[key], choices)
    for key, prices in observations.items():
        price = prices.most_common(1)[0][0]
        if persist:
            _set_initial_price(conn, entries[key], price)
        else:
            entries[key]['unit_material'] = price
    return entries


def _backfill(conn, only_id=None):
    """Match by material identity, dimension and compatible unit. New library
    entries never steal a link or restore an intentionally independent rate."""
    entries = registry(conn)
    linked = []
    observations = defaultdict(Counter)
    for r in conn.execute("""SELECT c.id,c.description,c.item_no,c.size,c.uom,c.unit_material
        FROM catalog_components c JOIN catalog_items i ON i.id=c.catalog_item_id
        WHERE c.dedicated_component_id IS NULL AND c.dedicated_excluded=0
          AND i.work_type<>'installation_only' AND c.is_supply_copy=0
        ORDER BY i.is_active DESC, i.updated_at DESC, c.id DESC"""):
        key = match_component(r, entries)
        if key is None or (only_id is not None and key != only_id):
            continue
        linked.append((key, r['id']))
        value = r['unit_material']
        if value and 0 < value <= 1e9:
            observations[key][float(format(value, '.15g'))] += 1
    # Counter preserves source order for ties. Choose an observed price, never
    # an average or a fabricated default. Ignore zero placeholders.
    for key, prices in observations.items():
        _set_initial_price(conn, entries[key], prices.most_common(1)[0][0])
    conn.executemany("""UPDATE catalog_components SET dedicated_component_id=?,
        unit_material=COALESCE(?,unit_material) WHERE id=?""",
        ((key, entries[key]['unit_material'], row_id) for key, row_id in linked))
    return len(linked)


def resolve_rows(conn, rows, work_type, *, automatic=True, entries=None, seed=True):
    """Resolve submitted or imported rows before totals, snapshots or storage.
    Missing ID enables matching. An explicit null opts out for a manual price.
    Pass seed=False for read-only previews and estimate-only work.
    """
    if not rows:
        return
    if entries is None:
        entries = registry(conn)
    to_price = []
    allowances = defaultdict(Counter)
    for row in rows:
        key = row.get('dedicated_component_id')
        explicit = key is not None
        excluded = 'dedicated_component_id' in row and key is None and row.get('dedicated_excluded', 1)
        if work_type == 'installation_only' or row.get('is_supply_copy'):
            if explicit:
                raise ValueError('Remove the dedicated component from this installation-only or fitting copy row.')
            continue
        if explicit:
            if type(key) is not int or key not in entries:
                raise ValueError('Choose a valid dedicated component.')
            if not compatible_unit(row.get('uom'), entries[key]['uom']):
                raise ValueError('The detail unit must match the dedicated component unit.')
        elif automatic and not excluded:
            key = match_component(row, entries)
        if key is None:
            continue
        entry = entries[key]
        price = row.get('unit_material', 0)
        if seed and entry['unit_material'] is None and price and 0 < price <= 1e9:
            _set_initial_price(conn, entry, price)
        if seed and work_type != 'supply_only' and entry['labor_source'] == 'unset':
            _observe_labor(allowances[key], row)
        to_price.append((row, entry, explicit))
    for key, choices in allowances.items():
        _initial_labor(conn, entries[key], choices)
    for row, entry, explicit in to_price:
        if entry['unit_material'] is None and explicit and not row.get('dedicated_pending'):
            raise ValueError('Set the base price in Dedicated Components before linking this item.')
        # Only a fresh selection adopts the default. Reopening a linked row,
        # saving an estimate twice, or matching an import keeps local labour.
        if (explicit and row.get('use_dedicated_labor', True) and work_type != 'supply_only'
                and entry['labor_source'] != 'unset'):
            row.update(labor_pricing=entry['labor_pricing'], unit_hours=entry['unit_hours'],
                       unit_labor_price=entry['unit_labor_price'])
        row.update(dedicated_component_id=entry['id'], dedicated_excluded=0, use_dedicated_labor=False,
                   dedicated_pending=entry['unit_material'] is None)
        if entry['unit_material'] is not None:
            row['unit_material'] = entry['unit_material']


def _apply_labor(conn, entry):
    """Collect actual changes so a labour sync excludes unchanged and supply-only items."""
    predicate = """dedicated_component_id=:id AND is_supply_copy=0
        AND catalog_item_id IN (SELECT id FROM catalog_items
                                WHERE work_type NOT IN ('supply_only','installation_only'))
        AND (labor_pricing<>:labor_pricing OR unit_hours<>:unit_hours
             OR unit_labor_price<>:unit_labor_price)"""
    affected = {r[0] for r in conn.execute(
        'SELECT DISTINCT catalog_item_id FROM catalog_components WHERE ' + predicate, entry)}
    if affected:
        conn.execute("""UPDATE catalog_components SET labor_pricing=:labor_pricing,
            unit_hours=:unit_hours, unit_labor_price=:unit_labor_price WHERE """ + predicate, entry)
    return affected


def _record_catalog_prices(conn, entry, user_id, changed=None):
    """Save price history in two ordered queries, without loading every variant
    and alias once per affected catalog item."""
    parts = defaultdict(list)
    for r in conn.execute("""SELECT c.* FROM catalog_components c
        WHERE catalog_item_id IN (SELECT catalog_item_id FROM catalog_components WHERE dedicated_component_id=?)
        ORDER BY catalog_item_id,line_order""", (entry['id'],)):
        parts[r['catalog_item_id']].append(dict(r))
    now = utc_now()
    source = 'Dedicated component · ' + entry['short_name']
    rows = conn.execute("""SELECT i.id,i.name,i.base_uom,i.work_type,
        SUM(c.quantity_per_unit*c.unit_material*c.material_factor) AS unit_material,
        SUM(CASE WHEN c.labor_pricing='hours' THEN c.quantity_per_unit*c.unit_hours*c.labor_factor ELSE 0 END) AS unit_hours,
        SUM(CASE WHEN c.labor_pricing='fixed' THEN c.quantity_per_unit*c.unit_labor_price*c.labor_factor ELSE 0 END) AS unit_labor_price
        FROM catalog_items i JOIN catalog_components c ON i.id=c.catalog_item_id
        WHERE i.id IN (SELECT catalog_item_id FROM catalog_components WHERE dedicated_component_id=?)
        GROUP BY i.id""", (entry['id'],))
    conn.executemany("""INSERT INTO catalog_price_history
        (catalog_item_id,supplier,quote_date,source,snapshot_json,created_by,created_at)
        VALUES (?,'','',?,?,?,?)""",
        ((r['id'], source, json.dumps({**dict(r), 'components': parts[r['id']]}, separators=(',', ':')),
          user_id, now) for r in rows if changed is None or r['id'] in changed))


def save_component(conn, payload, component_id=None, *, user_id=None):
    if not isinstance(payload, dict):
        raise ValueError('Enter component details.')
    entries = registry(conn)
    before = entries.get(component_id)
    if component_id is not None:
        if not before:
            raise LookupError('Dedicated component not found.')
        if type(payload.get('version')) is not int or payload['version'] != before['version']:
            raise ValueError('This component changed. Refresh the library and review the latest price.')
    fields = {}
    for key, limit in (('short_name', 100), ('description', 500), ('size', 100), ('uom', 20)):
        value = payload.get(key, (before or {}).get(key, ''))
        if not isinstance(value, str) or len(clean_text(value)) > limit or (key != 'size' and not clean_text(value)):
            raise ValueError(f'Check {key.replace("_"," ")} (maximum {limit} characters).')
        fields[key] = clean_text(value)
    fields['uom'] = fields['uom'].upper()
    raw = payload.get('unit_material')
    try:
        price = float(raw)
    except (TypeError, ValueError, OverflowError):
        raise ValueError('Enter a base unit price.') from None
    if isinstance(raw, bool) or not math.isfinite(price) or not 0 <= price <= 1e9:
        raise ValueError('Enter a base unit price between 0 and 1,000,000,000.')
    changed_identity = not before or any(before[k] != v for k, v in fields.items())
    if before and changed_identity and (before['is_seed'] or conn.execute(
            'SELECT 1 FROM catalog_components WHERE dedicated_component_id=? LIMIT 1', (component_id,)).fetchone()):
        raise ValueError('Only the price and labour can change for a starter or linked component.')
    for key, other in entries.items():
        if key == component_id:
            continue
        if fields['short_name'].casefold() == other['short_name'].casefold():
            raise ValueError('This short name is already in use.')
        if match_component(fields, [other]) is not None:
            raise ValueError('That material, size and unit already exist in Dedicated Components.')
    supplied = any(key in payload for key in ('labor_pricing', 'unit_hours', 'unit_labor_price'))
    apply_labor = payload.get('apply_labor', False)
    if type(apply_labor) is not bool:
        raise ValueError('Choose whether to update labour on matching rows.')
    previous = _labor_tuple(before) if before else ('hours', 0.0, 0.0)
    source = before['labor_source'] if before else 'unset'
    rates = previous
    if supplied:
        rates = _labor_tuple({'labor_pricing': previous[0], **payload})
        # A price-only client may echo the full library record, including its
        # unset placeholder. A deliberately entered 0 is a valid allowance.
        if rates != previous or (source == 'unset' and (apply_labor or payload.get('labor_source') != 'unset')):
            source = 'manual'
    if apply_labor and source == 'unset':
        raise ValueError('Enter labour per unit before applying it to the catalog.')
    price_changed = not before or before['unit_material'] != price
    values = {**fields, 'price': price, 'now': utc_now(), 'id': component_id,
              'price_source': 'manual' if price_changed else before['price_source'],
              'labor_pricing': rates[0], 'unit_hours': rates[1], 'unit_labor_price': rates[2],
              'labor_source': source}
    if before:
        conn.execute("""UPDATE dedicated_components SET short_name=:short_name,description=:description,
            size=:size,uom=:uom,unit_material=:price,price_source=:price_source,updated_at=:now,
            labor_pricing=:labor_pricing,unit_hours=:unit_hours,unit_labor_price=:unit_labor_price,
            labor_source=:labor_source,version=version+1 WHERE id=:id""", values)
    else:
        component_id = conn.execute("""INSERT INTO dedicated_components
            (short_name,description,size,uom,unit_material,price_source,updated_at,
             labor_pricing,unit_hours,unit_labor_price,labor_source)
            VALUES (:short_name,:description,:size,:uom,:price,'manual',:now,
                    :labor_pricing,:unit_hours,:unit_labor_price,:labor_source)""", values).lastrowid
    if changed_identity:
        _backfill(conn, component_id)
        if source == 'unset':
            _infer_linked_labor(conn, component_id)
    components = list_components(conn)
    current = next(c for c in components if c['id'] == component_id)
    _propagate(conn, current)
    changed = _apply_labor(conn, current) if apply_labor else set()
    if price_changed or changed_identity:
        changed = None  # All linked items receive a new price or link.
    affected = current['catalog_count'] if changed is None else len(changed)
    if affected:
        refresh_catalog_index(conn)
        _record_catalog_prices(conn, current, user_id, changed)
    return {'component': current, 'components': components, 'affected_catalogs': affected}
