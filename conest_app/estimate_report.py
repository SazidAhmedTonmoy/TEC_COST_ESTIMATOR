"""Build the estimate overview and its linked category register."""
from datetime import date
from functools import lru_cache
from math import ceil
from textwrap import wrap

from openpyxl.chart import BarChart, DoughnutChart, Reference
from openpyxl.chart.data_source import AxDataSource, NumData, NumVal, StrData, StrRef, StrVal
from openpyxl.chart.layout import Layout, ManualLayout
from openpyxl.chart.series import DataPoint
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.comments import Comment
from openpyxl.drawing.line import LineProperties
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, TwoCellAnchor
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import absolute_coordinate, get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.hyperlink import Hyperlink
from openpyxl.worksheet.page import PageMargins

from .builders import read_builders
from .estimate_preview import row_values
from .estimate_sections import section_key


SUMMARY = 'Estimate Summary'
CATEGORIES = 'Category Breakdown'
DETAIL = 'Estimate Detail'
RATE_CELLS = {'material_markup':'F32', 'labor_rate':'F33', 'labor_hours_markup':'F34',
              'overhead_markup':'F35', 'dc_factor':'F36'}
PALETTE = {'ink':'173441', 'teal':'0B777A', 'slate':'44636E', 'muted':'516973',
           'line':'D5E1E4', 'wash':'F0F5F5', 'white':'FFFFFF'}
COST_TYPES = (('Supply materials','168488'), ('Installation materials','C38228'), ('Labour','5C69A5'))
PERCENT = '0.0%;[Red](0.0%);0.0%'
HOURS = '#,##0.00;[Red](#,##0.00);0.00'
CATEGORY_START = 8
MAX_BARS = 8


def rate_ref(key):
    return f"'{SUMMARY}'!{absolute_coordinate(RATE_CELLS[key])}"


def link(cell, sheet, address='A1'):
    cell.hyperlink = Hyperlink(ref=cell.coordinate, location=f"'{sheet}'!{address}",
                               tooltip=f'Open {sheet}')


@lru_cache(maxsize=None)
def style(role):
    """Share immutable styles across the category rows of larger estimates."""
    # background, text, size, bold, alignment
    styles = {
        'brand': ('173441','75D6CB',11,True,'left'),
        'mast': ('173441','D9EBEC',11,False,'right'),
        'title': ('173441','FFFFFF',25,True,'left'),
        'meta': ('173441','D9EBEC',11,False,'left'),
        'builder': ('173441','FFFFFF',15,True,'left'),
        'major_label': ('0B6168','CEF0E9',11,True,'left'),
        'major': ('0B6168','FFFFFF',24,True,'left'),
        'major_note': ('0B6168','D9F0EA',10,False,'left'),
        'kpi_label': ('E8F2F1','345963',11,True,'left'),
        'kpi': ('E8F2F1','173441',21,True,'left'),
        'kpi_note': ('E8F2F1','43656A',10,False,'left'),
        'section': ('FFFFFF','173441',16,True,'left'),
        'column_label': ('E8F2F1','345963',10,True,'left'),
        'sub': ('FFFFFF','516973',11,False,'left'),
        'head': ('234552','FFFFFF',11,True,'left'),
        'label': ('F1F6F6','29434F',11,False,'left'),
        'amount': ('F1F6F6','173441',11,False,'right'),
        'input': ('EDF4FC','105394',12,True,'right'),
        'total_label': ('DCEFEB','134E54',12,True,'left'),
        'total': ('DCEFEB','134E54',13,True,'right'),
        'nav': ('FFFFFF','0B696E',11,True,'left'),
        'text': ('FFFFFF','223F4C',11,False,'left'),
        'number': ('FFFFFF','223F4C',11,False,'right'),
        'bold_number': ('FFFFFF','174F59',11,True,'right'),
    }
    bg,fg,size,bold,horizontal = styles[role]
    return (Font(name='Calibri',size=size,bold=bold,color=fg,underline='single' if role=='nav' else None),
            PatternFill('solid',fgColor=bg),
            Alignment(horizontal=horizontal,vertical='center',wrap_text=True,indent=1))


