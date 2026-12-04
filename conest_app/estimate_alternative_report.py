"""Editable supply comparisons linked to the quantities and rates in Estimate Detail."""
from collections import defaultdict

from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from .estimate_options import LIGHTING_CATEGORIES, primary_component
from .estimate_report import CATEGORIES, DETAIL, SUMMARY, PERCENT, jump, page, rate_ref, write
from .lighting_alternatives import prices
from .estimate_sections import section_key


TITLE = 'Lighting Alternatives'
METRICS = ('supply', 'material', 'quoted')


def add_alternatives(book, parents, money, preview):
    # The comparison register is a luminaire register, not a second full estimate.
    all_parents = parents
    parents = [(line, parent) for line, parent in all_parents
               if section_key(line.get('category_key') or line.get('category_snapshot')) in LIGHTING_CATEGORIES]
    options = [prices(line.get('alternative_supply_costs', {})) for line, _ in parents]
    slots = sorted({slot for row in options for slot in row}, key=lambda key: (len(key), key))
    if not slots:
        return {}
    sheet = book.create_sheet(TITLE)
    cache = preview[TITLE] = {}
    detail = preview[DETAIL]
    ref = f"'{DETAIL}'!"
    page(sheet, [32, 45, 19, 20, 19, 20, 20, 16, 16, 16])
    for col in 'KLMNO':
        sheet.column_dimensions[col].hidden = True
    write(sheet, 'A1', TITLE, role='title', end='J1')
    sheet.row_dimensions[1].height = 38
    jump(sheet, 'A2', SUMMARY)
    jump(sheet, 'B2', CATEGORIES)
    jump(sheet, 'C2', DETAIL, end='D2')
    write(sheet, 'A3', 'Lighting categories only. Enter an alternative unit price in a blue cell; blank retains the original. Whole-project comparisons are in Estimate Summary.', role='sub', end='J3')
    sheet.row_dimensions[3].height = 32
    jump(book[CATEGORIES], 'D4', TITLE, end='E4')
    summary = book[SUMMARY]
    summary_header = summary.max_row + 2
    jump(summary, f'B{summary_header}', TITLE, end=f'H{summary_header}')
    write(summary, f'I{summary_header}', 'Whole-project comparison · included costs', role='sub', end=f'S{summary_header}')
    summary.row_dimensions[summary_header].height = 25
    for first, last, label in [('B','E','Price option'),('F','I','Supply cost'),('J','M','Total material'),('N','P','Quoted total'),('Q','S','Quote saving %')]:
        write(summary, f'{first}{summary_header+1}', label, role='head', end=f'{last}{summary_header+1}')
    sheet_starts = {}
    editable = DataValidation(type='decimal', operator='greaterThanOrEqual', formula1='0', allow_blank=True)
    editable.showErrorMessage = True
    editable.error = 'Enter a non-negative price or leave this cell blank.'
    sheet.add_data_validation(editable)

    def formula(col, row, expression, result, fmt=money):
        address = f'{col}{row}'
        write(sheet, address, '=' + expression, role='number', fmt=fmt)
        cache[address] = result

    def savings(row, original, alternative):
        for index, key in enumerate(METRICS):
            base, alt, pct = 'KLM'[index], 'EFG'[index], 'HIJ'[index]
            ratio = (original[key] - alternative[key]) / original[key] if original[key] else ''
            formula(pct, row, f'IF({base}{row}=0,"",({base}{row}-{alt}{row})/{base}{row})', ratio, PERCENT)

    def header(row, labels):
        for i, label in enumerate(labels, 1):
            if label:
                write(sheet, f'{get_column_letter(i)}{row}', label, role='head')
        sheet.row_dimensions[row].height = 32

    def aggregate(row, label, basis, old, new, start, end, where):
        write(sheet, f'A{row}', label, role='total_label', literal=True)
        write(sheet, f'B{row}', basis, role='label', literal=True)
        for index, key in enumerate(METRICS):
            for col, value in (('KLM'[index], old[key]), ('EFG'[index], new[key])):
                formula(col, row, f'SUMPRODUCT({where},{col}{start}:{col}{end})', value)
        savings(row, old, new)

    def amounts(values):
        return dict(zip(METRICS, values))

    groups = (('Included lighting', 1), ('Optional lighting', 0))
    header(5, ['Price option', 'Cost treatment', '', '', 'Supply cost', 'Total material', 'Quoted total',
               'Supply saving %', 'Material saving %', 'Quote saving %'])
    # Include optional totals even if initially empty so an Excel cost-treatment edit is reflected.
    original_rows = {flag: 6 + i for i, (_, flag) in enumerate(groups)}
    head_row = 8 + len(slots) * 2
    for slot_index, slot in enumerate(slots):
        header(head_row, ['Category', 'Item / reference', 'Original supply / unit', f'Alternative cost {slot} / unit',
                          'Supply cost', 'Total material', 'Quoted total', 'Supply saving %', 'Material saving %', 'Quote saving %'])
        start = head_row + 1
        sheet_starts[slot] = {parent: start + i for i, (_, parent) in enumerate(parents)}
        end = head_row + len(parents)
        sum_old, sum_new = defaultdict(lambda: dict.fromkeys(METRICS, 0.)), defaultdict(lambda: dict.fromkeys(METRICS, 0.))
        categories = {}
        for i, (line, parent) in enumerate(parents):
            row = start + i
            category = section_key(line.get('category_key') or line.get('category_snapshot'))
            categories.setdefault(category, row)
            formula('A', row, f'{ref}A{parent}', category, None)
            name = book[DETAIL][f'B{parent}'].value
            formula('B', row, f'{ref}B{parent}', name or '', None)
            keep = detail[f'P{parent}']
            formula('N', row, f'{ref}P{parent}', keep, None)
            original = amounts(detail[f'{col}{parent}'] for col in ('AB', 'G', 'L'))
            for key, col, source in zip(METRICS, 'KLM', ('AB', 'G', 'L')):
                formula(col, row, f'{ref}{source}{parent}', original[key])
            components = line.get('components') or []
            part = primary_component(components)
            delta = 0.
            delta_expr = '0'
            if category in LIGHTING_CATEGORIES and part is not None:
                child = parent + 1 + next(j for j, c in enumerate(components) if c is part)
                unit = book[DETAIL][f'F{child}'].value
                formula('C', row, f'{ref}F{child}', unit, money)
                price = options[i].get(slot)
                cell = write(sheet, f'D{row}', price, role='input', fmt=money)
                editable.add(cell)
                material_rate = '0' if line.get('exclude_material_markup') else rate_ref('material_markup')
                eligible = ','.join(f'EXACT(A{row},"{name}")' for name in LIGHTING_CATEGORIES)
                delta_expr = f'IF(AND(ISNUMBER(D{row}),OR({eligible})),D{row}*{ref}E{child}*(1+{material_rate})-{ref}G{child},0)'
                if price is not None:
                    rate = 0. if line.get('exclude_material_markup') else book[SUMMARY]['F32'].value or 0.
                    delta = price * detail[f'E{child}'] * (1 + rate) - detail[f'G{child}']
            formula('O', row, delta_expr, delta)
            final = '0' if line.get('exclude_final_markup') else rate_ref('overhead_markup')
            final_value = 0. if line.get('exclude_final_markup') else book[SUMMARY]['F35'].value or 0.
            quoted_delta = delta * (1 + final_value) * (1 + (book[SUMMARY]['F36'].value or 0.))
            alternative = amounts((original['supply'] + delta, original['material'] + delta, original['quoted'] + quoted_delta))
            formula('E', row, f'K{row}+O{row}', alternative['supply'])
            formula('F', row, f'L{row}+O{row}', alternative['material'])
            formula('G', row, f'M{row}+O{row}*(1+{final})*(1+{rate_ref("dc_factor")})', alternative['quoted'])
            savings(row, original, alternative)
            for group in (keep, category):
                for key in METRICS:
                    sum_old[group][key] += original[key]
                    sum_new[group][key] += alternative[key]
            sheet.row_dimensions[row].height = 34
        for j, (label, flag) in enumerate(groups):
            where = f'--(N{start}:N{end}={flag})'
            aggregate(8 + slot_index * 2 + j, f'Alternative {slot}', label, sum_old[flag], sum_new[flag], start, end, where)
            if slot_index == 0:
                row = original_rows[flag]
                write(sheet, f'A{row}', 'Original', role='label')
                write(sheet, f'B{row}', label, role='label')
                for idx, key in enumerate(METRICS):
                    source = 'KLM'[idx]
                    formula('EFG'[idx], row, f'SUMPRODUCT({where},{source}{start}:{source}{end})', sum_old[flag][key])
        row = end + 2
        header(row, ['Category totals', f'Alternative {slot}', '', '', 'Supply cost', 'Total material', 'Quoted total',
                     'Supply saving %', 'Material saving %', 'Quote saving %'])
        for category, first in categories.items():
            row += 1
            where = f'--EXACT(A{start}:A{end},A{row})'
            aggregate(row, category, f'Alternative {slot}', sum_old[category], sum_new[category], start, end, where)
            formula('A', row, f'A{first}', category, None)
        head_row = row + 2
    # Keep the Estimate Summary comparison on a full-project basis: unchanged
    # non-lighting trades are included in the original totals exactly once.
    total = max(parent + max(1, len(line.get('components') or [])) for line, parent in all_parents) + 1
    full = {key: detail[f'{col}{total}'] for key, col in zip(METRICS, ('AB', 'G', 'L'))}
    for index, label in enumerate(['Original', *(f'Alternative {slot}' for slot in slots)]):
        row = summary_header + 2 + index
        source = 6 + index * 2
        write(summary, f'B{row}', label, role='label', end=f'E{row}')
        for first, last, field in [('F','I','E'),('J','M','F'),('N','P','G'),('Q','S','J')]:
            if field == 'J' and index == 0:
                continue
            address = f'{first}{row}'
            formula_ref = f"'{TITLE}'!{field}{source}"
            if field == 'J':
                original_row = summary_header + 2
                expression = f'=IF(N{original_row}=0,"",(N{original_row}-N{row})/N{original_row})'
                original = full['quoted']
                result = (cache['G6'] - cache[f'G{source}']) / original if original else ''
            else:
                key, col = {'E': ('supply', 'AB'), 'F': ('material', 'G'), 'G': ('quoted', 'L')}[field]
                expression = f'={ref}{col}{total}'
                result = full[key]
                if index:
                    expression += f"+{formula_ref}-'{TITLE}'!{field}6"
                    result += cache[f'{field}{source}'] - cache[f'{field}6']
            write(summary, address, expression, role='amount', end=f'{last}{row}', fmt=PERCENT if field=='J' else money)
            preview[SUMMARY][address] = result
    summary.print_area = f'A1:T{summary.max_row}'
    sheet.freeze_panes = 'C6'
    sheet.print_area = f'A1:J{sheet.max_row}'
    return sheet_starts
