"""The six customer-facing sheets of the connected tender workbook."""
from datetime import date
from math import ceil
from functools import lru_cache
from openpyxl.chart import DoughnutChart, Reference
from openpyxl.chart.series import DataPoint
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.hyperlink import Hyperlink
from openpyxl.worksheet.page import PageMargins

FOREST = '1E5631'
DARK = '153D27'
INK = '20362B'
MUTED = '56695D'
TINT = 'EDF5EF'
BLUE = '0B4FB3'
PAPER = 'FFFFFF'
PCT = '0.0%'
HOURS = '#,##0.00'
SHEETS = ('TOP SHEET', 'BID SUMMARY', 'CONEST TAKE OFF', 'INDIRECT LABOUR',
          'POST TENDER ADDITION', 'QUOTE SPECIFIC NOTE')
DETAIL = "'CONEST TAKE OFF'!"


def link(cell, sheet, address='A1'):
    cell.hyperlink = Hyperlink(ref=cell.coordinate, location=f"'{sheet}'!{address}", tooltip=f'Open {sheet.title()}')


@lru_cache(maxsize=None)
def _report_style(role):
    styles = {
        'title': (DARK, PAPER, True, 18), 'band': (FOREST, PAPER, True, 10),
        'heading': (TINT, FOREST, True, 10), 'total': (DARK, PAPER, True, 13),
        'figure': (TINT, DARK, True, 17), 'input': ('F0F5FB', BLUE, False, 11),
        'link': (PAPER, FOREST, True, 10), 'muted': (PAPER, MUTED, False, 10),
        'value': (PAPER, INK, False, 11),
    }
    bg, fg, bold, size = styles[role]
    font = Font(name='Calibri', size=size, color=fg, bold=bold,
                     underline='single' if role=='link' else None)
    fill = PatternFill('solid', fgColor=bg)
    align = Alignment(vertical='center', wrap_text=True, indent=1)
    border = Border(bottom=Side(style='hair', color='CEDBD1')) if role in ('heading','value','input','link') else Border()
    return font, fill, align, border


def put(ws, address, value=None, *, role='value', fmt=None, span=None, literal=False):
    if span:
        ws.merge_cells(f'{address}:{span}')
    cell = ws[address]
    cell.value = value
    if literal and value is not None:
        cell.data_type = 's'
    cell.font, cell.fill, cell.alignment, cell.border = _report_style(role)
    if fmt:
        cell.number_format = fmt
    return cell


def setup(ws, widths, wide=False):
    for col, width in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.sheet_view.showGridLines = False
    ws.print_options.horizontalCentered = True
    ws.sheet_view.zoomScale = 85
    ws.sheet_properties.tabColor = FOREST
    ws.sheet_format.defaultRowHeight = 20
    ws.page_setup.orientation = 'landscape' if wide else 'portrait'
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins = PageMargins(left=.32, right=.32, top=.36, bottom=.48, header=.15, footer=.2)
    ws.oddFooter.left.text = 'TEC Flow  |  &A'
    ws.oddFooter.right.text = '&P / &N'


def nav(ws, address, sheet, label=None, target='A1', span=None):
    cell = put(ws, address, label or sheet.title(), role='link', span=span)
    link(cell, sheet, target)


def mast(ws, end, caption):
    put(ws, 'A1', ws.title.title(), role='title', span=f'{end}1')
    ws.row_dimensions[1].height = 34
    put(ws, 'A2', caption, role='muted', span=f'{end}2')
    put(ws, 'A3', 'PROJECT', role='heading')
    put(ws, 'B3', 'JOB ID', role='heading')
    put(ws, 'C3', 'REPORT DATE', role='heading')
    put(ws, 'A4', "='TOP SHEET'!C5")
    put(ws, 'B4', "='TOP SHEET'!C4")
    put(ws, 'C4', "='TOP SHEET'!C6", fmt='d mmm yyyy')
    ws.row_dimensions[4].height = 32
    nav(ws, 'A5', 'TOP SHEET', '← Top sheet')


def validate(ws, ranges, kind='decimal', minimum=0, maximum=None):
    rule = DataValidation(type=kind, operator='between' if maximum is not None else 'greaterThanOrEqual',
                          formula1=minimum, formula2=maximum, allow_blank=True, showErrorMessage=True,
                          errorTitle='Check this value', error='Enter a number within the allowed range.')
    ws.add_data_validation(rule)
    for area in ranges.split():
        rule.add(area)


