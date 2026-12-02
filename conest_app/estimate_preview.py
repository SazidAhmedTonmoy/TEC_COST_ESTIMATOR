"""Save Excel formula results alongside the formulas for read-only viewers."""
from collections import defaultdict
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryFile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from .estimate_options import LIGHTING_CATEGORIES, primary_component
from .estimate_sections import excluded_categories, section_key
from .projects import component_amounts

MAIN = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def row_values(cache, row, **values):
    cache.update({f'{column}{row}': value for column, value in values.items()})


def detail_values(project, parents, total):
    """Price the same inputs as the editable detail sheet, including old revisions."""
    result = {'A1': project.get('name') or 'Estimate'}
    included, optional = defaultdict(float), defaultdict(float)
    excluded = excluded_categories(project.get('excluded_categories'))
    for line, parent in parents:
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        keep = int(line.get('included_in_total', category not in excluded))
        count = float(line.get('quantity') or 0)
        if project.get('breakdown_enabled') and line.get('area_allocations'):
            from .estimate_areas import allocations
            locations = allocations(line['area_allocations'])
            if locations:
                count = sum(location['quantity'] for location in locations)
        material_rate = 0 if line.get('exclude_material_markup') else float(project.get('material_markup') or 0)
        hour_factor = 1 if line.get('exclude_hours_markup') else 1 + float(project.get('labor_hours_markup') or 0)
        final_factor = 1 if line.get('exclude_final_markup') else 1 + float(project.get('overhead_markup') or 0)
        dc_factor = 1 + float(project.get('dc_factor') or 0)
        components = line.get('components') or [{'quantity_per_unit': 1}]
        supply_part = primary_component(components)
        sums = defaultdict(float)
        supply = 0.0
        for row, part in enumerate(components, parent + 1):
            per_unit = max(0., float(part.get('quantity_per_unit') or 0))
            labour_qty = per_unit if part.get('fixed_quantity') else count * per_unit
            qty = float(part['scaled_quantity']) if part.get('supply_quantity_is_overridden') else labour_qty
            _, material, hours, labour = component_amounts(part, qty, labour_qty, material_rate,
                                                         hour_factor, float(project.get('labor_rate') or 0))
            direct = material + labour
            before_dc = direct * final_factor
            amounts = dict(G=material, I=hours, J=labour, K=direct, V=before_dc, L=before_dc*dc_factor)
            row_values(result, row, E=qty, **amounts)
            for column, value in amounts.items():
                sums[column] += value
            if part is supply_part or part.get('is_supply_copy'):
                supply += material

        if category not in LIGHTING_CATEGORIES:
            supply = sums['G'] if line.get('work_type_snapshot') == 'supply_only' else 0.
        install = sums['G'] - supply
        amounts = dict(sums, AB=supply, AC=install)
        row_values(result, parent, D=count, E=count, F=sums['G']/count if count else 0,
                   H=sums['I']/count if count else 0, M=sums['L']/count if count else 0,
                   P=keep, AL=1-keep, AD=supply*keep, AE=install*keep, W=sums['V']*keep, **amounts)
        for column, inc, opt in zip('GIJKL', ('Q','R','S','T','U'), ('AG','AH','AI','AJ','AK')):
            row_values(result, parent, **{inc:sums[column]*keep, opt:sums[column]*(1-keep)})
        bucket = included if keep else optional
        for column, value in amounts.items():
            bucket[column] += value
        optional['AL'] += 1-keep

    for column in ('G','I','J','K','L','V','AB','AC'):
        result[f'{column}{total}'] = included[column]
    for column in 'GIJKL':
        result[f'{column}{total+1}'] = optional[column]
    result[f'AL{total}'] = optional['AL']
    result[f'A{total+1}'] = 'OPTIONAL COST TOTAL (excluded)' if optional['AL'] else ''
    return result


def save_workbook(book, output, results):
    """openpyxl preserves formulas but emits an empty value element for each one."""
    paths = {f'xl/worksheets/sheet{n}.xml': results[sheet.title]
             for n, sheet in enumerate(book.worksheets, 1)}
    with TemporaryFile(dir=output.parent) as draft:
        book.save(draft)
        with NamedTemporaryFile(dir=output.parent, delete=False) as temp:
            target = Path(temp.name)
        try:
            with ZipFile(draft) as original, ZipFile(target, 'w') as finished:
                for entry in original.infolist():
                    content = original.read(entry)
                    if entry.filename in paths:
                        sheet = ET.fromstring(content)
                        cache = paths[entry.filename]
                        for cell in sheet.iter(MAIN+'c'):
                            if cell.find(MAIN+'f') is None:
                                continue
                            value = cache[cell.attrib['r']]
                            if isinstance(value, bool):
                                cell.set('t', 'b')
                                value = int(value)
                            else:
                                cell.set('t', 'str' if isinstance(value, str) else 'n')
                            cell.find(MAIN+'v').text = str(value)
                        content = ET.tostring(sheet, encoding='utf-8')
                    finished.writestr(entry, content)
            target.replace(output)
        finally:
            target.unlink(missing_ok=True)
