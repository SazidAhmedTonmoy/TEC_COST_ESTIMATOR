from __future__ import annotations

import re
import math
import sqlite3
import json
from datetime import date
from typing import Any

from .catalog import create_manual_catalog_item, update_manual_catalog_item, _validated_components, get_catalog_item, record_selection, _nonnegative
from .utils import as_float, clean_text, utc_now
from .builders import project_with_builders, stored_builders
from .taxonomy import scope_sort_key
from .workspace import check_revision
from .estimate_options import display_title, supply_component, LIGHTING_CATEGORIES, RUN_SUFFIX, measured_fitting_title
from .estimate_sections import excluded_categories, prune_exclusions, section_key


from .lighting_alternatives import comparison, encode_prices, price_line
from .utils import multiline_text


def _project_row(conn: sqlite3.Connection, project_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if not row:
        raise LookupError("Project not found")
    return row


def list_projects(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """SELECT p.*, COUNT(pl.id) AS line_count
           FROM projects p LEFT JOIN project_lines pl ON pl.project_id = p.id
           GROUP BY p.id ORDER BY p.updated_at DESC, p.id DESC"""
    ).fetchall()
    result = []
    for row in rows:
        project = project_with_builders(row)
        totals = project_totals(conn, int(row["id"]))
        project["totals"] = totals
        result.append(project)
    return result


def delete_project(conn: sqlite3.Connection, project_id: int) -> dict[str, Any]:
    project = dict(_project_row(conn, project_id))
    # Foreign keys cascade through estimate lines/components, never the catalog.
    conn.execute("DELETE FROM projects WHERE id=?", (project_id,))
    return {"deleted_project_id": project_id, "deleted_project_name": project["name"], "projects": list_projects(conn)}


def crew_plan(payload):
    try: crew=float(payload.get('crew_size',2));hours=float(payload.get('hours_per_day',8))
    except (TypeError,ValueError):raise ValueError('Enter a valid crew size and hours per day')
    if not math.isfinite(crew) or not crew.is_integer() or not 1<=crew<=5000:raise ValueError('Crew size must be a whole number from 1 to 5000')
    if not math.isfinite(hours) or not 0<hours<=24:raise ValueError('Hours per person per day must be greater than zero and at most 24')
    return int(crew),hours


def labor_hours_markup(value):
    try: result=float(value)
    except (TypeError,ValueError):raise ValueError('Labour hour mark-up must be a non-negative percentage')
    if not math.isfinite(result) or result<0 or result>100:raise ValueError('Labour hour mark-up must be between 0% and 10,000%')
    return result


def dc_factor(value):
    if isinstance(value, bool):
        raise ValueError('D&C Factor must be a non-negative percentage')
    try:
        factor = float(value)
    except (ValueError, TypeError, OverflowError):
        raise ValueError('D&C Factor must be a non-negative percentage') from None
    if not math.isfinite(factor) or not 0 <= factor <= 100:
        raise ValueError('D&C Factor must be between 0% and 10,000%')
    return factor


def create_project(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    deadline=payload.get('submission_deadline')
    if deadline:
        try: parsed=date.fromisoformat(deadline)
        except (TypeError,ValueError): raise ValueError('Submission deadline must be a valid date') from None
        if parsed.isoformat()!=deadline or parsed<date.today():
            raise ValueError('New project deadline must be today or a future date')
    name = clean_text(payload.get("name") or "New Estimate")
    now = utc_now()
    defaults=dict(conn.execute('SELECT key,value FROM settings'))
    hours_markup=labor_hours_markup(payload.get('labor_hours_markup',defaults.get('default_labor_hours_markup',0)))
    crew,hours=crew_plan({'crew_size':defaults.get('default_crew_size',2),'hours_per_day':defaults.get('default_hours_per_day',8),**payload})
    cursor = conn.execute(
        """INSERT INTO projects
           (name, client, currency, material_markup, labor_rate, overhead_markup, dc_factor, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            name,
            stored_builders(payload),
            clean_text(payload.get("currency") or "AUD")[:8],
            max(0.0, as_float(payload.get("material_markup"), 0.15)),
            max(0.0, as_float(payload.get("labor_rate"), 120.0)),
            max(0.0, as_float(payload.get("overhead_markup"), 0.10)),
            dc_factor(payload.get('dc_factor', defaults.get('default_dc_factor', 0))),
            multiline_text(payload.get("notes")),
            now,
            now,
        ),
    )
    conn.execute('UPDATE projects SET crew_size=?,hours_per_day=?,labor_hours_markup=? WHERE id=?',(crew,hours,hours_markup,int(cursor.lastrowid)))
    return calculate_project(conn, int(cursor.lastrowid))


def update_project(conn: sqlite3.Connection, project_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    current = dict(_project_row(conn, project_id))
    check_revision(current, payload)
    builders = stored_builders(payload, current)
    current.update(payload)
    crew,hours=crew_plan(current)
    hours_markup=labor_hours_markup(current.get("labor_hours_markup",0))
    name = clean_text(current.get("name"))
    if not name:
        raise ValueError("Project name is required")
    conn.execute(
        """UPDATE projects SET name=?, client=?, currency=?, material_markup=?, labor_rate=?,
           overhead_markup=?, dc_factor=?, notes=?, updated_at=? WHERE id=?""",
        (
            name,
            builders,
            clean_text(current.get("currency") or "AUD")[:8],
            max(0.0, as_float(current.get("material_markup"), 0.15)),
            max(0.0, as_float(current.get("labor_rate"), 120.0)),
            max(0.0, as_float(current.get("overhead_markup"), 0.10)),
            dc_factor(current["dc_factor"]),
            multiline_text(current.get("notes")),
            utc_now(),
            project_id,
        ),
    )
    conn.execute('UPDATE projects SET crew_size=?,hours_per_day=?,labor_hours_markup=? WHERE id=?',(crew,hours,hours_markup,project_id))
    return calculate_project(conn, project_id)


def add_catalog_line(
    conn: sqlite3.Connection,
    project_id: int,
    catalog_item_id: int,
    quantity: float,
    query: str = "",
) -> dict[str, Any]:
    insert_catalog_line(conn, project_id, catalog_item_id, quantity, query)
    return calculate_project(conn, project_id)


def insert_catalog_line(conn, project_id, catalog_item_id, quantity, query="", *, item_cache=None):
    """Copy a catalog assembly into the estimate. Batch callers calculate totals once."""
    _project_row(conn, project_id)
    if item_cache is None:
        item = get_catalog_item(conn, catalog_item_id)
    else:
        if catalog_item_id not in item_cache:
            item_cache[catalog_item_id] = get_catalog_item(conn, catalog_item_id)
        item = item_cache[catalog_item_id]
    if not item or not item["is_active"]:
        raise LookupError("Catalog item not found")
    quantity = _nonnegative(quantity, "Estimate quantity")
    sort_order = conn.execute(
        "SELECT COALESCE(MAX(sort_order), 0) + 10 FROM project_lines WHERE project_id = ?",
        (project_id,),
    ).fetchone()[0]
    now = utc_now()
    cursor = conn.execute(
        """INSERT INTO project_lines
           (project_id, catalog_item_id, code_snapshot, name_snapshot, description_snapshot, scope_snapshot, category_snapshot, quantity,
            uom, sort_order, is_manual, notes, created_at, updated_at, work_type_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)""",
        (
            project_id,
            catalog_item_id,
            item["code"],
            item["name"],
            item["description"],
            item["scope"] or item["phase"],
            item.get("category") or "Other",
            quantity,
            item["base_uom"] or "EA",
            sort_order,
            item["is_manual"],
            now,
            now,
            item.get("work_type") or "assembly",
        ),
    )
    line_id = int(cursor.lastrowid)
    _copy_line_components(conn, line_id, item)
    conn.execute('UPDATE project_lines SET size_snapshot=? WHERE id=?',(item.get('assembly_size',''),line_id))
    record_selection(conn, query or item["name"], catalog_item_id)
    conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
    return line_id


def _copy_line_components(conn: sqlite3.Connection, line_id: int, item: dict[str, Any]) -> None:
    conn.execute("DELETE FROM project_line_components WHERE project_line_id=?", (line_id,))
    for component in item["components"]:
        conn.execute(
            """INSERT INTO project_line_components
               (project_line_id, line_order, item_no, description, quantity_per_unit, uom, q_m, size,
                unit_material, material_factor, unit_hours, labor_factor, is_parent, notes, labor_pricing, unit_labor_price, is_supply_copy, fixed_quantity, source_quantity)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                line_id,
                component["line_order"],
                component["item_no"],
                component["description"],
                component["quantity_per_unit"],
                component["uom"],
                component["q_m"],
                component["size"],
                component["unit_material"],
                component["material_factor"],
                component["unit_hours"],
                component["labor_factor"],
                component["is_parent"],
                component["notes"],
                component.get("labor_pricing", "hours"),
                component.get("unit_labor_price", 0),
                component.get("is_supply_copy",0),
                component.get("fixed_quantity",0),
                component.get("source_quantity",component["quantity_per_unit"]),
            ),
        )


def save_manual_estimate_item(conn, project_id, payload, line_id=None):
    """Save the estimate independently; catalogue writes are an explicit choice."""
    from copy import deepcopy
    _project_row(conn,project_id)
    line=conn.execute('SELECT * FROM project_lines WHERE id=? AND project_id=?',(line_id,project_id)).fetchone() if line_id is not None else None
    if line_id is not None and line is None:raise LookupError('Estimate line not found')
    if line is not None:check_revision(line,payload)
    from .release_v31_item_markups import markup_options
    exclusions=markup_options(payload,line)
    quantity=_nonnegative(payload.get('quantity',line['quantity'] if line else 1),'Estimate quantity')
    source=payload.get('item')
    if not isinstance(source,dict):raise ValueError('Catalog item details are required')
    raw=deepcopy(source)
    name=clean_text(raw.get('name'));category=clean_text(raw.get('category_override')) or 'Other'
    if not name or len(name)>500:raise ValueError('Enter an item name of 1–500 characters')
    if len(category)>120:raise ValueError('Category must be 120 characters or fewer')
    from .taxonomy import WORK_TYPES
    if raw.get('work_type','assembly') not in WORK_TYPES:raise ValueError('Choose a work type')
    if len(clean_text(raw.get('assembly_size')))>250:raise ValueError('Size must be 250 characters or fewer')
    components=_validated_components(raw)
    from .dedicated_components import resolve_rows
    # Editing a saved estimate must never infer new links or seed shared prices.
    save_catalog = payload.get('save_mode', 'new') != 'estimate'
    resolve_rows(conn, components, raw.get('work_type','assembly'), automatic=save_catalog, seed=save_catalog)
    fitting=supply_component(category,components)
    supply_price=None
    catalog_components=deepcopy(components)
    if fitting:
        supply_price=fitting['unit_material']*fitting['material_factor']
        reusable_fitting=supply_component(category,catalog_components)
        if not reusable_fitting.get('dedicated_component_id'):
            reusable_fitting['unit_material']=0
            reusable_fitting['material_factor']=1
        for reusable in catalog_components:
            if reusable.get('is_supply_copy'):
                reusable['unit_material']=0
                reusable['material_factor']=1
    raw['components']=catalog_components
    mode=payload.get('save_mode','new')
    if mode not in ('estimate','update','new'):raise ValueError('Choose where to save this item')
    if mode=='estimate' and line is None and not raw.get('source_item_id'):raise ValueError('New items must first be saved to the catalog')
    if mode=='update':
        target=line['catalog_item_id'] if line else raw.get('source_item_id')
        if not target:raise ValueError('Choose a catalog item to update')
        item=update_manual_catalog_item(conn,target,raw)
    elif mode=='new':item=create_manual_catalog_item(conn,raw)
    else:
        item={'id':line['catalog_item_id'] if line else raw['source_item_id'],'code':line['code_snapshot'] if line else raw.get('code',''),'name':name,'description':raw.get('description',name),
              'scope':raw.get('scope',''),'phase':raw.get('phase',''),'category':category,'work_type':raw.get('work_type','assembly'),
              'base_uom':raw.get('base_uom','EA'),'assembly_size':clean_text(raw.get('assembly_size')),'components':components}
    if line is None:
        before={r[0] for r in conn.execute('SELECT id FROM project_lines WHERE project_id=?',(project_id,))}
        add_catalog_line(conn,project_id,item['id'],quantity)
        line_id=next(r[0] for r in conn.execute('SELECT id FROM project_lines WHERE project_id=?',(project_id,)) if r[0] not in before)
        _copy_line_components(conn,line_id,{'components':components})
        conn.execute('UPDATE project_lines SET name_snapshot=?,description_snapshot=?,category_snapshot=?,work_type_snapshot=?,uom=? WHERE id=?',(name,raw.get('description',name),category,raw.get('work_type','assembly'),raw.get('base_uom','EA'),line_id))
    else:
        conn.execute("""UPDATE project_lines SET catalog_item_id=?,name_snapshot=?,description_snapshot=?,category_snapshot=?,
            work_type_snapshot=?,quantity=?,uom=?,size_snapshot=?,updated_at=?,revision=revision+1 WHERE id=? AND project_id=?""",
            (item['id'],name,raw.get('description',name),category,raw.get('work_type','assembly'),quantity,raw.get('base_uom','EA'),
             clean_text(raw.get('assembly_size')),utc_now(),line_id,project_id))
        _copy_line_components(conn,line_id,{'components':components})
    conn.execute('UPDATE project_lines SET '+','.join(f'{k}=?' for k in exclusions)+' WHERE id=?', (*exclusions.values(),line_id))
    if line is not None and category not in LIGHTING_CATEGORIES:
        conn.execute("UPDATE project_lines SET alternative_supply_costs='{}' WHERE id=?", (line_id,))
    conn.execute('UPDATE project_lines SET supply_unit_cost_override=?,size_snapshot=? WHERE id=?',
                 (supply_price,clean_text(raw.get('assembly_size')),line_id))
    conn.execute('UPDATE projects SET updated_at=? WHERE id=?',(utc_now(),project_id))
    prune_exclusions(conn, project_id)
    return {'item':item,'catalog_saved':mode!='estimate',**calculate_project(conn,project_id)}


def reference_length_title(name, reference):
    if not re.search(r'\b(?:led[ -]+strip|strip[ -]+light(?:ing)?|(?:linear|led)[ -]+extrusion|(?:lighting[ -]+track|track[ -]+light(?:ing)?))\b', name, re.I):
        return
    match = re.search(r'(?<![\d.])(\d+(?:\.\d+)?)\s*m\s*$', reference, re.I)
    if not match or not 0 < float(match[1]) <= 1e9:
        return
    # Changing the fitting tag on a generated line must not add a second length.
    suffix = RUN_SUFFIX.search(name)
    if suffix:
        value = float(match[1])
        return measured_fitting_title(name[:suffix.start()], value, suffix[1]), value
    length = match[1] + 'm'
    # Replace the fitting length while retaining cable allowances such as TPS-3m.
    pattern = r'(?<![\w.])\d+(?:\.\d+)?\s*m\b(?=\s+length\b)'
    title, replaced = re.subn(pattern, length, name, count=1, flags=re.I)
    if not replaced:
        title, replaced = re.subn(r'(?<= – )\d+(?:\.\d+)?m$', length, name, flags=re.I)
    if not replaced:
        title = f'{name} – {length}'
    return title, float(match[1])


def apply_reference_length(conn, line_id, name, reference):
    """Size the estimate copy of a linear lighting assembly from its fitting tag."""
    measurement = reference_length_title(name, reference)
    if measurement is None:
        return
    title, length = measurement
    conn.execute('UPDATE project_lines SET name_snapshot=? WHERE id=?', (title, line_id))
    conn.execute("""UPDATE project_line_components SET quantity_per_unit=?,source_quantity=?,fixed_quantity=0
                    WHERE project_line_id=? AND is_parent=0
                    AND lower(trim(size)) IN ('per metre','per meter')
                    AND lower(trim(uom)) IN ('m','metre','meter','metres','meters')""",
                 (length, length, line_id))


def update_project_line(conn: sqlite3.Connection, project_id: int, line_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    line = conn.execute(
        "SELECT * FROM project_lines WHERE id = ? AND project_id = ?", (line_id, project_id)
    ).fetchone()
    if not line:
        raise LookupError("Estimate line not found")
    check_revision(line, payload)
    if 'notes' in payload and (not isinstance(payload['notes'],str) or len(payload['notes'])>2000):raise ValueError('Remarks must be text of up to 2,000 characters')
    quantity = _nonnegative(payload.get("quantity", line["quantity"]), "Estimate quantity")
    category = clean_text(payload.get("category_snapshot", line["category_snapshot"])) or "Other"
    if len(category) > 120:
        raise ValueError("Category must be 120 characters or fewer")
    name=clean_text(payload.get('name_snapshot',line['name_snapshot']))
    if not name or len(name)>500:raise ValueError('Estimate name must be 1–500 characters')
    from .release_v31_item_markups import markup_options
    extra={'name_snapshot':name,**markup_options(payload,line)}
    if 'alternative_supply_costs' in payload:
        if category not in LIGHTING_CATEGORIES:
            raise ValueError('Alternative supply prices apply only to lighting categories.')
        extra['alternative_supply_costs'] = encode_prices(payload['alternative_supply_costs'])
    elif category not in LIGHTING_CATEGORIES and line['alternative_supply_costs'] != '{}':
        extra['alternative_supply_costs'] = '{}'
    from .estimate_areas import allocations
    assigned=allocations(payload.get('area_allocations',line['area_allocations']))
    if assigned and 'area_allocations' in payload and 'quantity' not in payload:
        quantity=sum(row['quantity'] for row in assigned)
    if 'area_allocations' in payload:extra['area_allocations']=json.dumps(assigned)
    if 'reference_name' in payload:
        if not isinstance(payload['reference_name'], str):
            raise ValueError('Reference name must be text')
        reference=clean_text(payload['reference_name'])
        if len(reference)>120:raise ValueError('Reference name must be 120 characters or fewer')
        if reference and category not in LIGHTING_CATEGORIES:
            raise ValueError('Lighting references apply only to lighting categories')
        extra['reference_name']=reference
    if 'size_snapshot' in payload:
        size=clean_text(payload['size_snapshot'])
        if len(size)>250:raise ValueError('Size must be 250 characters or fewer')
        extra['size_snapshot']=size
    # Moving a priced fitting to another scope must not drop its project price.
    if section_key(line['category_snapshot']) in LIGHTING_CATEGORIES and category not in LIGHTING_CATEGORIES and line['supply_unit_cost_override'] is not None:
        components=[dict(c) for c in conn.execute('SELECT * FROM project_line_components WHERE project_line_id=? ORDER BY line_order,id',(line_id,))]
        fitting=supply_component(section_key(line['category_snapshot']),components)
        if fitting:
            conn.execute('UPDATE project_line_components SET unit_material=?,material_factor=1 WHERE id=?',(line['supply_unit_cost_override'],fitting['id']))
        extra.update(supply_unit_cost_override=None,supply_quantity_override=None)
    if 'work_type_snapshot' in payload:
        from .taxonomy import WORK_TYPES
        if payload['work_type_snapshot'] not in WORK_TYPES:raise ValueError('Unknown work type')
        extra['work_type_snapshot']=payload['work_type_snapshot']
    if category in LIGHTING_CATEGORIES and ('quantity' in payload or 'supply_quantity_override' in payload):
        if payload.get('supply_quantity_override') is not None:
            quantity=_nonnegative(payload['supply_quantity_override'],'Quantity')

        payload=dict(payload, supply_quantity_override=None)

    for field in ('supply_quantity_override','supply_unit_cost_override'):
        if field in payload:
            if category not in LIGHTING_CATEGORIES:raise ValueError('Supply overrides apply to lighting categories')
            extra[field]=None if payload[field] is None else _nonnegative(payload[field],field.replace('_',' '))
    conn.execute('UPDATE project_lines SET '+','.join(f'{k}=?' for k in extra)+' WHERE id=? AND project_id=?',tuple(extra.values())+(line_id,project_id))
    conn.execute(
        """UPDATE project_lines SET quantity=?, notes=?, sort_order=?, updated_at=?, category_snapshot=?, revision=revision+1
           WHERE id=? AND project_id=?""",
        (
            quantity,
            multiline_text(payload.get("notes", line["notes"])),
            int(as_float(payload.get("sort_order", line["sort_order"]), line["sort_order"])),
            utc_now(),
            category,
            line_id,
            project_id,
        ),
    )
    conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (utc_now(), project_id))
    if extra.get('reference_name') and extra['reference_name'] != line['reference_name']:
        apply_reference_length(conn,line_id,name,extra['reference_name'])
    prune_exclusions(conn, project_id)
    return calculate_project(conn, project_id)


def delete_project_line(conn: sqlite3.Connection, project_id: int, line_id: int) -> dict[str, Any]:
    cursor = conn.execute("DELETE FROM project_lines WHERE id = ? AND project_id = ?", (line_id, project_id))
    if not cursor.rowcount:
        raise LookupError("Estimate line not found")
    prune_exclusions(conn, project_id)
    conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (utc_now(), project_id))
    return calculate_project(conn, project_id)