def headings(ws, row, labels):
    for i, name in enumerate(labels, 1):
        put(ws, f'{get_column_letter(i)}{row}', name, role='band')
    ws.row_dimensions[row].height = 31


def indirect_sheet(ws, money):
    setup(ws, [41,17,20,21,23,20])
    mast(ws, 'F', 'Supervision and non-productive labour')
    nav(ws, 'B5', 'BID SUMMARY', 'Bid summary', span='C5')
    headings(ws, 7, ['Description','% of direct hours','Allowed hours','Rate / hour','Amount ex GST','Override hours'])
    roles = ['Miscellaneous indirect labour','Project manager','Supervisor','General foreman','Foreman',
             'Site engineer','Project administration','Site meetings','Commissioning support','Handover']
    for r in range(8,30):
        put(ws, f'A{r}', roles[r-8] if r-8<len(roles) else None, role='input')
        put(ws, f'B{r}', 0, role='input', fmt=PCT)
        put(ws, f'C{r}', f'=IF(ISNUMBER(F{r}),F{r},B{r}*\'TOP SHEET\'!$C$17)', fmt=HOURS)
        put(ws, f'D{r}', "='TOP SHEET'!$C$16", role='input', fmt=money)
        put(ws, f'E{r}', f'=C{r}*D{r}', fmt=money)
        put(ws, f'F{r}', None, role='input', fmt=HOURS)
    put(ws,'A30','Total indirect labour',role='total',span='B30')
    put(ws,'C30','=SUM(C8:C29)',role='total',fmt=HOURS)
    put(ws,'E30','=SUM(E8:E29)',role='total',fmt=money)
    put(ws,'A32','Enter a share of direct hours or an override in hours. Rates start at the project labour rate.',
        role='muted',span='F32')
    ws.freeze_panes='B8'
    validate(ws,'B8:B29 D8:D29 F8:F29')
    ws.print_area='A1:F32'


def additions_sheet(ws, money):
    setup(ws,[48,47,20,16,22], True)
    mast(ws,'E','Scope changes, clarifications and agreed additions')
    nav(ws,'B5','BID SUMMARY','Bid summary')
    headings(ws,7,['Scope change','Clarification / allowance','Price ex GST','Include in bid?','Included amount'])
    rule=DataValidation(type='list',formula1='"Yes,No"',allow_blank=False,showErrorMessage=True)
    ws.add_data_validation(rule)
    rule.add('D8:D27')
    for r in range(8,28):
        for col in 'AB':
            put(ws,f'{col}{r}',None,role='input')
        put(ws,f'C{r}',None,role='input',fmt=money)
        put(ws,f'D{r}','No',role='input')
        put(ws,f'E{r}',f'=IF(D{r}="Yes",C{r},0)',fmt=money)
    put(ws,'A28','Included post-tender additions',role='total',span='D28')
    put(ws,'E28','=SUM(E8:E27)',fmt=money,role='total')
    put(ws,'A30','Enter the agreed amount before final mark-up and D&C. Choose Yes to include it in the tender.',
        role='muted',span='E30')
    ws.freeze_panes='C8'
    ws.print_area='A1:E30'


def notes_sheet(ws, data, parents):
    setup(ws,[41,30,28,28],True)
    mast(ws,'D','Project scope, clarifications and estimator notes')
    nav(ws,'B5','CONEST TAKE OFF','Takeoff detail')
    row=7
    for title, value in [('Scope of work',data['project'].get('scope_of_work')),
                         ('Project notes and clarifications',data['project'].get('notes'))]:
        put(ws,f'A{row}',title,role='band',span=f'D{row}')
        row+=1
        # Preserve long project notes across printable rows.
        for paragraph in str(value or '').splitlines() or ['']:
            for start in range(0,max(1,len(paragraph)),500):
                content=paragraph[start:start+500]
                put(ws,f'A{row}',content or None,role='input',span=f'D{row}',literal=True)
                ws.row_dimensions[row].height=max(24,16*ceil(len(content)/100))
                row+=1
        row+=1
    put(ws,f'A{row}','Item remarks',role='band',span=f'D{row}')
    for line,parent in parents:
        if line.get('notes'):
            row+=1
            put(ws,f'A{row}',f'={DETAIL}B{parent}',role='link')
            link(ws[f'A{row}'],'CONEST TAKE OFF',f'B{parent}')
            put(ws,f'B{row}',f'={DETAIL}N{parent}',span=f'D{row}')
            ws.row_dimensions[row].height=max(30,min(409,16*ceil(len(line['notes'])/65)))
    if not any(line.get('notes') for line,_ in parents):
        row+=1
        put(ws,f'A{row}','No item remarks recorded.',role='muted',span=f'D{row}')
    row+=2
    put(ws,f'A{row}','Additional quote notes / exclusions',role='band',span=f'D{row}')
    for r in range(row+1,row+5):
        put(ws,f'A{r}',None,role='input',span=f'D{r}')
    ws.print_area=f'A1:D{row+4}'


