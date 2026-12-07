"""Read the source schedules. Preserve drawing references, source rows and units."""
import hashlib
import math
import re
import unicodedata
from collections import Counter
from io import BytesIO
from pathlib import PurePosixPath
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from .utils import clean_text, stable_hash


def words(value):
    value = unicodedata.normalize('NFKC', clean_text(value)).casefold().replace('×', 'x')
    return ' '.join(re.findall(r'[^\W_]+', value, re.UNICODE))


def unit_kind(value):
    unit = words(value)
    if unit in ('m', 'mtr', 'mtrs', 'lin m', 'lm', 'metre', 'metres', 'meter', 'meters'):
        return 'm'
    if unit in ('ea', 'each', 'no', 'nos', 'nr', 'pc', 'pcs', 'unit', 'units', 'set', 'sets', 'item', 'items'):
        return 'ea'
    return unit


def number(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        n = float(str(value).replace(',', '').strip())
    except (TypeError, ValueError, OverflowError):
        return None
    return n if math.isfinite(n) and 0 <= n <= 1e10 else None


def file_label(name):
    stem = PurePosixPath(name).stem
    label = re.sub(r'^(?:.*?[ ._-])?take[ _-]*offs?(?=[ ._-]|$)[ _.-]*', '', stem.replace('_', ' '), flags=re.I)
    return label.strip(' -_.') or stem


def _header(cells):
    names = [words(c) for c in cells]
    def col(*options):
        return next((i for i, n in enumerate(names) if n in options), None)
    cable = col('cable specification', 'cable description')
    length = next((i for i, n in enumerate(names) if n.startswith('length m')), None)
    if cable is not None and length is not None and 'destination' in names and 'source' in names:
        return dict(ref=col('cable no', 'cable number'), desc=cable, qty=length, src=col('source'), dest=col('destination'),
                    breaker=col('breaker size a'), note=col('note', 'notes'), cable=True, areas={})
    qty = col('total', 'total quantity', 'total qty', 'quantity', 'qty')
    desc = col('description', 'description size', 'item description')
    unit = col('unit', 'uom')
    if qty is None or desc is None or unit is None:
        return None
    supplier = next((i for i,n in enumerate(names) if 'supplier' in n or 'manufacturer' in n), None)
    areas = {i:clean_text(cells[i]) for i in range((supplier if supplier is not None and supplier < qty else desc)+1, qty)
             if names[i] and names[i] not in ('class type','ref','reference','unit','uom','length m','run length m','runs','run count')}
    return dict(ref=col('ref', 'reference', 'tag'), desc=desc, qty=qty, unit=unit, sn=col('s n','sn','item no'),
                supplier=supplier, note=col('comment','remarks','note','notes'), areas=areas,
                run_length=col('run length m', 'length per run m'), runs=col('runs','run count','number of runs'))


def _discipline(context):
    text = words(context)
    for term, scope in [('existing reference','existing'), ('retain','existing'), ('existing wireless','existing'),
                        ('demolition','demolition'), ('removal','demolition'), ('emergency','emergency'),
                        ('lighting control','controls'), ('submain','submains'), ('distribution','distribution'),
                        ('conduit','containment'), ('cable tray','containment'), ('pits','containment'),
                        ('lighting','lighting'), ('communication','communications'), ('comms','communications'),
                        ('data','communications'), ('power','power')]:
        if term in text:
            return scope
    return 'other'


def _run_length(ref, desc):
    dimension = r'(?<![.\d])(\d+(?:\.\d+)?)\s*(?:m|mtr|metres?|meters?)(?=\b|_)'
    ref_lengths = re.findall(dimension,ref,re.I)
    if ref_lengths:
        return number(ref_lengths[0]) if len(ref_lengths)==1 else None
    labelled = re.search(r'\b(?:run length|length per run|fitting length)\s*[:=]?\s*'+dimension,desc,re.I)
    if labelled:
        return number(labelled[1])
    if re.search(r'\b(?:cable|lead|flex|tail|drop|height|spacing)\b',desc,re.I):
        return None
    lengths = re.findall(dimension,desc,re.I)
    return number(lengths[0]) if len(lengths)==1 else None


def _value(cached, formulas, index, row_num, resolving=()):
    if index is None or index >= len(cached):
        return None
    value = cached[index]
    if value is not None:
        return value
    formula = formulas[index] if index < len(formulas) else None
    if not isinstance(formula, str) or not formula.startswith('='):
        return None
    # Exporters can omit formula caches. Evaluate only a literal or a same-row SUM.
    literal = number(formula[1:])
    if literal is not None:
        return literal
    match = re.fullmatch(r'=SUM\(\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)\)', formula, re.I)
    if match and all(int(match[i]) == row_num for i in (2,4)) and index not in resolving:
        from openpyxl.utils import column_index_from_string
        lo, hi = (column_index_from_string(match[i])-1 for i in (1,3))
        if 0 <= lo <= hi < len(cached) and len(resolving) < 4:
            values = [_value(cached, formulas, i, row_num, (*resolving, index)) for i in range(lo, hi+1)]
            if all(v is None or number(v) is not None for v in values) and any(number(v) is not None for v in values):
                return sum(number(v) or 0 for v in values)
    return 'Uncalculated'


def _read_sheet(sheet, formula_sheet, label):
    header, group, section = None, '', ''
    rows = []
    if sheet.max_row and sheet.max_row > 25000 or sheet.max_column and sheet.max_column > 512:
        raise ValueError(f'{sheet.title} exceeds the supported schedule dimensions.')
    for rn, (cells, formulas) in enumerate(zip(sheet.values, formula_sheet.values), 1):
        if rn > 25000:
            raise ValueError(f'{sheet.title} exceeds 25,000 rows.')
        if not any(c is not None for c in cells) and not any(c is not None for c in formulas):
            continue
        new_header = _header(cells)
        if new_header:
            header, group = new_header, ''
            continue
        if not header:
            continue
        def val(key):
            return _value(cells, formulas, header.get(key), rn)
        def txt(key):
            return clean_text(val(key))[:1500]
        ref, desc = txt('ref'), txt('desc')
        if header.get('cable'):
            src, dest = txt('src'), txt('dest')
            if not (src and dest and (ref or desc)):
                continue
            unit, scope, route = 'm', 'submains', f'{src} → {dest}'
        else:
            if not desc and not ref:
                # Section headings precede repeated table headers in the containment workbook.
                title = clean_text(cells[1]) if len(cells)>1 else ''
                if title and words(title) not in ('comments','comment') and not title.isnumeric():
                    section = title
                continue
            unit, route = txt('unit'), ''
            if not unit and not ref or words(desc) in ('total','grand total','subtotal') or words(ref) in ('total','grand total','subtotal'):
                continue
            if header.get('sn') is not None and not (txt('sn') or ref or unit):
                continue
            if cells[0] and header.get('sn') != 0 and 0 not in (header.get('ref'), header.get('desc')):
                group = clean_text(cells[0])
            if words(section).startswith('conduit') and number(desc) is not None:
                desc = f'{desc} mm conduit'
            scope = next((s for s in map(_discipline, (section,group,sheet.title,label)) if s != 'other'),'other')
        areas = {name: _value(cells, formulas, i, rn) for i,name in header['areas'].items()}
        areas = {key:clean_text(value) for key,value in areas.items() if value is not None}
        raw = val('qty')
        quantity = number(raw)
        if raw is None and areas and all(number(v) is not None for v in areas.values()):
            quantity = sum(number(v) for v in areas.values())
        reason = ''
        if quantity == 0 and areas and all(number(v) is None for v in areas.values()):
            quantity, reason = None, 'Location quantities are unmeasured'
        if any(words(v) in ('tbc','tbd','unmeasured','uncalculated','ref','n a error') for v in areas.values()):
            quantity, reason = None, 'A location quantity needs confirmation'
        rows.append(dict(sheet=sheet.title,row=rn,ref=ref,description=desc,section=group or section or label,
                         scope=scope,quantity=quantity,raw_quantity=clean_text(raw),unit=unit,locations=areas,
                         supplier=txt('supplier'),route=route,breaker=txt('breaker'),note=txt('note'),
                         length=number(val('run_length')) or _run_length(ref, desc),runs=number(val('runs')),issue=reason))
    return rows


def _identity(row):
    # Distinct routes may share a cable number. Repeated entries on a single sheet are legitimate.
    if row['route']:
        return ('route',words(row['ref']),words(row['route']))
    ref = words(row['ref'])
    if ref:
        ref = re.sub(r' new$', '', ref)
        return ('ref', row['scope'], ref)
    return ('description',words(row['section']),words(row['description']))


def parse_workbook(filename, data):
    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException
    filename = clean_text(filename.replace('\\','/').rsplit('/',1)[-1])[:240]
    if not filename.lower().endswith('.xlsx'):
        raise ValueError('Choose an .xlsx takeoff workbook.')
    if not data or len(data) > 20*1024*1024:
        raise ValueError(f'{filename} must be a non-empty workbook under 20 MB.')
    label = file_label(filename)
    try:
        with ZipFile(BytesIO(data)) as z:
            info = z.infolist()
            if len(info)>5000 or sum(i.file_size for i in info)>80*1024*1024:
                raise ValueError('This workbook exceeds the supported import size.')
        books = []
        try:
            for cached in (True, False):
                books.append(load_workbook(BytesIO(data),read_only=True,data_only=cached,keep_links=False))
            if len(books[0].sheetnames)>100:
                raise ValueError('This workbook exceeds 100 sheets.')
            sheets = sorted(books[0], key=lambda s: words(s.title).replace(' ','') not in ('takeoffs','takeoff'))
            rows, seen, overlaps = [], {}, 0
            for sheet in sheets:
                if sheet.sheet_state != 'visible' or words(sheet.title) in ('note','notes'):
                    continue
                counts = Counter()
                for row in _read_sheet(sheet, books[1][sheet.title], label):
                    identity = _identity(row)
                    counts[identity] += 1
                    key = stable_hash([identity,counts[identity]])
                    if key in seen:
                        primary = seen[key]
                        # A consolidated sheet and a detail sheet can disagree. Show both sources for review.
                        if primary['quantity'] != row['quantity'] or unit_kind(primary['unit']) != unit_kind(row['unit']):
                            primary['issue'] = f"Conflicting quantity in {row['sheet']} row {row['row']} ({row['raw_quantity']} {row['unit']})"
                        overlaps += 1
                        continue
                    row['key'] = key
                    seen[key] = row
                    rows.append(row)
                    if len(rows)>5000:
                        raise ValueError('A workbook can contain up to 5,000 takeoff items.')
        finally:
            for book in books:
                book.close()
    except (BadZipFile, InvalidFileException, KeyError, EOFError, ParseError, OSError, IndexError) as exc:
        raise ValueError(f'Cannot read {filename}. Open and resave it as .xlsx.') from exc
    if not rows:
        raise ValueError(f'{filename} contains no recognised takeoff rows. Check the reference/description, total and unit headers, or the submain route headers.')
    return dict(filename=filename,label=label,checksum=hashlib.sha256(data).hexdigest(),rows=rows,overlaps=overlaps)
