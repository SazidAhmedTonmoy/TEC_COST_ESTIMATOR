"""Category range links on the single editable Estimate Detail worksheet."""
from itertools import groupby
from openpyxl.utils import quote_sheetname
from openpyxl.workbook.defined_name import DefinedName

from .estimate_sections import section_key


def write_detail_targets(register, detail_title, parents, first):
    detail = quote_sheetname(detail_title)
    def category(entry):
        line, _ = entry
        return section_key(line.get('category_key') or line.get('category_snapshot'))

    # Link to the category's actual range, not just a single cell. This selects
    # the block beginning at the first item while retaining all original inputs.
    # Excel controls the precise viewport scroll position for macro-free links.
    row = first
    for _, group in groupby(parents, key=category):
        entries = list(group)
        last_line, last_parent = entries[-1]
        end = last_parent + max(1, len(last_line.get('components') or []))
        for line, parent in entries:
            name = f'TEC_Category_{row}'
            register.parent.defined_names.add(DefinedName(name, attr_text=f'{detail}!$A${parent}:$A${end}'))
            register[f'P{row}'] = f'#{name}'
            row += 1