def bid_sheet(ws, data, parents, total, first, last, money):
    setup(ws,[43,17,18,17,19,15,23,20],True)
    mast(ws,'H','Cost breakdown by phase · amounts exclude GST')
    nav(ws,'B5','CONEST TAKE OFF','Takeoff detail',span='C5')
    nav(ws,'D5','INDIRECT LABOUR','Indirect labour',span='E5')
    nav(ws,'F5','POST TENDER ADDITION','Post-tender additions',span='H5')
    headings(ws,7,['Phase','Quotes','Material','Access hire / EWP','Subcontract','Labour hours','Phase price ex GST','Direct labour'])
    initial={}
    for line,parent in parents:
        name=line.get('category_key') or line.get('category_snapshot') or 'Other'
        parts=[name+' / Supply cost',name+' / Installation cost'] if name in ('Lighting','Emergency & Exit Lighting') else [name]
        for part in parts:
            label=part+(' [Optional cost]' if line.get('included_in_total') is False else '')
            initial.setdefault(label,parent)
    capacity=max(1,len(parents)*2)
    cats=f'{DETAIL}$A${first}:$A${last}'
    nums=f'{DETAIL}$B${first}:$B${last}'
    for i in range(capacity):
        r=8+i
        value=(f'=IFERROR(INDEX({cats},MATCH({i+1},{nums},0)),"")' if parents else None)
        put(ws,f'A{r}',value,role='value')
        # Store the target inside the hyperlink formula so regrouping or renaming
        # takeoff categories still navigates to the first current matching item.
        if parents:
            ws[f'I{r}']=value
            ws[f'A{r}']=f'=IF(I{r}="","",HYPERLINK("#\'CONEST TAKE OFF\'!A"&INDEX({DETAIL}$K${first}:$K${last},MATCH({i+1},{nums},0)),I{r}))'
            ws[f'A{r}'].font=Font(name='Calibri',color=FOREST,underline='single',size=11)
        def grouped(column):
            return f'SUMPRODUCT(--({cats}=$I{r}),{DETAIL}${column}${first}:${column}${last})'
        # Allocate the whole tender, including indirect work and selected additions,
        # by each included phase's quoted share. Consecutive rounded cumulative
        # shares reconcile exactly without producing a negative last phase.
        if parents:
            ws[f'J{r}'] = f'=IF(I{r}="",0,{grouped("F")})'
            ws[f'K{r}'] = f'=IFERROR(INDEX({DETAIL}$L${first}:$L${last},MATCH({i+1},{nums},0)),0)'
            ws[f'L{r}'] = f'=L{r-1}+J{r}*K{r}'
            share=f"'TOP SHEET'!$C$30*L{r}/{DETAIL}$L${total}"
            step="'TOP SHEET'!$J$33"
            ws[f'M{r}'] = f'=IFERROR(IF({step}>0,ROUND(({share})/{step},0)*{step},ROUND({share},2)),0)'
        specs={'B':grouped('H'),'C':grouped('C')+f'-B{r}-D{r}-E{r}','D':grouped('I'),
               'E':grouped('J'),'F':grouped('D'),'G':f'IF(K{r}=1,M{r}-M{r-1},J{r})','H':grouped('E')}
        for col,formula in specs.items():
            put(ws,f'{col}{r}',f'=IF($I{r}="","",{formula})' if parents else None,
                fmt=HOURS if col=='F' else money)
        ws.row_dimensions[r].height=31 if i<len(initial) else 20
    for col in 'IJKLM':
        ws.column_dimensions[col].hidden=True
    if capacity>max(1,len(initial)):
        ws.row_dimensions.group(8+max(1,len(initial)),7+capacity,hidden=True)
    extra=8+capacity
    for r,label,base in [(extra,'Indirect labour',"'INDIRECT LABOUR'!E30"),
                          (extra+1,'Post-tender additions',"'POST TENDER ADDITION'!E28")]:
        put(ws,f'A{r}',label,role='link')
        link(ws[f'A{r}'], 'INDIRECT LABOUR' if r==extra else 'POST TENDER ADDITION')
        put(ws,f'G{r}',f"=IF({DETAIL}L{total}=0,{base}*(1+'TOP SHEET'!$F$7)*(1+'TOP SHEET'!$B$29),0)" ,fmt=money)
    put(ws,f'A{extra+2}','Tender rounding adjustment')
    put(ws,f'G{extra+2}',f"=IF({DETAIL}L{total}=0,'TOP SHEET'!C30-('TOP SHEET'!C27+'TOP SHEET'!C28),0)",fmt=money)
    for r in range(extra,extra+3):
        ws[f'G{r}'].comment=Comment('When takeoff has an included value, this amount is distributed across included phase prices. Otherwise it appears here.', 'TEC Flow')
    r=extra+3
    put(ws,f'A{r}','Included tender total',role='total')
    for col,formula in {'B':f'{DETAIL}AE{total}','C':f'{DETAIL}G{total}-B{r}-D{r}-E{r}',
                        'D':f'{DETAIL}AF{total}','E':f'{DETAIL}AG{total}','F':f'{DETAIL}I{total}',
                        'G':f'SUMPRODUCT(K8:K{extra-1},G8:G{extra-1})+SUM(G{extra}:G{extra+2})','H':f'{DETAIL}J{total}'}.items():
        put(ws,f'{col}{r}','='+formula,role='total',fmt=HOURS if col=='F' else money)
    put(ws,f'A{r+1}','Optional total · excluded',role='heading')
    put(ws,f'G{r+1}',f'={DETAIL}L{total+1}',role='heading',fmt=money)
    put(ws,f'A{r+3}','Included phase prices share indirect labour, agreed additions and tender rounding. Optional phases carry their own price. Expand grouped rows to see additional phases.',
        role='muted',span=f'H{r+3}')
    ws.row_dimensions[r+3].height=32
    ws.freeze_panes='B8'
    ws.print_title_rows='7:7'
    ws.print_area=f'A1:H{r+3}'
    return r


