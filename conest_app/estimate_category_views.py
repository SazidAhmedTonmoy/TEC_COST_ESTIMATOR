"""A compact item index for each category at the first unfrozen row of Estimate Detail."""
from collections import defaultdict

from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter, quote_sheetname
from openpyxl.worksheet.datavalidation import DataValidation

from .estimate_sections import section_key


def write_detail_targets(register, detail, parents, first, preview, money):
    register_ref = quote_sheetname(register.title) + '!'
    detail_ref = quote_sheetname(detail.title) + '!'
    data = preview[detail.title]
    register_cache = preview[register.title]
    last = first + len(parents) - 1
    keys = f'{register_ref}$AB${first}:$AB${last}'
    addresses = f'{register_ref}$AC${first}:$AC${last}'
    members = defaultdict(list)
    ranks = {}
    for r, (line, parent) in enumerate(parents, first):
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        members[category].append(parent)
        rank = ranks.setdefault(category, len(ranks) + 1)
        # Obtain the ordinal of this category from its first occurrence, including after Excel edits.
        register[f'AA{r}'] = f'=IF(O{r}>0,O{r},SUMPRODUCT(--EXACT($N${first}:N{r},N{r}),$O${first}:O{r}))'
        register[f'AB{r}'] = f'=AA{r}*1048576+COUNTIF($AA${first}:AA{r},AA{r})'
        register[f'AC{r}'] = f'=ROW({detail_ref}B{parent})'
        register_cache.update({f'AA{r}':rank, f'AB{r}':rank*1048576+len(members[category]), f'AC{r}':parent})
    for column in ('AA', 'AB', 'AC', 'AD'):
        register.column_dimensions[column].hidden = True

    groups = list(members.values())
    # Compact rows share the sheet with grouped component rows. Count visible rows using a constant marker
    # independent of any editable quantity so collapsing the outline cannot hide or skip an item in the index.
    start = parents[0][1]
    last_data = parents[-1][1] + max(1, len(parents[-1][0].get('components') or []))
    first_item = start + 1
    always_visible = [row for _, row in parents[1:]] + [last_data + 1]
    last_display_row = always_visible[max(map(len, groups)) - 1]
    detail.column_dimensions['AM'].hidden = True
    detail.column_dimensions['AN'].hidden = True
    for row in range(first_item, last_display_row + 1):
        detail[f'AN{row}'] = 1
        visible = f'SUBTOTAL(109,AN{row})'
        detail[f'AM{row}'] = '=' + (visible if row == first_item else f'AM{row-1}+{visible}')
        data[f'AM{row}'] = row - first_item + 1

    page_rule = DataValidation(type='whole', operator='between', formula1=1, formula2=len(parents),
                               allow_blank=True, showErrorMessage=True, error='Enter a page number starting at 1.')
    detail.add_data_validation(page_rule)
    heading_font = Font(name='Calibri', size=15, color='FFFFFF', bold=True)
    label_font = Font(name='Calibri', size=10, color='345963', bold=True)
    link_font = Font(name='Calibri', size=11, color='0B696E', underline='single')
    heading_fill = PatternFill('solid', fgColor='173441')
    label_fill = PatternFill('solid', fgColor='E8F2F1')
    nav_alignment = Alignment(vertical='center', indent=1, wrap_text=False)

    def formula(cell, expression, value):
        cell.value = '=' + expression
        data[cell.coordinate] = value

    # Each existing category gets an item, quantity and price column. Spare ranks also have a
    # compact name column so splitting a category inside Excel creates a working destination.
    first_col = 41  # AO, after the editable grid and its hidden calculations
    for i in range(len(parents)):
        r = first + i
        source_rows = groups[i] if i < len(groups) else []
        detailed = bool(source_rows) and first_col + 3 + len(parents) - i < 16384
        width = 4 if detailed else 1
        if first_col > 16384:
            # Excel has 16,384 columns. Extremely large registers still link to the editable item.
            match = f'MATCH({i+1},$O${first}:$O${last},0)'
            register[f'P{r}'] = f'=IFERROR("#{detail_ref}B"&INDEX($AC${first}:$AC${last},{match}),"#A{r}")'
            register_cache[f'P{r}'] = f'#{detail_ref}B{source_rows[0]}' if source_rows else f'#A{r}'
            continue
        col = get_column_letter(first_col)
        detail.column_dimensions[col].width = 62
        qty, price, pointer = (get_column_letter(first_col+j) for j in (1, 2, 3)) if detailed else ('', '', '')
        if detailed:
            detail.column_dimensions[qty].width = 14
            detail.column_dimensions[price].width = 23
            detail.column_dimensions[pointer].hidden = True
            detail.merge_cells(f'{col}1:{price}1')
            detail.merge_cells(f'{col}{start}:{price}{start}')
        category_ref = f'{register_ref}J{r}'
        label = register_cache.get(f'J{r}', '')
        title = detail[f'{col}1']
        formula(title, f'IF({category_ref}="","",$A$1)', data['A1'] if label else '')
        banner = detail[f'{col}{start}']
        formula(banner, f'IF({category_ref}="","",{category_ref})', label)
        banner.font, banner.fill, banner.alignment = heading_font, heading_fill, nav_alignment
        title.font, title.fill, title.alignment = heading_font, heading_fill, nav_alignment
        destination = f'{detail_ref}${col}${start}'
        register[f'P{r}'] = '#' + destination
        back = detail[f'{col}2']
        back_target = f'#{register_ref}A{r}'
        formula(back, f'IF({category_ref}="","",HYPERLINK("{back_target}","Category breakdown"))',
                'Category breakdown' if label else '')
        back.font, back.alignment = link_font, nav_alignment
        page_cell = detail[f'{price or col}3']
        page_rule.add(page_cell)
        page_cell.number_format = '"Page "0'
        page_cell.font = Font(name='Calibri', size=11, color='105394', bold=True)
        page_ref = f'${price or col}$3'
        capacity = len(source_rows) if detailed else 1
        register[f'AD{r}'] = f'=COUNTIF($AA${first}:$AA${last},{i+1})'
        register_cache[f'AD{r}'] = len(source_rows)
        count_ref = f'{register_ref}$AD${r}'
        page = f'MAX(1,MIN(INT(N({page_ref})),ROUNDUP({count_ref}/{capacity},0)))'
        info = detail[f'{col}{3 if detailed else 4}']
        direction = 'at right' if detailed else 'above'
        formula(info, f'IF({count_ref}<={capacity},"","Page "&{page}&" of "&ROUNDUP({count_ref}/{capacity},0)&" · enter page {direction}")', '')
        for c, header in [(col, 'Item · select to edit')] + ([(qty, 'Qty'), (price, 'Quoted')] if detailed else []):
            cell = detail[f'{c}5']
            formula(cell, f'IF({category_ref}="","","{header}")', header if label else '')
            cell.font, cell.fill, cell.alignment = label_font, label_fill, nav_alignment

        for row in range(first_item, always_visible[capacity - 1] + 1):
            index = row - first_item
            source = source_rows[index] if index < min(capacity, len(source_rows)) else None
            position = f'(({page}-1)*{capacity}+$AM{row})'
            lookup = f'IFERROR(INDEX({addresses},MATCH({i+1}*1048576+{position},{keys},0)),0)'
            anchor = f'{pointer}{row}' if detailed else lookup
            if detailed:
                formula(detail[anchor], f'IF(OR($AM{row}>{capacity},{position}>{count_ref}),0,{lookup})', source or 0)
            item = detail[f'{col}{row}']
            item_name = (detail[f'B{source}'].value or '') if source else ''
            # Keep the name formula live when the user renames, reclassifies, or moves an assembly.
            valid = f'{anchor}>0' if detailed else f'AND($AM{row}<={capacity},{lookup}>0)'
            title_expr = f'SUBSTITUTE(INDEX($B$1:$B${last_data},MAX(1,{anchor}))&"",CHAR(10)," · ")'
            item_link = f'HYPERLINK(IF({valid},"#{detail_ref}B"&{anchor},"#{col}{start}"),IF({valid},{title_expr},""))'
            formula(item, item_link if detailed else f'IF({count_ref}=0,"",{item_link})',
                    item_name.replace('\n', ' · '))
            item.font, item.alignment = link_font, nav_alignment
            if detailed:
                for c, original, fmt in ((qty, 'E', '#,##0.##'), (price, 'L', money)):
                    cell = detail[f'{c}{row}']
                    formula(cell, f'IF({valid},INDEX(${original}$1:${original}${last_data},MAX(1,{anchor})),"")',
                            data[f'{original}{source}'] if source else '')
                    cell.number_format = fmt
        first_col += width