def write(ws, address, value=None, *, role='text', end=None, fmt=None, literal=False):
    if end:
        ws.merge_cells(f'{address}:{end}')
    cell=ws[address]
    cell.value=value
    if literal and value is not None:
        cell.data_type='s'
    cell.font,cell.fill,cell.alignment=style(role)
    if fmt:
        cell.number_format=fmt
    return cell


def jump(ws, address, sheet, end=None):
    cell=write(ws,address,sheet,role='nav',end=end)
    link(cell,sheet)


def page(ws, widths):
    for i,width in enumerate(widths,1):
        ws.column_dimensions[get_column_letter(i)].width=width
    ws.sheet_view.showGridLines=False
    ws.sheet_view.zoomScale=85
    ws.sheet_properties.tabColor=PALETTE['teal']
    ws.sheet_format.defaultRowHeight=19
    ws.sheet_properties.pageSetUpPr.fitToPage=True
    ws.page_setup.orientation='landscape'
    ws.page_setup.paperSize=ws.PAPERSIZE_A3
    ws.page_setup.fitToWidth=1
    ws.page_setup.fitToHeight=0
    ws.print_options.horizontalCentered=True
    ws.page_margins=PageMargins(left=.32,right=.32,top=.34,bottom=.45,header=.12,footer=.18)
    ws.oddFooter.left.text='TEC Flow  /  &A'
    ws.oddFooter.right.text='&P / &N'


def category_totals(parents, detail):
    totals = {}
    for line, parent in parents:
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        amounts = totals.setdefault(category, dict.fromkeys('BCDEFGH', 0.))
        for col, source in zip('BCDEFGH', ('AD','AE','S','R','T','U','AK')):
            amounts[col] += detail[f'{source}{parent}']
    return totals