def top_sheet(ws,data,money,total,bid_row):
    p=data['project']
    setup(ws,[2,31,18,15,2.5,18,10,9,2.5,18,10,9])
    put(ws,'B2','TEC FLOW',role='title',span='D2')
    put(ws,'F2','Tender summary',role='title',span='L2')
    ws.row_dimensions[2].height=36
    for r,label,val in [(4,'Job ID',p.get('job_number') or p.get('id')), (5,'Project',p.get('name','')),
                        (6,'Report date',date.today())]:
        put(ws,f'B{r}',label,role='heading')
        put(ws,f'C{r}',val,role='input',span=f'D{r}',literal=(r==5 or isinstance(val,str)),
            fmt='d mmm yyyy' if r==6 else None)
    builders=p.get('builders') or []
    client=', '.join(builders) if builders else p.get('client','')
    if client:
        put(ws,'B3',client,role='muted',span='D3',literal=True)
    ws.row_dimensions[5].height=38
    for addr,label,entry,val in [('F4','Currency','J4',p.get('currency') or 'AUD'),
                                 ('F5','Hours / person / day','J5',p.get('hours_per_day',8)),
                                 ('F6','Crew size','J6',p.get('crew_size',2))]:
        put(ws,addr,label,role='heading',span='H'+addr[1:])
        put(ws,entry,val,role='input',span='L'+entry[1:],literal=entry=='J4')
    put(ws,'B7','Final mark-up',role='heading',span='D7')
    put(ws,'F7',p.get('overhead_markup',0),role='input',fmt=PCT)
    put(ws,'J7','D&C Factor',role='heading')
    put(ws,'K7','=B29',role='link',fmt=PCT,span='L7')
    link(ws['K7'],'TOP SHEET','B29')
    for a,t,end in [('F9','TENDER SUMMARY','L9'),
                    ('B15','LABOUR','D15'),('B19','COST SUMMARY','D19'),('F19','COST BREAKDOWN','L19'),
                    ('B26','TENDER PRICE','D26')]:
        put(ws,a,t,role='band',span=end)
    for address,label in [('B9','MARK-UP RATES'),('C9','Rate'),('D9','Amount')]:
        put(ws,address,label,role='band')
    for r,label,rate in [(10,'Supplier quotes','=C11'),(11,'Material',p.get('material_markup',0)),
                         (12,'Access hire / EWP','=C11'),(13,'Subcontractors','=C11'),
                         (14,'Labour hours mark-up',p.get('labor_hours_markup',0))]:
        put(ws,f'B{r}',label)
        put(ws,f'C{r}',rate,role='input',fmt=PCT)
    for r, priced, raw in [(10,'C20','AL'),(11,'C22','AM'),(12,'C25','AN'),(13,'C21','AO')]:
        put(ws,f'D{r}',f'={priced}-{DETAIL}{raw}{total}',fmt=money)
    put(ws,'D14',f'=(C17-{DETAIL}AP{total})*C16',fmt=money)
    for r in [10,12,13]:
        ws[f'C{r}'].comment=Comment('Starts at the project material mark-up. Enter a separate rate for this workbook if required.','TEC Flow')
    br="'BID SUMMARY'!"
    for r,label,formula in [(16,'Average labour rate / hour',p.get('labor_rate',0)),(17,'Direct labour hours',f'={br}F{bid_row}')]:
        put(ws,f'B{r}',label)
        put(ws,f'C{r}',formula,role='input' if r==16 else 'value',fmt=money if r==16 else HOURS)
    for a,t,end in [('F10','LUMP SUM · EX GST','H10'),('J10','LUMP SUM · INCL. GST','L10'),
                    ('F15','PRIME COST BEFORE D&C','H15'),('J15','DIRECT LABOUR HOURS','L15')]:
        put(ws,a,t,role='heading',span=end)
    for a,v,end,fmt in [('F11','=C30','H12',money),('J11','=C32','L12',money),
                         ('F16','=C27','H17',money),('J16','=C17','L17',HOURS)]:
        put(ws,a,v,role='figure',span=end,fmt=fmt)
    brmap={20:('Supplier quotes','B'),21:('Subcontractors','E'),22:('Material','C'),23:('Direct labour','H'),
           24:('Indirect labour',None),25:('Access hire / EWP','D')}
    for r,(t,col) in brmap.items():
        put(ws,f'B{r}',t)
        put(ws,f'C{r}',f'={br}{col}{bid_row}' if col else "='INDIRECT LABOUR'!E30",fmt=money)
        put(ws,f'D{r}',f'=IFERROR(C{r}/$C$30,0)',fmt=PCT)
    # Existing per-item final mark-up exemptions are embedded in the pre-D&C takeoff.
    # Workbook-only indirect labour and included additions follow the project rates.
    vals=[(27,'Prime cost incl. final mark-up','=SUM(C20:C25)+C34+C35'),(28,'D&C allowance','=C27*B29'),
          (30,'Total lump sum ex GST','=IF(J33>0,ROUND((C27+C28)/J33,0)*J33,ROUND(C27+C28,2))'),
          (31,'GST','=ROUND(C30*J34,2)'),(32,'Total lump sum incl. GST','=C30+C31'),
          (34,'Post-tender additions', "='POST TENDER ADDITION'!E28"),
          (35,'Final mark-up amount',f'={DETAIL}V{total}-{DETAIL}K{total}+(C24+C34)*F7'),
          (36,'Optional costs · excluded',f'={DETAIL}L{total+1}')]
    for r,label,formula in vals:
        role='total' if r in (30,32) else 'value'
        put(ws,f'B{r}',label,role=role)
        put(ws,f'C{r}',formula,role=role,fmt=money)
    factor = put(ws,'B29',p.get('dc_factor',0),role='input',fmt=PCT)
    factor.alignment = Alignment(horizontal='left', vertical='center', indent=1)
    put(ws,'C29','D&C Factor',role='heading')
    ws['B29'].comment=Comment('Applied after the final mark-up, before tender rounding and GST.','TEC Flow')
    for r,label,val,fmt in [(33,'Round ex GST to nearest ($)',0,'0.00'),(34,'GST rate',.10,PCT)]:
        put(ws,f'F{r}',label,role='heading',span=f'H{r}')
        put(ws,f'J{r}',val,role='input',fmt=fmt,span=f'L{r}')
    put(ws,'F35','Use 0 for cents, or 10 for a tender rounded to the nearest $10.',role='muted',span='L36')
    ws.row_dimensions[30].height=26
    ws.row_dimensions[32].height=28
    chart=DoughnutChart()
    chart.add_data(Reference(ws,min_col=3,min_row=20,max_row=25))
    chart.set_categories(Reference(ws,min_col=2,min_row=20,max_row=25))
    chart.legend.position='r'
    chart.height=8.0
    chart.width=14.1
    chart.holeSize=54
    for i,color in enumerate(['25593B','65A07A','ADCDB2','397C69','B48249','85ABBB']):
        point=DataPoint(idx=i)
        point.graphicalProperties.solidFill=color
        chart.series[0].data_points.append(point)
    ws.add_chart(chart,'F20')
    put(ws,'B38','WORKBOOK',role='band',span='L38')
    destinations=[('B39','D39',SHEETS[1]),('F39','H39',SHEETS[2]),('J39','L39',SHEETS[3]),
                  ('B40','D40',SHEETS[4]),('F40','H40',SHEETS[5])]
    if 'AREA SUMMARY' in ws.parent.sheetnames:
        destinations.extend([('J40','L40','AREA SUMMARY'),('B41','D41','AREA ALLOCATIONS'),('F41','H41','STRUCTURED BREAKDOWN')])
    for a,end,title in destinations:
        nav(ws,a,title,span=end)
    put(ws,'B43','Blue text marks editable inputs. Linked values update when quantities, rates or allowances change.',
        role='muted',span='L43')
    validate(ws,'C10:C14 F7 B29',maximum=100)
    validate(ws,'C16 J33 J34')
    validate(ws,'J5',minimum=.01,maximum=24)
    validate(ws,'J6',kind='whole',minimum=1,maximum=5000)
    ws.print_area='A1:L43'
    ws.page_setup.fitToHeight=1


