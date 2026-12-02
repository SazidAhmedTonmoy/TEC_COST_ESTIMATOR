"""Top-aligned, linked category detail views for a macro-free XLSX."""
import re
from copy import copy
from itertools import groupby

from openpyxl.styles import Protection
from openpyxl.utils import get_column_letter, quote_sheetname
from openpyxl.worksheet.page import PageMargins

from .estimate_report import CATEGORIES, DETAIL, SUMMARY, link, write


def category_views(detail, parents, total, preview):
    groups = [(name, [parent for _,parent in items])
              for name, items in groupby(parents, lambda entry: detail[f'A{entry[1]}'].value)]
    targets = {}
    linked_input_styles = {}
    locked = Protection(locked=True)
    for i,(name,rows) in enumerate(groups):
        first = rows[0]
        last = (groups[i+1][1][0] if i+1<len(groups) else total)-1
        master_range = f'A{first}:N{last}'
        if len(groups)==1:
            targets[name] = f'{quote_sheetname(DETAIL)}!{master_range}'
            continue

        # Excel decides how far to scroll for a hyperlink. Starting each view
        # directly below its frozen headings gives short and long groups the same landing.
        safe_name = ' '.join(re.sub(r'[\\/*?:\[\]]', ' ', name).split()) or 'Category'
        prefix = f'{i+1:02} '
        room = 31-len(prefix)
        if len(safe_name)>room:
            front=room//2
            safe_name=safe_name[:front].rstrip()+'…'+safe_name[-(room-front-1):].lstrip()
        title = (prefix+safe_name).rstrip("' ")
        sheet = detail.parent.create_sheet(title)
        cache = preview[sheet.title] = {}
        end = 6+last-first
        selection = f'A6:N{end}'
        targets[name] = f'{quote_sheetname(sheet.title)}!{selection}'
        write(sheet,'A1',name,role='title',end='P1',literal=True)
        write(sheet,'A2',f"='{SUMMARY}'!B3",role='mast',end='P2')
        cache['A2'] = preview[DETAIL]['A1']
        for cell, caption, destination, anchor, stop in [
            ('A3','Category breakdown',CATEGORIES,'A1','C3'),
            ('D3','Edit in Estimate Detail',DETAIL,master_range,'G3'),
            ('H3','Estimate summary',SUMMARY,'A1','P3')
        ]:
            link(write(sheet,cell,caption,role='nav',end=stop),destination,anchor)
        write(sheet,'A4','Items and components  /  Use Edit in Estimate Detail to change quantities and prices.',role='head',end='P4')
        sheet.row_dimensions[1].height=38
        sheet.row_dimensions[2].height=24
        sheet.row_dimensions[3].height=26
        sheet.row_dimensions[4].height=24
        sheet.row_dimensions[5].height=detail.row_dimensions[5].height
        for col in range(1,17):
            letter=get_column_letter(col)
            sheet.column_dimensions[letter].width=detail.column_dimensions[letter].width
            heading=sheet.cell(5,col,detail.cell(5,col).value)
            heading._style=detail.cell(5,col)._style
        for src_row in range(first,last+1):
            dest_row=6+src_row-first
            source_height=detail.row_dimensions[src_row]
            sheet.row_dimensions[dest_row].height=source_height.height
            sheet.row_dimensions[dest_row].outlineLevel=source_height.outlineLevel
            for col in range(1,17):
                src=detail.cell(src_row,col)
                dest=sheet.cell(dest_row,col)
                if src.protection.locked:
                    dest._style=src._style
                else:
                    # The master uses blue unlocked cells. The view points back
                    # to that single editable source.
                    style_id=src.style_id
                    if style_id not in linked_input_styles:
                        dest._style=copy(src._style)
                        font=copy(src.font)
                        font.color='234552'
                        dest.font=font
                        dest.protection=locked
                        linked_input_styles[style_id]=dest._style
                    dest._style=linked_input_styles[style_id]
                if src.value is None:
                    continue
                ref=f"{quote_sheetname(DETAIL)}!{src.coordinate}"
                dest.value=f'=IF({ref}="","",{ref})' if src.data_type=='s' else f'={ref}'
                cache[dest.coordinate]=preview[DETAIL][src.coordinate] if src.data_type=='f' else src.value
        sheet.protection.sheet=True
        sheet.freeze_panes='A6'
        active=sheet.sheet_view.selection[-1]
        active.activeCell='A6'
        active.sqref=selection
        sheet.sheet_view.showGridLines=False
        sheet.sheet_view.zoomScale=detail.sheet_view.zoomScale
        sheet.sheet_properties.outlinePr.summaryBelow=False
        sheet.sheet_properties.tabColor='579798'
        sheet.sheet_properties.pageSetUpPr.fitToPage=True
        sheet.page_setup.orientation='landscape'
        sheet.page_setup.paperSize=sheet.PAPERSIZE_A3
        sheet.page_setup.fitToWidth=1
        sheet.page_setup.fitToHeight=0
        sheet.page_margins=PageMargins(left=.25,right=.25,top=.35,bottom=.45)
        sheet.print_title_rows='1:5'
        sheet.print_area=f'A1:P{end}'
    return targets
