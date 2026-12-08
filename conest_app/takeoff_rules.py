"""Reusable keyword mappings and estimate quantity policies."""
import math
import re
from collections import defaultdict

from .takeoff_import import number, unit_kind, words
from .utils import clean_text

SCOPES = ('any','lighting','emergency','controls','power','communications','distribution','containment','submains','demolition','existing','other')
MODES = ('item','group','linear','suspended','track','route','allowance')
TRIGGERS = ('general','emergency','dali')
ALLOWED_CHECKS = ('','phase','rating','new_board')


def rule(keywords, target='', *, scope, mode='item', catalog=None, note='', hold='', trigger='', check='', allow_unit=False, enabled=True):
    return dict(keywords=keywords.split('|') if keywords else [], target=target, scope=scope, mode=mode,
                catalog=catalog, note=note, hold=hold, trigger=trigger, check=check, allow_unit=allow_unit, enabled=enabled)


def initial_rules():
    light = dict(scope='lighting')
    emerg = dict(scope='emergency')
    controls = dict(scope='controls')
    power = dict(scope='power')
    rules = [
        rule('Surface batten','SM LED BATTEN with 3m cable',catalog=620,**light),
        rule('Suspended CAN','SUS CAN LIGHT DALI with 3m Cable',**light),
        rule('Recessed Downlight','LED recessed downlight with 3m cable',**light),
        rule('Linear Profile','REC LINEAR PROFILE / STRIP LIGHT',mode='linear',**light),
        rule('Pendant','SUSPENDED PENDANT LIGHT + TPS-5m',**light),
        rule('Wall Sconce','Wall Sconce + TPS-5m',**light),
        rule('Suspended Pendant Small','Small PENDANT Light with 5m cable',**light),
        rule('Suspended Pendant Large','Large PENDANT Light with 5m cable',**light),
        rule('Adjustable Downlight','LED recessed downlight with 3m cable',**light),
        rule('Suspended Linear Profile','Suspended linear extrusion- with Driver-1m',mode='suspended',**light),
        rule('Surface Spotlight','SPOTLIGHT SM',**light),
        rule('Recessed Track','REC TRACK- 18.1m',mode='track',note='Check bends and tees for each track run.',**light),
        rule('Track Spotlight','TRACK MOUNTED FITTING',**light),
        rule('Emergency batten','Emergency Diffused Batten + TPS',**emerg),
        rule('Surface emergency light','SURFACE EMERGENCY SPITFIRE & TPS-10m',**emerg),
        rule('Recessed emergency light','RECESSED EMERGENCY SPITFIRE & TPS-10m',**emerg),
        rule('Exit sign','EXIT SIGN WITH 10m CABLE',**emerg),
        rule('','LIGHTING FEEDS + TPS-20m',mode='allowance',trigger='general',note='Enter the general lighting feed quantity.',**light),
        rule('','Emergency Lighting Subcircuits- FEED',mode='allowance',trigger='emergency',note='Enter the emergency lighting feed quantity.',**emerg),
        rule('LCP','LCP- KNX ABB SENSOR SWITCH',**controls),
        rule('360 Motion Detector|359 Motion Detector','360 MOTION SENSORS C-BUS',**controls),
        rule('SW_Light Switch','ONE WAY SWITCH- 4 GANG',**controls),
        rule('LCP Dynalight|LCP Dynalite','DYNALITE ANTUMBRA PANEL & CABLING',**controls),
        rule('','control system Programming (Light Point)',mode='allowance',trigger='dali',note='Enter the DALI programming point quantity.',**light),
        rule('20A 1PH ISOLATOR|20A single phase isolator|Hardwire 20A|20A connection','ISOLATOR- 1PHASE- 20A with conduit, cable & CB',check='phase',**power),
        rule('DGPO','DGPO-10A with 5m cable',mode='group',check='rating',**power),
        rule('SGPO','SM LED BATTEN with 3m cable',mode='group',check='rating',hold='Setup assigns a lighting batten to SGPO. Choose the correct outlet assembly.',**power),
        rule('Floor box','FLOOR BOX 2 SECTOR titan',catalog=4028,note='Confirm floor-box type and configuration.',**power),
        rule('Double data outlet','DDO cable-2*20m',catalog=3985,scope='communications'),
        rule('DB|Distribution board','Distribution Board Installation',catalog=3649,scope='distribution',check='new_board',note='Confirm board supply price and accessories.'),
        rule('Comms rack|Communications rack','COMMS RACK 45U',catalog=4188,scope='communications',note='Check the required rack size, including 24U / 45U.'),
    ]
    for spec, catalog, target in (
        ('4 x 1C 300 mm2 + E XLPE/PVC',4053,'4c- 300mm Submain Cable +E-120mm XLPE'),
        ('1 x 2C 25 mm2 + E XLPE/PVC',4250,''), ('4 x 1C 50 mm2 + E XLPE/PVC',4174,''),
        ('2 x 1C 50 mm2 + E XLPE/PVC',4251,''), ('2 x 1C 70 mm2 + E XLPE/PVC',4252,''),
        ('1 x 4C 10 mm2 + E XLPE/PVC',1502,''), ('4 x 1C 95 mm2 + E XLPE/PVC',4188,'')):
        rules.append(rule(spec,target,catalog=catalog,mode='route',scope='submains',
            hold='Setup also assigns CAT-004188 to a comms rack. Verify the cable catalog item.' if catalog==4188 else '',
            note='Verify the single-core arrangement and earth size against the mapped cable assembly.' if catalog==4053 else ''))
    return rules


