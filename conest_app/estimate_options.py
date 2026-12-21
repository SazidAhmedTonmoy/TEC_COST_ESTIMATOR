"""Presentation titles and estimate-only luminaire supply allowances."""
import re
from .utils import clean_text

LIGHTING_CATEGORIES=('Lighting','General Lighting','External Lighting','Emergency & Exit Lighting')

RUN_SUFFIX = re.compile(r'\s*[-–—]?\s*\d+(?:\.\d+)?\s*m\s*×\s*(\d+)\s*pcs?\s*$', re.I)

def measured_fitting_title(base, length, pieces):
    # At least two decimal places, without discarding finer takeoff dimensions.
    whole, fraction = f'{length:.6f}'.split('.')
    length_text = whole + '.' + fraction.rstrip('0').ljust(2, '0')
    suffix = f'- {length_text} m × {pieces} pcs'
    return base[:500-len(suffix)].rstrip(' -–—') + suffix

def display_title(value):
    text=clean_text(value)
    def strip(match):
        content=match.group(1).strip()
        if re.fullmatch(r'(?:(?:l|length|qty|quantity)\s*[:=.-]?\s*)?\d+(?:\.\d+)?\s*(?:m|metres?|meters?|ea|pcs|units?|nos?\.?)?',content,re.I):return ''
        return match.group(0)
    return clean_text(re.sub(r'\(([^()]*)\)',strip,text))

def primary_component(components):
    if not components:
        return None
    return next((component for component in components if component.get('is_parent')), components[0])


def supply_component(category, components):
    return primary_component(components) if category in LIGHTING_CATEGORIES else None

def annotate_catalog(item,components):
    item['display_name']=display_title(item['name'])
    if item.get('assembly_size'):item['specification']=item['assembly_size']
    supply=supply_component(item.get('category'),components)
    if supply:
        item['pricing_work_type']='installation_only' if not (supply.get('unit_material') or supply.get('unit_hours') or supply.get('unit_labor_price')) else 'supply_install'
        item['supply_unit_cost']=supply.get('unit_material',0)
        item['pricing_label']='Installation only' if item['pricing_work_type']=='installation_only' else 'Supply & installation'
    return item

def initialize_options(conn):
    from .estimate_areas import initialize_breakdown_areas
    initialize_breakdown_areas(conn)
    from .lighting_alternatives import initialize as initialize_alternatives
    initialize_alternatives(conn)
    if 'area_allocations' not in {r['name'] for r in conn.execute('PRAGMA table_info(project_lines)')}:
        conn.execute("ALTER TABLE project_lines ADD COLUMN area_allocations TEXT NOT NULL DEFAULT '[]'")
    for table,column in [('catalog_items','assembly_size'),('project_lines','size_snapshot')]:
        if column not in {r['name'] for r in conn.execute(f'PRAGMA table_info({table})')}:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")

    for table in ('catalog_components','project_line_components'):
        if 'is_supply_copy' not in {r['name'] for r in conn.execute(f'PRAGMA table_info({table})')}:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN is_supply_copy INTEGER NOT NULL DEFAULT 0')

    for table in ('catalog_components','project_line_components'):
        if 'fixed_quantity' not in {r['name'] for r in conn.execute(f'PRAGMA table_info({table})')}:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN fixed_quantity INTEGER NOT NULL DEFAULT 0')
    if 'source_quantity' not in {r['name'] for r in conn.execute('PRAGMA table_info(project_line_components)')}:
        conn.execute('ALTER TABLE project_line_components ADD COLUMN source_quantity REAL')
        # Match old snapshots conservatively; edited/unmatched rows retain their own allowance.
        conn.execute("""UPDATE project_line_components SET source_quantity=COALESCE((
            SELECT cc.source_quantity FROM catalog_components cc JOIN project_lines pl ON pl.catalog_item_id=cc.catalog_item_id
            WHERE pl.id=project_line_components.project_line_id AND cc.line_order=project_line_components.line_order
              AND cc.description=project_line_components.description AND cc.size=project_line_components.size
            LIMIT 1),quantity_per_unit)""")

    cols={r['name'] for r in conn.execute('PRAGMA table_info(project_lines)')}
    for name in ('supply_quantity_override','supply_unit_cost_override'):
        if name not in cols:conn.execute(f'ALTER TABLE project_lines ADD COLUMN {name} REAL')
    if not conn.execute("SELECT 1 FROM app_migrations WHERE name='v1.14-persistent-sessions'").fetchone():
        # Extend only sessions that are still valid when upgrading.
        import time
        conn.execute('UPDATE sessions SET expires_at=0 WHERE expires_at>?',(int(time.time()),))
        conn.execute('INSERT INTO app_migrations VALUES (?,?)',('v1.14-persistent-sessions',__import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat()))