def _calculation_inputs(conn, project_id):
    project=project_with_builders(_project_row(conn,project_id))
    lines=conn.execute('SELECT * FROM project_lines WHERE project_id=? ORDER BY sort_order,id',(project_id,)).fetchall()
    components=conn.execute('SELECT c.* FROM project_line_components c JOIN project_lines l ON l.id=c.project_line_id WHERE l.project_id=? ORDER BY c.project_line_id,c.line_order,c.id',(project_id,)).fetchall()
    return project,lines,components


def calculate_project(conn: sqlite3.Connection, project_id: int, include_components: bool = True) -> dict[str, Any]:
    result=_calculate_rows(*_calculation_inputs(conn,project_id),include_components)
    from .estimate_areas import names_for_project,summary
    from .estimate_areas import breakdown_enabled
    result['project']['breakdown_enabled']=breakdown_enabled(conn,project_id)
    result['area_names']=names_for_project(conn,project_id,result['lines'])
    result['area_summary']=summary(result['lines'],result['area_names'])
    return result


# Cache only numerical summaries, never account permissions or project records.
# Hash all calculation inputs from this request's snapshot: edits made in another
# worker, direct component edits and rollback/restore cannot reuse stale totals.
from collections import OrderedDict
from threading import Lock
from hashlib import sha256
_totals_cache=OrderedDict()
_totals_lock=Lock()
_totals_flights=[Lock() for _ in range(32)]