def validate(raw):
    if not isinstance(raw,dict):
        raise ValueError('Enter a mapping.')
    scope, mode, trigger = raw.get('scope'),raw.get('mode'),raw.get('trigger') or ''
    keywords, catalog = raw.get('keywords'), raw.get('catalog')
    if scope not in SCOPES or mode not in MODES or raw.get('check','') not in ALLOWED_CHECKS:
        raise ValueError('Choose a valid mapping scope, quantity method and source check.')
    if not isinstance(keywords,list) or len(keywords)>30 or any(not isinstance(k,str) or len(k)>250 for k in keywords):
        raise ValueError('Enter up to 30 keyword alternatives, one per line.')
    keywords = list(dict.fromkeys(clean_text(k) for k in keywords if words(k)))
    if mode=='allowance' and trigger not in TRIGGERS or mode!='allowance' and not keywords:
        raise ValueError('Enter a keyword or choose an allowance trigger.')
    target = clean_text(raw.get('target'))
    if catalog is not None and (type(catalog) is not int or catalog<1 or catalog>2**53-1):
        raise ValueError('Choose a valid catalog ID.')
    if not catalog and not target or len(target)>500:
        raise ValueError('Choose a catalog item or enter its exact name.')
    note, hold = clean_text(raw.get('note')),clean_text(raw.get('hold'))
    if len(note)>800 or len(hold)>500:
        raise ValueError('The mapping note or review reason is too long.')
    return dict(keywords=keywords,target=target,catalog=catalog,scope=scope,mode=mode,note=note,hold=hold,
                trigger=trigger if mode=='allowance' else '',check=raw.get('check',''),
                enabled=raw.get('enabled',True) is True,allow_unit=raw.get('allow_unit',False) is True)


def catalog_index(conn):
    by_id, by_name = {},defaultdict(list)
    for row in conn.execute('SELECT id,name,base_uom,category FROM catalog_items WHERE is_active=1'):
        item = dict(row)
        by_id[item['id']] = item
        by_name[words(item['name'])].append(item)
    return by_id, by_name


def resolve_target(r, index):
    by_id, by_name = index
    if r['catalog']:
        item = by_id.get(r['catalog'])
        if not item:
            return None, f"CAT-{r['catalog']:06d} is unavailable"
        if r['target'] and words(r['target']) != words(item['name']):
            return None, f"CAT-{r['catalog']:06d} has a different catalog name. Verify the target."
        return item, ''
    found = by_name.get(words(r['target']),[])
    if len(found)==1:
        return found[0], ''
    return None, 'Choose a catalog ID for this name' if found else 'Catalog name not found'


def _terms(value):
    # Cable schedules use both '4 × 1C 50 mm²' and '4x1C50mm2'.
    text = re.sub(r'(?<=\d)\s*[x×]\s*(?=\d)', ' x ', clean_text(value), flags=re.I)
    text = re.sub(r'(\d+c)(?=\d)', r'\1 ', text, flags=re.I)
    return re.sub(r'\b(\d+)\s+(a|mm2|mm|ph)\b',r'\1\2',words(text)).split()


