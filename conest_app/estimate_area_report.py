"""Compact live area roll-ups on the existing Estimate Summary sheet."""
from .estimate_report import SUMMARY, PERCENT, HOURS, link, write
from openpyxl.utils import get_column_letter


def add_area_summary(book, preview, slots=()):
    overview = book['AREA SUMMARY']
    summary = book[SUMMARY]
    values = preview['AREA SUMMARY']
    cache = preview[SUMMARY]
    source = "'AREA SUMMARY'!"
    money = summary['B8'].number_format
    first = summary.max_row + 2
    title = write(summary, f'B{first}', 'Area breakdown summary', role='nav', end=f'H{first}')
    link(title, overview.title)
    write(summary, f'I{first}', 'Common to All Areas is counted once. Optional costs are separate.', role='sub', end=f'S{first}')
    summary.row_dimensions[first].height = 25

    def heading(row, columns):
        for left, right, label in columns:
            write(summary, f'{left}{row}', label, role='head', end=f'{right}{row}')
        summary.row_dimensions[row].height = 30

    def linked(row, left, right, col, src_row, fmt=None, total=False, text=False):
        addr = f'{left}{row}'
        write(summary, addr, f'={source}{col}{src_row}',
              role=('total_label' if text else 'total') if total else ('label' if text else 'amount'),
              end=f'{right}{row}', fmt=fmt)
        cache[addr] = overview[f'{col}{src_row}'].value if text else values[f'{col}{src_row}']

    heading(first + 1, [('B','E','Area / floor / room'), ('F','H','Material'), ('I','J','Labour hours'),
                        ('K','M','Labour'), ('N','P','Included quoted'), ('Q','S','Optional quoted')])
    for src_row in range(2, overview.max_row + 1):
        row = first + src_row
        total = src_row == overview.max_row
        linked(row, 'B', 'E', 'A', src_row, total=total, text=True)
        for left,right,col,fmt in [('F','H','B',money), ('I','J','C',HOURS), ('K','M','D',money),
                                   ('N','P','E',money), ('Q','S','I',money)]:
            linked(row,left,right,col,src_row,fmt,total)
        summary.row_dimensions[row].height = 30 if total else 26

    if slots:
        first = summary.max_row + 2
        write(summary, f'B{first}', 'Area alternative comparisons', role='section', end=f'S{first}')
        summary.row_dimensions[first].height = 25
        heading(first + 1, [('B','E','Area / floor / room'), ('F','G','Price option'),
                            ('H','J','Material'), ('K','M','Included quoted'),
                            ('N','P','Quote saving %'), ('Q','S','Optional quoted')])
        row = first + 2
        columns = {c.value: get_column_letter(c.column) for c in overview[1]}
        for src_row in range(2, overview.max_row + 1):
            total = src_row == overview.max_row
            for slot in slots:
                linked(row,'B','E','A',src_row,total=total,text=True)
                write(summary, f'F{row}', f'Alt {slot}', role='total_label' if total else 'label', end=f'G{row}')
                material = columns[f'Alt {slot} · included material']
                quoted = columns[f'Alt {slot} · included quoted']
                optional = columns[f'Alt {slot} · optional quoted']
                linked(row,'H','J',material,src_row,money,total)
                linked(row,'K','M',quoted,src_row,money,total)
                linked(row,'Q','S',optional,src_row,money,total)
                base = f'{source}E{src_row}'
                address = f'N{row}'
                write(summary,address,f'=IF({base}=0,"",({base}-K{row})/{base})',role='total' if total else 'amount',end=f'P{row}',fmt=PERCENT)
                original = values[f'E{src_row}']
                cache[address] = (original-values[f'{quoted}{src_row}'])/original if original else ''
                summary.row_dimensions[row].height = 30 if total else 26
                row += 1
    summary.print_area = f'A1:T{summary.max_row}'
