from __future__ import annotations

import sqlite3
import textwrap
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.page import PageMargins

from .estimate_report import (SUMMARY, CATEGORIES, DETAIL, PALETTE, add_estimate_report,
                              link, rate_ref)
from .estimate_preview import detail_values, save_workbook
from .estimate_alternative_report import add_alternatives
from .estimate_options import LIGHTING_CATEGORIES, primary_component
from .estimate_sections import excluded_categories, section_key
from .projects import calculate_project
from .taxonomy import WORK_TYPES
from .utils import safe_filename


DARK_NAVY = PALETTE["ink"]
NAVY = "234552"
TEAL = PALETTE["teal"]
TEAL_DARK = "126B70"
TEAL_LIGHT = "E4F1F0"
YELLOW = "EAF1F5"
CREAM = "EFF5FC"
GRAY_300 = "DEE7EC"
GRAY_600 = "475569"
DARK = "0F172A"
WHITE = "FFFFFF"
INPUT_BLUE = "0B4FB3"
LINK_GREEN = "405D6D"


def _currency_format(currency: str) -> str:
    symbol = "$" if currency.upper() in {"AUD", "USD", "CAD", "NZD"} else f'"{currency} "'
    return f'{symbol}#,##0.00;[Red]({symbol}#,##0.00);{symbol}0.00'


def _set_widths(ws: Any, widths: dict[str, float]) -> None:
    for column, width in widths.items():
        ws.column_dimensions[column].width = width


def _outline_border(color: str = GRAY_300, style: str = "thin") -> Border:
    side = Side(style=style, color=color)
    return Border(left=side, right=side, top=side, bottom=side)


def _row_border(color: str = GRAY_300) -> Border:
    return Border(bottom=Side(style="thin", color=color))