def ranked_matches(row, rules):
    fields = [row['ref'],row['description'],row['supplier']]
    fields = [_terms(v) for v in fields]
    tokens = set(t for field in fields for t in field)
    candidates = []
    for r in rules:
        if not r['enabled'] or r['mode']=='allowance' or r['scope'] not in ('any',row['scope']):
            continue
        if row['scope'] in ('existing','demolition') and r['scope']=='any':
            continue
        best = None
        for key in r['keywords']:
            term = _terms(key)
            if not term or not set(term)<=tokens:
                continue
            if r['mode']=='route' and term != fields[1]:
                continue
            score = (len(term),term in fields,r['scope']==row['scope'])
            if best is None or score > best:
                best = score
        if best is not None:
            candidates.append((best,r))
    return sorted(candidates,key=lambda pair:pair[0],reverse=True)


def choose_match(candidates, selected=None):
    if selected is not None:
        for _, candidate in candidates:
            if candidate.get('id') == selected:
                return candidate, ''
    if not candidates:
        return None, 'No matching keyword'
    high = max(score for score,_ in candidates)
    winners = [r for score,r in candidates if score==high]
    first = winners[0]
    semantics = ('catalog','target','mode','note','hold','check','allow_unit')
    if any(any(r[k]!=first[k] for k in semantics) for r in winners[1:]):
        return None,'Several mappings match. Choose one for this item.'
    return first,''


def matches(row, rules, selected=None):
    return choose_match(ranked_matches(row,rules),selected)


def _source_check(row, r, item):
    text = words(f"{row['ref']} {row['description']}")
    if r['check']=='phase' and (not re.search(r'\b(?:1\s*ph(?:ase)?|single phase)\b',text) or 'phase tbc' in text):
        return 'Confirm the phase and connection type before applying the isolator mapping'
    if r['check']=='new_board' and re.search(r'\b(?:retain|modify|modified|modification|demolish|remove)\b',text):
        return 'Existing board works need a specific mapping'
    if r['check']=='rating':
        amps = lambda value:set(re.findall(r'\b(\d+)\s*a\b',words(value)))
        source, target = amps(text), amps(item['name'])
        if source and target and source != target:
            return 'Outlet current rating differs from the catalog item'
    return ''


def quantities(row, r, item):
    qty, length, runs = row['quantity'],row['length'],row['runs']
    source, target = unit_kind(row['unit']),unit_kind(item['base_uom'] or 'EA')
    if qty is None or row['issue']:
        return {},row['issue'] or 'Enter a measured quantity'
    if qty<=0:
        return {},'Zero quantity'
    check = _source_check(row,r,item)
    if check:
        return {},check
    if r['mode']=='route' and source!='m':
        return {},'Enter the measured cable route length in metres'
    if r['mode'] not in ('linear','suspended','track'):
        if source!=target and not r['allow_unit']:
            return {},f"Check units ({row['unit']} → {item['base_uom'] or 'EA'})"
        return dict(quantity=qty,length=None,per_metre=False,warning=''),''
    if source not in ('m','ea') or target not in ('m','ea'):
        return {},'Check the count or metre unit for this linear item'
    warning = ''
    if source=='ea':
        runs = qty
        if not runs.is_integer():
            return {},'Enter a whole number of runs'
        if target=='m' and not length:
            return {},'Enter the length per run'
    elif runs:
        if not runs.is_integer():
            return {},'Enter a whole number of runs'
        average = qty/runs
        if length and not math.isclose(qty,length*runs,rel_tol=1e-5,abs_tol=0.01):
            return {},'Run length × run count differs from total metres'
        if not length:
            length, warning = average, 'Average length from total metres ÷ run count. Check individual runs.'
    elif target=='ea':
        if not length or not math.isclose(qty/length,round(qty/length),abs_tol=0.001) or round(qty/length)<1:
            return {},'Enter the run count to convert total metres to assemblies'
        runs = round(qty/length)
    if target=='m':
        result = qty if source=='m' else qty*length
    else:
        result = runs
    return dict(quantity=result,length=length,per_metre=target=='m',warning=warning),''