def category_register(ws, parents, total, money, groups, ranked, preview, focus):
    category_count, chart_slots = len(groups), len(ranked)
    cache, detail = preview[CATEGORIES], preview[DETAIL]
    cache.update(D1=detail['A1'], G5=detail[f'L{total}'],
                 H7='Optional price' if detail[f'AL{total}'] else '')
    page(ws,[43,21,24,20,16,21,24,21])
    write(ws,'A1','TEC FLOW  /  ESTIMATING',role='brand',end='C1')
    write(ws,'D1',f"='{SUMMARY}'!B3",role='mast',end='H1')
    write(ws,'A2','Category breakdown',role='title',end='H3')
    ws.row_dimensions[2].height=25
    jump(ws,'A4',SUMMARY)
    jump(ws,'B4',DETAIL,end='C4')
    write(ws,'A5','Select a category to see all its items and components.',role='sub',end='D5')
    write(ws,'E5','Included estimate',role='total_label',end='F5')
    write(ws,'G5',f"='{DETAIL}'!L{total}",role='total',end='H5',fmt=money)
    labels=('Category','Supply materials','Installation materials','Labour','Labour hours',
            'Direct cost','Included price','Optional price')
    has_optional=f"'{DETAIL}'!$AL${total}>0"
    for i,label in enumerate(labels,1):
        write(ws,f'{get_column_letter(i)}7',label if i<8 else f'=IF({has_optional},"Optional price","")',role='head')
    ws.row_dimensions[7].height=32
    ws.freeze_panes='B8'
    ws.print_title_rows='7:7'
    ws.print_area=f'A1:H{max(8,7+category_count)}'
    if not parents:
        write(ws,'A8','No estimate items recorded.',role='sub',end='H8')
        return

    first=CATEGORY_START
    last=first+len(parents)-1
    def col_range(col):
        return f'${col}${first}:${col}${last}'

    quiet_money = money.rsplit(';', 1)[0] + ';""'
    names = list(groups)
    rank = {name:i for i,(name,amount) in enumerate(sorted(groups.items(), key=lambda pair:-pair[1]['G']),1)
            if amount['G']>0}
    seen = set()
    for i,(line,parent) in enumerate(parents):
        row=first+i
        source=f"'{DETAIL}'!"
        name=f'{source}A{parent}'
        ws[f'N{row}']=f'=IF({name}="","Other",{name})'
        # EXACT treats punctuation, work codes and case as literal category text.
        ws[f'O{row}']=1 if i==0 else f'=IF(SUMPRODUCT(--EXACT($N${first}:N{row},N{row}))=1,MAX($O${first}:O{row-1})+1,0)'
        ws[f'P{row}']=parent
        last_item = (parents[i+1][1] if i+1<len(parents) else total)-1
        ws[f'Z{row}']=last_item
        category = section_key(line.get('category_key') or line.get('category_snapshot'))
        ws[f'AA{row}']=category
        ws[f'AA{row}'].data_type='s'
        ws[f'AB{row}']=focus[category]
        register_name = names[i] if i < len(names) else ''
        first_occurrence = category not in seen
        seen.add(category)
        row_values(cache, row, A=register_name, J=register_name, N=category,
                   O=len(seen) if first_occurrence else 0, K=rank.get(register_name,0),
                   **groups.get(register_name, dict.fromkeys('BCDEFGH','')))

        for destination,detail_col in zip('QRSTUV',('AD','AE','S','R','U','AK')):
            ws[f'{destination}{row}']=f'={source}{detail_col}{parent}'
            cache[f'{destination}{row}']=detail[f'{detail_col}{parent}']
        match=f'MATCH({i+1},{col_range("O")},0)'
        ws[f'J{row}']=f'=IFERROR(INDEX({col_range("N")},{match}),"")'
        ws[f'K{row}']=f'=IF(OR(J{row}="",G{row}<=0),0,COUNTIF({col_range("G")},">"&G{row})+COUNTIF($G${first}:G{row},G{row}))'
        # If an estimator changes the category structure inside Excel, navigate
        # to the regrouped source rows instead of a previously exported view.
        last_match = f'LOOKUP(2,1/EXACT({col_range("N")},J{row}),{col_range("Z")})'
        source_range = f'"\'{DETAIL}\'!A"&INDEX({col_range("P")},{match})&":N"&{last_match}'
        destination = f'IF($W$5,INDEX({col_range("AB")},{match}),{source_range})'
        name_link = f'HYPERLINK("#"&{destination},J{row})'
        write(ws,f'A{row}',f'=IF(J{row}="","",{name_link})',role='nav')
        for col,data_col in [('B','Q'),('C','R'),('D','S'),('E','T'),('G','U'),('H','V')]:
            formula=f'SUMPRODUCT(--EXACT({col_range("N")},$J{row}),{col_range(data_col)})'
            write(ws,f'{col}{row}',f'=IF($J{row}="","",{formula})',
                  role='bold_number' if col=='G' else 'number',fmt=HOURS if col=='E' else (quiet_money if col in 'BCDH' else money))
        write(ws,f'F{row}',f'=IF(J{row}="","",B{row}+C{row}+D{row})',role='number',fmt=money)
        if i<category_count:
            ws.row_dimensions[row].height=30
    ws.conditional_formatting.add(f'A{first}:H{last}',FormulaRule(
        formula=[f'AND($J{first}<>"",MOD(ROW(),2)=0)'],fill=PatternFill('solid',fgColor='EFF5F5')))
    # Direct cell ranges work in Excel and LibreOffice. The last bar pools
    # additional categories when a worksheet edit introduces a new priced scope.
    ws['W5']=f'=SUMPRODUCT(--EXACT({col_range("N")},{col_range("AA")}))={len(parents)}'
    cache.update(W4=len(rank), W5=True)
    ws['W4']=f'=COUNTIF({col_range("G")},">0")'
    for i in range(chart_slots):
        row=first+i
        match=f'MATCH({i+1},{col_range("K")},0)'
        name=f'IFERROR(INDEX({col_range("J")},{match}),"")'
        value=f'IFERROR(INDEX({col_range("G")},{match}),0)'
        if i==chart_slots-1:
            prior=f'SUM(Y{first}:Y{row-1})' if i else '0'
            rest_label='Remaining categories' if i else 'All priced categories'
            name=f'IF($W$4>{chart_slots},"{rest_label}",{name})'
            value=f'IF($W$4>{chart_slots},SUM({col_range("G")})-{prior},{value})'
        ws[f'X{row}']='='+name
        ws[f'Y{row}']='='+value
        ws[f'Y{row}'].number_format = money
        row_values(cache, row, X=ranked[i][0], Y=ranked[i][1])
    for col in (*'IJKLMNOPQRSTUVWXYZ','AA','AB'):
        ws.column_dimensions[col].hidden=True