def add_tender_report(wb,data,parents,total,first,last,money):
    overview=wb['COST ESTIMATE']
    detail=wb[SHEETS[2]]
    for idx,title in enumerate(SHEETS):
        if title not in wb.sheetnames:
            wb.create_sheet(title,idx)
    # Move the calculation sheet behind the printable report and area sheets.
    wb.move_sheet(overview,offset=len(wb.sheetnames)-1-wb.index(overview))
    wb.move_sheet(detail,offset=2-wb.index(detail))
    overview.sheet_state='hidden'
    for i,(_,parent) in enumerate(parents):
        for row in (first+2*i,first+2*i+1):
            detail[f'K{row}']=parent
            detail[f'L{row}']=f'=P{parent}'
        # Find the current (possibly renamed) category in the bid register.
        cell=detail[f'AK{parent}']
        helper=f'A{first+2*i}'
        bid_range=f"'BID SUMMARY'!$I$8:$I${7+len(parents)*2}"
        # MATCH with exact text equality also works for literal ? and * in phase names.
        cell.value=f'=HYPERLINK("#\'BID SUMMARY\'!A"&(7+SUMPRODUCT(--({bid_range}={helper}),ROW({bid_range})-7)),"Bid phase")'
        cell.font=Font(name='Calibri',color=FOREST,underline='single')
    detail['AK5']='Bid phase'
    detail.column_dimensions['AK'].width=16
    detail['A2']='Blue text marks inputs. Edit takeoff quantities or unit rates below. Enter supplier quotes, access hire and subcontract costs in their own per-unit columns. Optional items carry a separate price.'
    detail['A2'].alignment=Alignment(wrap_text=True,vertical='center',indent=1)
    indirect_sheet(wb[SHEETS[3]],money)
    additions_sheet(wb[SHEETS[4]],money)
    notes_sheet(wb[SHEETS[5]],data,parents)
    bid_row=bid_sheet(wb[SHEETS[1]],data,parents,total,first,last,money)
    top_sheet(wb[SHEETS[0]],data,money,total,bid_row)
    for dest,src in {'B2':'C5','C5':'C11','C6':'F7','C7':'J4','F5':'C16','F6':'J5','F7':'C14','I5':'J6'}.items():
        overview[dest]=f"='TOP SHEET'!{src}"
    wb.active=0