def _component_factor(value: Any, default: float = 1.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = default
    return max(number, 0.0)


def _merge_value(
    ws: Any,
    cell_range: str,
    value: Any,
    *,
    fill: str | None = None,
    color: str = DARK,
    size: float = 10,
    bold: bool = False,
    horizontal: str = "left",
    border: Border | None = None,
    number_format: str | None = None,
) -> Any:
    ws.merge_cells(cell_range)
    cell = ws[cell_range.split(":")[0]]
    cell.value = value
    cell.font = Font(name="Aptos", size=size, bold=bold, color=color)
    cell.alignment = Alignment(horizontal=horizontal, vertical="center", wrap_text=True, indent=1 if horizontal != "center" else 0)
    if fill:
        cell.fill = PatternFill("solid", fgColor=fill)
    if border:
        for row in ws[cell_range]:
            for bordered in row:
                bordered.border = border
                if fill:
                    bordered.fill = PatternFill("solid", fgColor=fill)
    if number_format:
        cell.number_format = number_format
    return cell


def _section_title(ws: Any, row: int, title: str, fill: str = TEAL) -> None:
    cell = _merge_value(
        ws,
        f"A{row}:N{row}",
        title,
        fill=fill,
        color=WHITE,
        size=10.5,
        bold=True,
        border=_outline_border(fill),
    )
    cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[row].height = 25


def export_project(conn: sqlite3.Connection, project_id: int, output_path: str | Path) -> Path:
    return export_estimate(calculate_project(conn, project_id, include_components=True), output_path)


def export_estimate(data: dict[str, Any], output_path: str | Path) -> Path:
    project = data["project"]
    # Keep each category contiguous even in imported or historical line orders.
    grouped = {}
    for item in data['lines']:
        key = section_key(item.get('category_key') or item.get('category_snapshot'))
        grouped.setdefault(key, []).append(item)
    lines = [item for group in grouped.values() for item in group]
    has_fixed_labor = any(c.get("labor_pricing") == "fixed" for line in lines for c in line.get("components", []))
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)

    wb = Workbook()
    summary = wb.active
    summary.title = SUMMARY
    categories = wb.create_sheet(CATEGORIES)
    detail = wb.create_sheet(DETAIL)
    optional_categories = excluded_categories(project.get('excluded_categories'))
    wb.calculation.fullCalcOnLoad = True
    wb.calculation.forceFullCalc = True
    wb.calculation.calcMode = "auto"

    currency = project.get("currency") or "AUD"
    money = _currency_format(currency)
    hours = '0.00" hrs";[Red](0.00" hrs");-'
    quantity = '0.00;[Red](0.00);-'
    border = _outline_border()

    detail_title_row = 4
    detail_header_row = detail_title_row + 1
    # Keep item prices visible; a numeric include flag gates only roll-up totals.
    inclusion_flag_column = 16
    included_columns = {"G": "Q", "I": "R", "J": "S", "K": "T", "L": "U"}

    ws = detail
    _merge_value(ws, "A1:P1", f"='{SUMMARY}'!B3", fill=DARK_NAVY, color=WHITE, size=19, bold=True)
    ws.row_dimensions[1].height = 39
    _merge_value(ws, "A2:P2", "Estimate detail  /  Blue values can be edited. Expand an estimate item to review its components.", color=GRAY_600, size=11)
    link(_merge_value(ws, "A3:C3", "Estimate summary", color=TEAL_DARK, bold=True), SUMMARY)
    link(_merge_value(ws, "D3:G3", "Category breakdown", color=TEAL_DARK, bold=True), CATEGORIES)
    ws.row_dimensions[2].height = 25
    ws.row_dimensions[3].height = 22
    _section_title(ws, detail_title_row, "Items and components", NAVY)
    headers = [
        "Category", "Item / component", "Size / specification", "Qty / per item", "Total Qty",
        "Material / unit", "Material total", "Hours / fixed price" if has_fixed_labor else "Hours / unit", "Total hours", "Labour total", "Direct cost",
        "Quoted price", "Quoted / unit", "Notes",
    ]
    for column, label in enumerate(headers, 1):
        cell = ws.cell(detail_header_row, column, label)
        cell.fill = PatternFill("solid", fgColor=YELLOW)
        cell.font = Font(name="Aptos", size=10, bold=True, color=DARK)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    ws.row_dimensions[detail_header_row].height = 40

    current_row = detail_header_row + 1
    parent_rows: list[int] = []
    line_parent_rows: list[tuple[dict[str, Any], int]] = []

    for line in lines:
        parent_row = current_row
        parent_rows.append(parent_row)
        line_parent_rows.append((line, parent_row))
        scope = section_key(line.get("category_key") or line.get("category_snapshot"))
        components = list(line.get("components") or []) or [{
            "item_no": "", "description": line.get("name_snapshot") or "Manual item", "quantity_per_unit": 1.0,
            "uom": line.get("uom") or "EA", "unit_material": 0.0, "material_factor": 1.0,
            "unit_hours": 0.0, "labor_factor": 1.0, "size": "", "notes": "",
        }]
        detail_start = parent_row + 1
        detail_end = detail_start + len(components) - 1

        values = {
            1: scope, 2: (line.get("display_name") or line.get("name_snapshot") or "") + ("\nRef: " + line["reference_name"] if line.get("reference_name") else ""), 3:line.get("size_snapshot") or "",
            4: float(line.get("quantity") or 0), 5: f"=D{parent_row}",
            6: f'=IF(D{parent_row}=0,0,G{parent_row}/D{parent_row})', 7: f"=SUM(G{detail_start}:G{detail_end})",
            8: f'=IF(D{parent_row}=0,0,I{parent_row}/D{parent_row})', 9: f"=SUM(I{detail_start}:I{detail_end})",
            10: f"=SUM(J{detail_start}:J{detail_end})", 11: f"=SUM(K{detail_start}:K{detail_end})",
            12: f"=SUM(L{detail_start}:L{detail_end})", 13: f'=IF(D{parent_row}=0,0,L{parent_row}/D{parent_row})',
            14: " · ".join(filter(None, [WORK_TYPES.get(line.get("pricing_work_type") or line.get("work_type_snapshot"), ""), line.get("notes")])),
        }
        for column, value in values.items():
            ws.cell(parent_row, column, value)
            if column in (1, 2, 3, 14):
                ws.cell(parent_row, column).data_type = "s"
        for column in range(1, 15):
            cell = ws.cell(parent_row, column)
            cell.fill = PatternFill("solid", fgColor=TEAL_LIGHT)
            cell.font = Font(name="Aptos", size=10, bold=True, color=DARK)
            cell.border = Border(top=Side(style="thin", color="ABCFC7"), bottom=Side(style="thin", color="CBDDD8"))
            cell.alignment = Alignment(vertical="center", wrap_text=True, indent=1)
        for column in (1, 2, 3, 4):
            ws.cell(parent_row, column).fill = PatternFill("solid", fgColor=CREAM)
            ws.cell(parent_row, column).font = Font(name="Aptos", size=10, bold=True, color=INPUT_BLUE)
            ws.cell(parent_row, column).protection = Protection(locked=False)
        ws.cell(parent_row, 1).comment = Comment("Editable scope/category for the whole assembly. The category breakdown regroups automatically, including newly typed categories.", "User")

        ws.cell(parent_row, 2).comment = Comment("Editable item name. A project-only lighting reference appears on the next line in this same cell; it is not a catalogue item.", "User")
        ws.cell(parent_row, 4).comment = Comment("Editable take-off quantity. All component rows below scale from this cell.", "User")
        ws.row_dimensions[parent_row].height = max(40, 15 * max(
            sum(max(1, len(textwrap.wrap(part, width=width))) for part in str(values.get(column, "")).split("\n"))
            for column, width in ((1, 25), (2, 47), (3, 20))) + 12)

        material_ref = '0' if line.get('exclude_material_markup') else rate_ref("material_markup")
        hours_ref = '0' if line.get('exclude_hours_markup') else rate_ref("labor_hours_markup")
        final_ref = '0' if line.get('exclude_final_markup') else rate_ref("overhead_markup")
        excluded = [label for key,label in [('exclude_material_markup','Material'),('exclude_hours_markup','Labour hours'),('exclude_final_markup','Final')] if line.get(key)]
        if excluded:
            ws.cell(parent_row,14, str(values[14] or '') + ' · Excluded mark-ups: ' + ', '.join(excluded))
        # A copied supply fitting retains its own price; fitting allowances are
        # applied only for lighting categories with a fitting supply allowance, just as in the estimator.
        primary_supply = primary_component(components)
        candidate_rows = []
        for offset, component in enumerate(components):
            row = detail_start + offset
            description = component.get("description") or ""
            size = component.get("size") or ""

            ratio = max(0.0, float(component.get("quantity_per_unit") or 0.0))
            ws.cell(row, 2, description).data_type = "s"
            ws.cell(row, 3, size).data_type = "s"
            ws.cell(row, 4, ratio)
            ws.cell(row, 4).comment = Comment("Editable component quantity per one parent unit. Scaled quantity = parent take-off × this ratio.", "User")
            ws.cell(row, 5, f"=$D${parent_row}*D{row}")
            if component.get('fixed_quantity'):
                ws.cell(row,5,f'=D{row}')
                ws.cell(row,4).comment=Comment('Fixed total quantity. Does not multiply by the parent take-off quantity.','User')
            if component.get('supply_quantity_is_overridden'):
                ws.cell(row,4,float(component['scaled_quantity']))
                ws.cell(row,5,f'=D{row}')
                ws.cell(row,4).comment=Comment('Total fitting supply quantity, independent of installation quantity.','User')
            ws.cell(row, 6, max(0.0, float(component.get("unit_material") or 0.0)))
            for col, key in [('X', 'material_factor'), ('Y', 'labor_factor')]:
                ws[f'{col}{row}'] = _component_factor(component.get(key, 1))
            for col, key in [('Z', 'item_no'), ('AA', 'uom')]:
                cell = ws[f'{col}{row}']
                cell.value = component.get(key) or ''
                cell.data_type = 's'
            if component is primary_supply or component.get('is_supply_copy'):
                ws[f'AF{row}'] = 1
                candidate_rows.append(row)
            ws.cell(row, 7, f"=E{row}*F{row}*X{row}*(1+{material_ref})")
            ws.cell(row, 8, max(0.0, float(component.get("unit_hours") or 0.0)))
            ws.cell(row, 9, f"=E{row}*H{row}*Y{row}*(1+{hours_ref})")
            ws.cell(row, 10, f"=I{row}*{rate_ref('labor_rate')}")
            if component.get("labor_pricing") == "fixed":
                ws.cell(row, 8, float(component.get("unit_labor_price") or 0))
                ws.cell(row, 9, "=0")
                ws.cell(row, 10, f"=E{row}*H{row}*Y{row}")
                ws.cell(row, 8).comment = Comment("Fixed labour/work price per component unit, before final mark-up. Independent of the hourly rate. No labour hours are inferred.", "User")
            if component.get('supply_quantity_is_overridden'):
                labor_base=str(ratio) if component.get('fixed_quantity') else f'$D${parent_row}*{ratio}'
                if component.get('labor_pricing')=='fixed':ws.cell(row,10,f'={labor_base}*H{row}*Y{row}')
                else:
                    ws.cell(row,9,f'={labor_base}*H{row}*Y{row}*(1+{hours_ref})')
            ws.cell(row, 11, f"=G{row}+J{row}")
            ws[f'V{row}'] = f'=K{row}*(1+{final_ref})'
            ws.cell(row, 12, f"=V{row}*(1+{rate_ref('dc_factor')})")
            ws.cell(row, 14, " · ".join(filter(None, [
                "Fixed labour price · no hours recorded" if component.get("labor_pricing") == "fixed" else "",
                "Fixed total quantity" if component.get("fixed_quantity") else "",
                component.get("notes"),
            ])))
            ws.cell(row, 14).data_type = "s"
            for column in range(1, 15):
                cell = ws.cell(row, column)
                cell.font = Font(name="Aptos", size=9.5, color=DARK)
                cell.fill = PatternFill("solid", fgColor=WHITE if offset % 2 == 0 else "F8FAFB")
                cell.border = _row_border()
                cell.alignment = Alignment(vertical="center", wrap_text=True, indent=1)
            ws.cell(row, 2).font = Font(name="Aptos", size=9.5, bold=False, color=LINK_GREEN)
            for column in (4, 6, 8, 24, 25):
                ws.cell(row, column).fill = PatternFill("solid", fgColor=CREAM)
                ws.cell(row, column).font = Font(name="Aptos", size=9.5, color=INPUT_BLUE)
                ws.cell(row, column).protection = Protection(locked=False)

            ws.cell(row, 2).alignment = Alignment(vertical="center", indent=1, wrap_text=True)
            ws.row_dimensions[row].outlineLevel = 1
            ws.row_dimensions[row].height = max(25, 14 * max(
                len(textwrap.wrap(description, width=46)),
                len(textwrap.wrap(size, width=20))) + 10)
        # Choose the material basis from actual line data. Labour is always
        # priced independently, including fixed-price labour components.
        is_lighting = 'OR(' + ','.join(f'EXACT(A{parent_row},"{name}")' for name in LIGHTING_CATEGORIES) + ')'
        supply = (f'G{candidate_rows[0]}' if len(candidate_rows)==1 else
                  f'SUMIF(AF{detail_start}:AF{detail_end},1,G{detail_start}:G{detail_end})')
        ws[f'AB{parent_row}'] = f'=IF({is_lighting},{supply},IF(O{parent_row}="Supply only",G{parent_row},0))'
        ws[f'AC{parent_row}'] = f'=G{parent_row}-AB{parent_row}'
        ws[f'AD{parent_row}'] = f'=AB{parent_row}*P{parent_row}'
        ws[f'AE{parent_row}'] = f'=AC{parent_row}*P{parent_row}'
        ws[f'V{parent_row}'] = f'=SUM(V{detail_start}:V{detail_end})'
        ws[f'W{parent_row}'] = f'=V{parent_row}*P{parent_row}'
        ws[f'AL{parent_row}'] = f'=1-P{parent_row}'
        for source, target in zip(included_columns, ('AG','AH','AI','AJ','AK')):
            ws[f'{target}{parent_row}'] = f'={source}{parent_row}*AL{parent_row}'
        current_row = detail_end + 1

    for line, parent_row in line_parent_rows:
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        flag=ws.cell(parent_row,inclusion_flag_column,int(line.get('included_in_total',category not in optional_categories)))
        flag.number_format='[=1]"Included";[=0]"Optional cost";General'
        flag.fill=PatternFill('solid',fgColor=CREAM)
        flag.font=Font(name='Aptos',bold=True,color=INPUT_BLUE)
        flag.alignment=Alignment(horizontal='center',vertical='center')
        flag.protection=Protection(locked=False)
        flag.comment=Comment('Included (1) adds this item to estimate totals. Optional cost (0) retains its prices and quantities in a separate subtotal. The initial value follows its section in TEC Flow.','TEC Flow')
        for source,target in included_columns.items():
            ws[f'{target}{parent_row}']=f'={source}{parent_row}*P{parent_row}'
        ws.conditional_formatting.add(f'A{parent_row}:P{parent_row}',FormulaRule(
            formula=[f'$P{parent_row}=0'],fill=PatternFill('solid',fgColor='E9E5DC')))
    for column in included_columns.values():ws.column_dimensions[column].hidden=True
    total_row = current_row
    ws.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=5)
    ws.cell(total_row, 1, "INCLUDED ESTIMATE TOTAL")
    first = detail_header_row + 1
    for target, source in {**included_columns, 'V':'W', 'AB':'AD', 'AC':'AE', 'AL':'AL'}.items():
        ws[f'{target}{total_row}'] = f'=SUM({source}{first}:{source}{total_row-1})' if parent_rows else '=0'
    for column in range(1, 15):
        cell = ws.cell(total_row, column)
        cell.fill = PatternFill("solid", fgColor=DARK_NAVY)
        cell.font = Font(name="Aptos", size=10, bold=True, color=WHITE)
        cell.border = border
        cell.alignment = Alignment(vertical="center")
    ws.row_dimensions[total_row].height = 30
    optional_total_row = total_row + 1
    _merge_value(ws, f"A{optional_total_row}:E{optional_total_row}", f'=IF(AL{total_row}>0,"OPTIONAL COST TOTAL (excluded)","")',
                 fill=CREAM, bold=True, border=border)
    for target, source in zip(included_columns, ('AG','AH','AI','AJ','AK')):
        ws[f'{target}{optional_total_row}'] = f'=SUM({source}{first}:{source}{total_row-1})' if parent_rows else '=0'
    for column in range(1, 17):
        cell = ws.cell(optional_total_row, column)
        cell.fill = PatternFill("solid", fgColor=CREAM)
        cell.font = Font(name="Aptos", size=10, bold=True, color=DARK)
        cell.border = border
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    ws.row_dimensions[optional_total_row].height = 32

    for row in range(detail_header_row + 1, optional_total_row + 1):
        for column in (4, 5):
            ws.cell(row, column).number_format = quantity
        for column in (6, 7, 10, 11, 12, 13):
            ws.cell(row, column).number_format = money
        for column in (8, 9):
            ws.cell(row, column).number_format = hours
        for column in range(4, 14):
            ws.cell(row, column).alignment = Alignment(horizontal="right", vertical="center", wrap_text=True, indent=1)

    for column in ("G", "I", "J", "K", "L"):
        cell = ws[f"{column}{optional_total_row}"]
        cell.number_format = cell.number_format.rsplit(";", 1)[0] + ';""'

    def unit_format(unit: str) -> str:
        return '0.00" ' + unit.replace('\\', '\\\\').replace('"', '\\"') + '"'

    for line, parent_row in line_parent_rows:
        for column in (4, 5):
            ws.cell(parent_row, column).number_format = unit_format(line.get("uom") or "EA")
        for offset, component in enumerate(line.get("components", []), 1):
            ws.cell(parent_row + offset, 5).number_format = unit_format(component.get("uom") or "EA")
            if component.get("labor_pricing") == "fixed":
                ws.cell(parent_row + offset, 8).number_format = money

    def nonnegative_validation(sheet: Any) -> DataValidation:
        rule = DataValidation(type="decimal", operator="greaterThanOrEqual", formula1=0, allow_blank=False)
        rule.errorTitle = "Use a non-negative number"
        rule.error = "Enter a quantity or price of zero or greater."
        rule.showErrorMessage = True
        sheet.add_data_validation(rule)
        return rule

    detail_validation = nonnegative_validation(detail)
    for line, parent_row in line_parent_rows:
        detail_validation.add(detail.cell(parent_row, 4))
        for offset in range(1, max(1, len(line.get("components", []))) + 1):
            for column in (4, 6, 8, 24, 25):
                detail_validation.add(detail.cell(parent_row + offset, column))

    _set_widths(detail, {
        "A": 27, "B": 18, "C": 40, "D": 12, "E": 12, "F": 14, "G": 16,
        "H": 14, "I": 13, "J": 15, "K": 15, "L": 16, "M": 15, "N": 30,
    })
    detail.sheet_view.showGridLines = False
    detail.sheet_view.zoomScale = 80
    detail.sheet_properties.outlinePr.summaryBelow = False
    detail.page_setup.orientation = "landscape"
    detail.page_setup.paperSize = detail.PAPERSIZE_A3
    detail.page_setup.fitToWidth = 1
    detail.page_setup.fitToHeight = 0
    detail.sheet_properties.pageSetUpPr.fitToPage = True
    detail.page_margins = PageMargins(left=0.25, right=0.25, top=0.35, bottom=0.45, header=0.15, footer=0.2)
    detail.print_options.horizontalCentered = True
    detail.oddFooter.center.text = "Page &[Page] of &[Pages]"
    detail.oddFooter.right.text = "Generated by TEC Flow"
    detail.sheet_properties.pageSetUpPr.autoPageBreaks = False
    detail.column_dimensions["F"].width = 21
    detail.column_dimensions["B"].width = 49
    detail.column_dimensions["C"].width = 21
    detail.freeze_panes = f"A{detail_header_row + 1}"
    # The active cell belongs in the scrollable pane below the five frozen rows.
    selection = detail.sheet_view.selection[0]
    selection.activeCell = detail.freeze_panes
    selection.sqref = detail.freeze_panes
    detail.print_title_rows = f"${detail_header_row}:${detail_header_row}"
    detail.sheet_properties.tabColor = TEAL

    # Work classification is editable on parent rows and formula-linked to the summary.
    work_labels=['Installation','Supply only','Supply & installation','Relocation','Demolition','Relocation and Demolition']
    detail.cell(detail_header_row,15,'Work type').font=Font(name='Aptos',bold=True,color=DARK)
    detail.column_dimensions['O'].width=30
    detail.cell(detail_header_row,16,'Cost treatment').font=Font(name='Aptos',bold=True,color=DARK)
    detail.cell(detail_header_row,16).alignment=Alignment(wrap_text=True)
    detail.column_dimensions['P'].width=20
    include_rule=DataValidation(type='whole',operator='between',formula1=0,formula2=1,allow_blank=False)
    include_rule.errorTitle='Choose a cost treatment';include_rule.error='Enter 1 for Included or 0 for Optional cost.';include_rule.showErrorMessage=True
    detail.add_data_validation(include_rule)
    for _,parent in line_parent_rows:include_rule.add(detail.cell(parent,16))
    for line,parent in line_parent_rows:
        kind=line.get('work_type_snapshot') or 'assembly'
        label='Installation' if kind in ('assembly','installation_only') else WORK_TYPES.get(kind,'Installation')
        cell=detail.cell(parent,15,label)
        cell.fill=PatternFill('solid',fgColor=CREAM)
        cell.font=Font(name='Aptos',color=INPUT_BLUE)
        cell.protection=Protection(locked=False)
    rule=DataValidation(type='list',formula1='"'+','.join(work_labels)+'"')
    rule.errorTitle='Choose a work type';rule.error='Use a work type from the list.';rule.showErrorMessage=True
    detail.add_data_validation(rule)
    for _,parent in line_parent_rows:rule.add(detail.cell(parent,15))
    for col in (15, 16):
        detail.cell(detail_header_row, col)._style = detail.cell(detail_header_row, 14)._style
    # Notes stay single-line; long notes are still preserved in the formula bar.
    from copy import copy
    for row in range(detail_header_row + 1, optional_total_row + 1):
        note = detail.cell(row, 14)
        alignment = copy(note.alignment)
        alignment.wrap_text = False
        note.alignment = alignment
    detail.print_area=f'A1:P{optional_total_row}'
    preview = {DETAIL: detail_values(project, line_parent_rows, total_row), SUMMARY: {}, CATEGORIES: {}}

    for name in ('V','W','AD','AE','AF','AG','AH','AI','AJ','AK','AL'):
        detail.column_dimensions[name].hidden = True
    for col,title,width in [('X','Material factor',14),('Y','Labour factor',14),
                            ('Z','Item code',17),('AA','Unit',9),
                            ('AB','Supply materials',19),('AC','Installation materials',21)]:
        cell = detail[f'{col}{detail_header_row}']
        cell.value = title
        cell._style = detail['F5']._style
        detail.column_dimensions[col].width = width
        detail.column_dimensions[col].hidden = True
    for row in [parent for _,parent in line_parent_rows] + [total_row]:
        for col in ('AB','AC'):
            detail[f'{col}{row}'].number_format = money
    add_estimate_report(summary, categories, data, line_parent_rows, total_row, money, preview)
    option_starts = add_alternatives(wb, line_parent_rows, money, preview)
    from .estimate_areas import excel
    if project.get('breakdown_enabled') and (data.get('area_names') or any(
            line.get('area_allocations') not in (None,'','[]',[]) for line,_ in line_parent_rows)):
        excel(wb,line_parent_rows,data.get('area_names',[]),preview,option_starts)
    save_workbook(wb, output, preview)
    return output


def default_export_name(project_name: str) -> str:
    return safe_filename(f"{project_name} - Cost Estimate.xlsx")