def chart_data(chart, sheet, label_col, value_col, first_row, labels, values):
    """Use live ranges and cache initial points for spreadsheet previewers."""
    last=first_row+len(values)-1
    chart.add_data(Reference(sheet,min_col=value_col,min_row=first_row,max_row=last))
    series=chart.series[0]
    label_ref=f"'{sheet.title}'!${label_col}${first_row}:${label_col}${last}"
    series.cat=AxDataSource(strRef=StrRef(f=label_ref,strCache=StrData(
        ptCount=len(labels),pt=[StrVal(idx=i,v=str(label)) for i,label in enumerate(labels) if label])))
    series.val.numRef.numCache=NumData(formatCode='#,##0.00',ptCount=len(values),
                                       pt=[NumVal(idx=i,v=value) for i,value in enumerate(values)])
    chart.legend=None
    chart.visible_cells_only=False
    chart.display_blanks='gap'
    chart.graphical_properties=GraphicalProperties(solidFill='FFFFFF',ln=LineProperties(noFill=True))
    return series


def category_bars(ws, categories, ranked, money):
    """Keep a category and its price readable even when a viewer hides chart axes."""
    write(ws, 'B16', 'Category', role='column_label', end='E16')
    write(ws, 'F16', 'Relative value', role='column_label', end='I16')
    write(ws, 'J16', 'Quoted price', role='column_label', end='K16')
    ws.row_dimensions[16].height = 23
    first = 17
    names, values = zip(*ranked)
    # The chart has equal-height categories, so the adjacent rows keep the
    # same height. Longer category names wrap without displacing an individual bar.
    name_lines = max(len(wrap(name, width=32)) for name in names)
    row_height = min(409, max(26, 16 * name_lines + 4))
    source = f"'{categories.title}'!"
    quiet_money = money.rsplit(';', 1)[0] + ';""'
    for i in range(len(ranked)):
        row = first + i
        category = f'{source}X{CATEGORY_START + i}'
        write(ws, f'B{row}', f'=IF({category}="","",{category})', end=f'E{row}')
        write(ws, f'J{row}', f'={source}Y{CATEGORY_START + i}', role='bold_number',
              end=f'K{row}', fmt=quiet_money)
        bar = write(ws, f'F{row}', f'=IFERROR(REPT("▮",ROUND(18*J{row}/MAX($J${first}:$J${first+len(ranked)-1}),0)),"")', end=f'I{row}')
        bar.font = Font(name='Calibri',size=12,color=PALETTE['teal'])
        ws.row_dimensions[row].height = row_height

    chart = BarChart()
    chart.type = 'bar'
    chart.grouping = 'clustered'
    chart.gapWidth = 84
    series = chart_data(chart, ws, 'B', 10, first, names, values)
    series.val.numRef.numCache.formatCode = money.split(';', 1)[0]
    series.graphicalProperties.solidFill = PALETTE['teal']
    series.graphicalProperties.line.noFill = True
    chart.x_axis.scaling.orientation = 'maxMin'
    chart.y_axis.crosses = 'max'
    chart.y_axis.scaling.min = 0
    for axis in (chart.x_axis, chart.y_axis):
        axis.delete = True
        axis.majorGridlines = None
        axis.tickLblPos = 'none'
    chart.layout = Layout(manualLayout=ManualLayout(
        layoutTarget='inner', xMode='edge', yMode='edge', x=0, y=0, w=1, h=1))
    chart.anchor = TwoCellAnchor(_from=AnchorMarker(col=5, row=first-1),
                                 to=AnchorMarker(col=9, row=first-1+len(ranked)))
    ws.add_chart(chart)


