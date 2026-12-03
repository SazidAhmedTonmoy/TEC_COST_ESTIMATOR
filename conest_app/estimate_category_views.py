"""Internal links from the category register to the editable Estimate Detail sheet."""
from openpyxl.utils import quote_sheetname
from openpyxl.workbook.defined_name import DefinedName

from .estimate_sections import section_key


def write_detail_targets(register, detail_title, parents, first, total, cache):
    """Link each assembly to the end of its contiguous category on the detail sheet."""
    detail = quote_sheetname(detail_title)
    next_parent = total
    next_category = None
    block_end = total - 1
    for index in reversed(range(len(parents))):
        line, parent = parents[index]
        row = first + index
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        last_component = next_parent - 1
        if category != next_category:
            block_end = last_component

        # The next assembly's endpoint extends this selection only while the two
        # category labels match. Editing a label in Excel updates both the list and its links.
        end = f'ROW({detail}!A{last_component})'
        if next_category is not None:
            end = f'IF(EXACT(N{row},N{row+1}),Z{row+1},{end})'
        register[f'Z{row}'] = f'={end}'
        address = f'"#{detail}!A"&ROW({detail}!A{parent})&":N"&Z{row}'
        cached_address = f'#{detail}!A{parent}:N{block_end}'
        previous_line = parents[index - 1][0] if index else {}
        previous_category = section_key(previous_line.get('category_key') or previous_line.get('category_snapshot'))
        if index == 0 or previous_category != category:
            # A concrete workbook name is also navigable in read-only spreadsheet viewers.
            # Keep the live address when editing a category in Excel changes its bounds.
            name = f'TEC_Category_{row}'
            register.parent.defined_names.add(DefinedName(name, attr_text=f'{detail}!$A${parent}:$N${block_end}'))
            address = f'IF(Z{row}=ROW({detail}!N{block_end}),"#{name}",{address})'
            cached_address = f'#{name}'
        register[f'P{row}'] = '=' + address
        cache[f'Z{row}'] = block_end
        cache[f'P{row}'] = cached_address
        next_parent, next_category = parent, category