def project_totals(conn,project_id):
    inputs=_calculation_inputs(conn,project_id)
    digest=sha256(repr(inputs[0]).encode())
    for rows in inputs[1:]:
        digest.update(b'\x00ROWS\x00')
        for row in rows:digest.update(repr(tuple(row)).encode());digest.update(b'\n')
    key=digest.digest()
    with _totals_flights[key[0]%len(_totals_flights)]:
        with _totals_lock:
            if key in _totals_cache:
                _totals_cache.move_to_end(key)
                return dict(_totals_cache[key])
        totals=_calculate_rows(*inputs,False)['totals']
        with _totals_lock:
            _totals_cache[key]=dict(totals)
            if len(_totals_cache)>256:_totals_cache.popitem(last=False)
        return dict(totals)


def component_amounts(component, material_qty, labour_qty, material_markup, hours_factor, labor_rate):
    """Calculate one component from its effective quantities, costs and estimate rates."""
    def factor(key):
        value = component.get(key)
        return 1.0 if value is None else max(0.0, float(value))
    raw = material_qty * float(component.get('unit_material') or 0) * factor('material_factor')
    material = raw * (1 + material_markup)
    if component.get('labor_pricing') == 'fixed':
        return raw, material, 0.0, labour_qty * float(component.get('unit_labor_price') or 0) * factor('labor_factor')
    hours = labour_qty * float(component.get('unit_hours') or 0) * factor('labor_factor') * hours_factor
    return raw, material, hours, hours * labor_rate