def draw_charts(ws, categories, ranked, mix, money):
    if not ranked and not any(mix):
        ws.row_dimensions.group(12, 29, hidden=True, outline_level=0)
        write(ws, 'B11', '=IF(B8>0,"Open Category Breakdown for the included prices.","No included costs to chart.")',
              role='sub', end='S11')
        ws.row_dimensions[11].height = 27
        return
    if ranked:
        category_bars(ws, categories, ranked, money)
    else:
        write(ws,'B19','No included items have a quoted price.',role='sub',end='K21')
    if not any(value>0 for value in mix):
        write(ws,'M19','No included direct costs to chart.',role='sub',end='S21')
        return
    # Protected readers may suppress drawings. These cells sit under the native
    # chart and use its live legend and proportions when drawings are unavailable.
    for i,(_,colour) in enumerate(COST_TYPES):
        row, key = 17+i*2, 25+i
        write(ws,f'M{row}',f'=IF(N{key}="","",N{key})',end=f'O{row}')
        bar=write(ws,f'P{row}',f'=REPT("▮",ROUND(18*S{key},0))',end=f'S{row}')
        bar.font=Font(name='Calibri',size=12,color=colour)
    donut=DoughnutChart()
    donut.holeSize=68
    donut.firstSliceAng=270
    series=chart_data(donut,ws,'N',17,25,[n if value>0 else '' for (n,_),value in zip(COST_TYPES,mix)],mix)
    for i,(_,colour) in enumerate(COST_TYPES):
        point=DataPoint(idx=i)
        point.graphicalProperties.solidFill=colour
        point.graphicalProperties.line.solidFill='FFFFFF'
        point.graphicalProperties.line.w=19050
        series.data_points.append(point)
    donut.anchor=TwoCellAnchor(_from=AnchorMarker(col=12,row=15),to=AnchorMarker(col=19,row=23))
    ws.add_chart(donut)


def project_notes(ws, project, first):
    content = str(project.get('notes') or '').strip()
    if not content:
        return first - 1
    write(ws, f'B{first}', 'Project notes', role='section', end=f'S{first}')
    ws.row_dimensions[first].height = 25
    row = first + 1
    for paragraph in content.splitlines():
        for chunk in wrap(paragraph, width=490, replace_whitespace=False, drop_whitespace=False) or ['']:
            write(ws, f'B{row}', chunk, end=f'S{row}', literal=True)
            ws.row_dimensions[row].height = max(20, 16 * ceil(len(chunk) / 120))
            row += 1
    return row - 1


