"""Single-cell links from the category register to its first editable assembly."""
from openpyxl.utils import quote_sheetname
from openpyxl.workbook.defined_name import DefinedName

from .estimate_sections import section_key


def write_detail_targets(register, detail_title, parents, first):
    detail = quote_sheetname(detail_title)
    seen = set()
    for row, (line, parent) in enumerate(parents, first):
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        if category not in seen:
            name = f'TEC_Category_{row}'
            register.parent.defined_names.add(DefinedName(name, attr_text=f'{detail}!$A${parent}'))
            address = f'#{name}'
            seen.add(category)
        else:
            address = f'#{detail}!A{parent}'
        register[f'P{row}'] = address