def _calculate_rows(project, line_rows, component_rows, include_components=True):
    excluded = excluded_categories(project.get('excluded_categories'))
    material_markup = float(project["material_markup"])
    labor_rate = float(project["labor_rate"])
    hours_factor = 1 + float(project.get("labor_hours_markup",0))
    design_factor = float(project.get("dc_factor", 0))
    total_final_markup = 0.0
    total_dc = 0.0
    lines: list[dict[str, Any]] = []
    total_material = 0.0
    total_hours = 0.0
    total_labor = 0.0
    direct_total = 0.0
    quoted_total = 0.0
    component_groups = {}
    for row in component_rows:
        component_groups.setdefault(row['project_line_id'], []).append(row)
    for line_row in line_rows:
        line = dict(line_row)
        line['category_key'] = section_key(line.get('category_snapshot'))
        line['included_in_total'] = line['category_key'] not in excluded
        material_markup = 0.0 if line.get('exclude_material_markup') else float(project['material_markup'])
        hours_factor = 1.0 if line.get('exclude_hours_markup') else 1 + float(project.get('labor_hours_markup',0))
        overhead_markup = 0.0 if line.get('exclude_final_markup') else float(project['overhead_markup'])
        line_qty = float(line["quantity"])
        components: list[dict[str, Any]] = []
        line_material = 0.0
        line_hours = 0.0
        line_labor = 0.0
        line_fixed_labor = 0.0
        component_rows = component_groups.get(line['id'], [])
        supply=supply_component(line['category_key'],[dict(c) for c in component_rows])
        supply_id=supply['id'] if supply else None
        supply_material=0.0
        fitting_material=0.0
        for component_row in component_rows:
            component = dict(component_row)
            component['is_supply_allowance']=component['id']==supply_id or bool(supply_id is not None and component.get('is_supply_copy'))
            if component['id']==supply_id and line.get('supply_unit_cost_override') is not None:
                component['unit_material']=line['supply_unit_cost_override']
                component['material_factor']=1.0
            labor_qty = (1 if component.get("fixed_quantity") else line_qty) * float(component["quantity_per_unit"])
            component['supply_quantity_is_overridden']=component['id']==supply_id and line.get('supply_quantity_override') is not None
            scaled_qty = float(line['supply_quantity_override']) if component['supply_quantity_is_overridden'] else labor_qty
            fixed = component["labor_pricing"] == "fixed"
            raw_material, material, hours, labor = component_amounts(component, scaled_qty, labor_qty,
                                                                     material_markup, hours_factor, labor_rate)
            grand = material + labor
            component.update(
                {
                    "scaled_quantity": scaled_qty,
                    "raw_material": raw_material,
                    "total_material": material,
                    "total_hours": hours,
                    "total_labor": labor,
                    "grand_total": grand,
                }
            )
            if component['id']==supply_id:fitting_material=material
            if component['is_supply_allowance']:supply_material+=material
            line_material += material
            line_hours += hours
            line_labor += labor
            if fixed:
                line_fixed_labor += labor
            if include_components:
                components.append(component)
        line['display_name']=display_title(line['name_snapshot'])
        line['has_supply_allowance']=bool(supply)
        if supply:
            cost=line.get('supply_unit_cost_override')
            line['supply_unit_cost']=float(supply['unit_material'] if cost is None else cost)
            qty=line.get('supply_quantity_override')
            line['supply_quantity']=(1 if supply.get('fixed_quantity') else line_qty)*float(supply['quantity_per_unit']) if qty is None else float(qty)
            line['pricing_work_type']='supply_install' if (line['supply_unit_cost'] or supply['unit_hours'] or supply['unit_labor_price'] or any(c['is_supply_copy'] and (c['unit_material'] or c['unit_hours'] or c['unit_labor_price']) for c in component_rows)) else 'installation_only'
        if not supply and line.get('work_type_snapshot') == 'supply_only':
            supply_material = line_material
        line['unit_supply_material']=supply_material/line_qty if line_qty else 0.0
        line['unit_installation_material']=(line_material-supply_material)/line_qty if line_qty else 0.0
        line['supply_material']=supply_material
        line['supply_quoted']=supply_material*(1+overhead_markup)*(1+design_factor)
        line_direct = line_material + line_labor
        final_markup = line_direct * overhead_markup
        before_dc = line_direct + final_markup
        dc_amount = before_dc * design_factor
        line_quoted = before_dc + dc_amount
        line.update(
            {
                "unit_material": line_material / line_qty if line_qty else 0.0,
                "total_material": line_material,
                "unit_hours": line_hours / line_qty if line_qty else 0.0,
                "total_hours": line_hours,
                "unit_labor": line_labor / line_qty if line_qty else 0.0,
                "unit_labor_price": line_fixed_labor / line_qty if line_qty else 0.0,
                "total_labor": line_labor,
                "unit_direct": line_direct / line_qty if line_qty else 0.0,
                "direct_total": line_direct,
                "unit_install_price": line_quoted / line_qty if line_qty else 0.0,
                "quoted_total": line_quoted,
                "components": components,
            }
        )
        price_line(line, fitting_material, material_markup, (1+overhead_markup)*(1+design_factor))
        if line['included_in_total']:
            total_material += line_material
            total_hours += line_hours
            total_labor += line_labor
            total_final_markup += final_markup
            total_dc += dc_amount
            direct_total += line_direct
            quoted_total += line_quoted
        lines.append(line)
    scope_summary: dict[str, dict[str, Any]] = {}
    try: custom_order=json.loads(project.get('scope_order') or '[]')
    except (ValueError,TypeError): custom_order=[]
    if not isinstance(custom_order,list):custom_order=[]
    custom_order=list(dict.fromkeys(section_key(name) for name in custom_order if isinstance(name,str)))
    rank={name:i for i,name in enumerate(custom_order)}
    lines.sort(key=lambda line: (rank.get(line['category_key'],len(rank)), scope_sort_key(line['category_key']), line['sort_order'], line['id']))
    for line in lines:
        category = line['category_key']
        summary = scope_summary.setdefault(category, {
            "category": category, "included": category not in excluded, "assemblies": 0, "material": 0.0, "hours": 0.0, "labor": 0.0, "quoted": 0.0,
        })
        summary["assemblies"] += 1
        for output, field in (("material", "total_material"), ("hours", "total_hours"), ("labor", "total_labor"), ("quoted", "quoted_total")):
            summary[output] += line[field]
    from collections import defaultdict
    by_scope = defaultdict(list)
    by_work = defaultdict(list)
    for line in lines:
        by_scope[line['category_key']].append(line)
    for category,summary in scope_summary.items():
        summary.update(comparison(by_scope[category]))
        if category in LIGHTING_CATEGORIES:
            supply=sum(l['supply_material'] for l in lines if l['category_key']==category)
            quoted=sum(l['supply_quoted'] for l in lines if l['category_key']==category)
            summary['subcategories']=[
                {'category':'Supply cost','included':summary['included'],'assemblies':summary['assemblies'],'material':supply,'hours':0,'labor':0,'quoted':quoted},
                {'category':'Installation cost','included':summary['included'],'assemblies':summary['assemblies'],'material':summary['material']-supply,'hours':summary['hours'],'labor':summary['labor'],'quoted':summary['quoted']-quoted}]
            summary['subcategories'][0]['alternative_totals'] = {
                slot: {'supply': alt['supply'], 'material': alt['supply'], 'quoted': alt['supply_quoted']}
                for slot, alt in summary['alternative_totals'].items()}
    from .taxonomy import WORK_TYPES
    work_summary={}
    for line in lines:
        if not line['included_in_total']:
            continue
        kind=line.get('work_type_snapshot') or 'assembly'
        label=WORK_TYPES.get(kind, 'Installation')
        if kind in ('assembly','installation_only'):label='Installation'
        by_work[label].append(line)
        row=work_summary.setdefault(label,dict(category=label,assemblies=0,material=0.,hours=0.,labor=0.,quoted=0.))
        row['assemblies']+=1
        for out,key in [('material','total_material'),('hours','total_hours'),('labor','total_labor'),('quoted','quoted_total')]:row[out]+=line[key]
    for label, row in work_summary.items():
        row.update(comparison(by_work[label]))
    included_prices = comparison(line for line in lines if line['included_in_total'])
    return {
        "optional_totals": comparison(line for line in lines if not line['included_in_total']),
        "crew_plan":{'crew_size':project.get('crew_size',2),'hours_per_day':project.get('hours_per_day',8),'crew_hours_per_day':project.get('crew_size',2)*project.get('hours_per_day',8),'person_days':total_hours/project.get('hours_per_day',8),'working_days':total_hours/(project.get('crew_size',2)*project.get('hours_per_day',8))},
        "area_summary":__import__(__package__+'.estimate_areas',fromlist=['summary']).summary(lines),
        "work_summary":list(work_summary.values()),
        "project": project,
        "lines": lines,
        "scope_summary": list(scope_summary.values()),
        "totals": {
            **included_prices,
            "material": total_material,
            "hours": total_hours,
            "labor": total_labor,
            "direct": direct_total,
            "overhead": total_final_markup,
            "dc_amount": total_dc,
            "quoted": quoted_total,
            "line_count": len(lines),
            "included_line_count": sum(line['included_in_total'] for line in lines),
        },
    }