def add_estimate_report(ws, categories, data, parents, total, money, preview, focus):
    project=data['project']
    currency=project.get('currency') or 'AUD'
    detail_cache = preview[DETAIL]
    groups = category_totals(parents, detail_cache)
    ranked = sorted(((name,amounts['G']) for name,amounts in groups.items() if amounts['G']>0),
                    key=lambda pair:-pair[1])
    if len(ranked)>MAX_BARS:
        ranked = ranked[:MAX_BARS-1]+[('Remaining categories',sum(v for _,v in ranked[MAX_BARS-1:]))]
    mix = [detail_cache[f'{col}{total}'] for col in ('AB','AC','J')]
    category_register(categories,parents,total,money,groups,ranked,preview,focus)
    page(ws,[2.5]+[10]*18+[2.5])
    ws.sheet_view.zoomScale=85
    ws.sheet_properties.tabColor='0B777A'
    detail=f"'{DETAIL}'!"
    write(ws,'B2','TEC FLOW   /   ESTIMATOR',role='brand',end='N2')
    write(ws,'O2','ESTIMATE SUMMARY',role='mast',end='S2')
    builders = read_builders(project)
    write(ws,'B3',project.get('name') or 'Estimate',role='title',end='S3' if builders else 'S4',literal=True)
    name_height=18*max(2,ceil(len(project.get('name') or '')/76))
    ws.row_dimensions[3].height=min(409, name_height)
    ws.row_dimensions[4].height=14
    if builders:
        label = 'Builder' if len(builders) == 1 else 'Builders'
        names = '  ·  '.join(builders)
        write(ws, 'B4', label, role='meta', end='C4')
        write(ws, 'D4', names, role='builder', end='S4', literal=True)
        ws.row_dimensions[4].height = min(409, 24 * max(1, len(wrap(names, width=95))))
    metadata=[currency]
    if project.get('submission_deadline'):
        deadline = str(project['submission_deadline'])
        try:
            saved_date = date.fromisoformat(deadline)
            deadline = f'{saved_date.day} {saved_date:%b %Y}'
        except ValueError:
            pass
        metadata.append('Submission due ' + deadline)
    write(ws,'B5','   ·   '.join(metadata),role='meta',end='S5',literal=True)
    ws.row_dimensions[5].height=min(120,19*max(1,ceil(sum(map(len,metadata))/120)))
    ws.row_dimensions[6].height=9
    for start,end,label,source,major in [('B','H','Included estimate','L',True),('J','M','Material cost','G',False),
                                         ('O','S','Labour cost','J',False)]:
        write(ws,start+'7',label,role='major_label' if major else 'kpi_label',end=end+'7')
        write(ws,start+'8',f'={detail}{source}{total}',role='major' if major else 'kpi',end=end+'9',fmt=money)
    ws.row_dimensions[7].height=25
    ws.row_dimensions[8].height=26
    ws.row_dimensions[9].height=17
    write(ws,'B10',f'=IF({detail}AL{total}>0,"Optional price","")',role='major_note',end='D10')
    quiet_money=money.rsplit(';',1)[0]+';""'
    write(ws,'E10',f'={detail}L{total+1}',role='major_note',end='H10',fmt=quiet_money)
    write(ws,'J10','Supply and installation materials',role='kpi_note',end='M10')
    write(ws,'O10',f'={detail}I{total}',role='kpi_note',end='S10',fmt='#,##0.00" labour hours"')
    ws.row_dimensions[10].height=25
    ws.row_dimensions[11].height=7
    ws.row_dimensions[12].height=7
    write(ws,'B13','Quoted value by category',role='section',end='K13')
    write(ws,'M13','Direct cost by type',role='section',end='S13')
    write(ws,'B14',f'Included items · {currency} · largest first',role='sub',end='K14',literal=True)
    write(ws,'M14','Before final mark-up and D&C',role='sub',end='S14')
    ws.row_dimensions[13].height=26
    ws.row_dimensions[14].height=20
    for i,((label,colour),col) in enumerate(zip(COST_TYPES,('AB','AC','J')),25):
        swatch=write(ws,f'M{i}',f'=IF(Q{i}>0,"●","")')
        swatch.font=Font(name='Calibri',size=14,color=colour)
        swatch.alignment=Alignment(horizontal='right',vertical='center')
        write(ws,f'N{i}',f'=IF(Q{i}>0,"{label}","")',end=f'P{i}')
        write(ws,f'Q{i}',f'={detail}{col}{total}',role='bold_number',end=f'R{i}',fmt=quiet_money)
        write(ws,f'S{i}',f'=IFERROR(Q{i}/$P$32,0)',role='number',fmt='0.0%;[Red](0.0%);""')
        ws.row_dimensions[i].height=22
    draw_charts(ws,categories,ranked,mix,money)

    write(ws,'B30','Estimate rates',role='section',end='H30')
    write(ws,'K30','Price calculation',role='section',end='S30')
    ws.row_dimensions[30].height=28
    write(ws,'B31','Blue values can be edited in this workbook.',role='sub',end='H31')
    write(ws,'K31','Included items only',role='sub',end='S31')
    rate_labels={'material_markup':'Material mark-up','labor_rate':'Labour rate / hour',
                 'labor_hours_markup':'Labour hour mark-up','overhead_markup':'Final mark-up','dc_factor':'D&C Factor'}
    for key,address in RATE_CELLS.items():
        row=ws[address].row
        write(ws,f'B{row}',rate_labels[key],role='label',end=f'E{row}')
        write(ws,address,float(project.get(key) or 0),role='input',end=f'H{row}',fmt=money if key=='labor_rate' else PERCENT)
        ws.row_dimensions[row].height=24
    ws[RATE_CELLS['dc_factor']].comment=Comment('Project-wide percentage applied after the final mark-up.','TEC Flow')
    rule=DataValidation(type='decimal',operator='greaterThanOrEqual',formula1=0,allow_blank=False,
                        showErrorMessage=True,error='Enter zero or a positive value.')
    ws.add_data_validation(rule)
    for key,address in RATE_CELLS.items():
        if key!='dc_factor':
            rule.add(address)
    factor=DataValidation(type='decimal',operator='between',formula1=0,formula2=100,allow_blank=False,
                          showErrorMessage=True,error='Use a percentage from 0% to 10,000%.')
    ws.add_data_validation(factor)
    factor.add(RATE_CELLS['dc_factor'])
    for row,label,formula in [(32,'Direct cost',f'{detail}K{total}'),
                              (33,'Final mark-up',f'{detail}V{total}-{detail}K{total}'),
                              (34,'D&C allowance',f'{detail}V{total}*F36'),(36,'Included estimate','B8')]:
        write(ws,f'K{row}',label,role='total_label' if row==36 else 'label',end=f'O{row}')
        write(ws,f'P{row}','='+formula,role='total' if row==36 else 'amount',fmt=money,end=f'S{row}')
    jump(ws,'B38',CATEGORIES,'H38')
    jump(ws,'K38',DETAIL,'S38')
    row=40
    if 'AREA SUMMARY' in ws.parent.sheetnames:
        for start,end,title in [('B','G','AREA SUMMARY'),('H','M','AREA ALLOCATIONS'),('N','S','STRUCTURED BREAKDOWN')]:
            cell=write(ws,start+'40',title.title(),role='nav',end=end+'40')
            link(cell,title)
        row+=2
    end=project_notes(ws,project,row)
    ws.print_area=f'A1:T{max(39,end)}'
    if end <= 52:
        ws.page_setup.fitToHeight = 1
    ws.parent.active=0
    cache = preview[SUMMARY]
    direct = detail_cache[f'K{total}']
    before_dc = detail_cache[f'V{total}']
    quoted = detail_cache[f'L{total}']
    cache.update(B8=quoted, J8=detail_cache[f'G{total}'], O8=mix[2],
                 B10='Optional price' if detail_cache[f'AL{total}'] else '',
                 E10=detail_cache[f'L{total+1}'], O10=detail_cache[f'I{total}'],
                 P32=direct, P33=before_dc-direct, P34=before_dc*float(project.get('dc_factor') or 0),
                 P36=quoted, B11='Open Category Breakdown for the included prices.' if quoted>0 else 'No included costs to chart.')
    for row, (name, amount) in enumerate(ranked, 17):
        row_values(cache,row,B=name,J=amount,F="▮"*int(18*amount/max(price for _,price in ranked)+.5))
    for row, ((label,_),amount) in enumerate(zip(COST_TYPES,mix),25):
        if any(mix):
            row_values(cache,17+(row-25)*2,M=label if amount>0 else '',P='▮'*int(18*amount/direct+.5) if direct else '')
        row_values(cache,row,M='●' if amount>0 else '',N=label if amount>0 else '',Q=amount,S=amount/direct if direct else 0)
