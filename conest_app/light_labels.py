"""Display labels for quoted luminaires. Original supplier text stays intact."""
import re


# More specific names go first. Do not infer the luminaire from a project tag.
_TYPES = [
    ('Exit sign', r'exit(?:s| sign(?:age)?s?| lights?)?|running man'),
    ('Emergency light', r'emergency(?: lights?)?|spitfire|twin spot'),
    ('Strip light', r'(?:led |light )?strips?(?: light(?:ing|s)?)?|tape light(?:ing|s)?|led tape'),
    ('Track light', r'track(?: lighting| lights?| spots?| spotlights?| heads?| mounted)?'),
    ('Downlight', r'down ?lights?|downlighters?'),
    ('Troffer', r'troffers?'),
    ('Batten', r'battens?'),
    ('High bay', r'high ?bays?'),
    ('Low bay', r'low ?bays?'),
    ('Floodlight', r'flood ?lights?|floods?'),
    ('Spotlight', r'spot ?lights?'),
    ('Wall light', r'wall (?:mounted )?(?:lights?|lamps?|sconces?|washers?|packs?)|sconces?'),
    ('Bollard', r'bollards?'),
    ('Step light', r'step ?lights?|stair ?lights?'),
    ('Uplight', r'up ?lights?|in ?ground lights?'),
    ('Street light', r'street ?lights?|roadway lights?'),
    ('Oyster light', r'oysters?'),
    ('Panel light', r'(?:led |light )?panels?(?: lights?)?'),
    ('Linear', r'linear|(?:led |light )?extrusions?'),
    ('Pendant', r'pendants?|chandeliers?'),
    ('Ceiling light', r'ceiling lights?'),
    ('Tube light', r'(?:led |fluorescent )?tube ?lights?|led tubes?'),
]
_TYPES = [(label, re.compile(r'\b(?:' + pattern + r')\b')) for label, pattern in _TYPES]


def detect_type(name):
    text = re.sub(r'[^a-z0-9]+', ' ', (name or '').casefold())
    return next((label for label, pattern in _TYPES if pattern.search(text)), '')


def normalize_symbols(values):
    """Validate manual aliases without restricting users to recognised prefixes."""
    if not isinstance(values, list):
        raise ValueError('Enter the drawing symbols as a list.')
    result = []
    seen = set()
    for raw in values:
        if not isinstance(raw, str) or not raw.isprintable():
            raise ValueError('Each drawing symbol must be plain text.')
        tag = ' '.join(raw.upper().split())
        if not re.fullmatch(r'[A-Z0-9][A-Z0-9 ._/+\-]{0,39}', tag):
            raise ValueError('Use 1–40 characters per drawing symbol, starting with a letter or number. '
                             'Use letters, numbers, spaces or . _ / + -')
        if tag not in seen:
            seen.add(tag)
            result.append(tag)
        if len(result) > 100:
            raise ValueError('Enter up to 100 different drawing symbols for one light.')
    return result


# Recognise project references at the start of a description, in a Type field,
# or after an explicit label. Never harvest arbitrary supplier model numbers.
_LABEL = re.compile(r'\b(?:type|symbols?|tags?|ref(?:erence)?s?)\b\s*[:.#\-]?\s*', re.I)
_BRACKET = re.compile(r'[\[(]([^()\[\]]+)[\])]\s*$')
_TAG = re.compile(r'([A-Z]{1,5})(?:[-_]?\d{1,3}(?:\.\d{1,2})?[A-Z]{0,2})?(?!\w)', re.I)
_SEPARATOR = re.compile(r'[\s,;:/&|+\-–—]+')
_PREFIXES = set('A B BL BT C CL D DL DLX E EL EM EX F FL H HB L LA LB LC LD LE LED LF LL LN LP '
                'LS LT LX M MDN ML MLN P PD PL R RL S SL SP ST T TL TR U UL W WL X'.split())
_SPEC_PREFIXES = set('IP IK CRI CCT DALI RGB GU MR PAR COB SMD LM AC DC HZ W K V MFL CAT SKU DRV'.split())
_LAMP_BASES = {'GU10', 'GU5.3', 'MR16', 'MR11', 'E12', 'E14', 'E26', 'E27', 'E40',
               'B15', 'B22', 'B22D', 'G4', 'G9', 'G13', 'T5', 'T8', 'T12', 'R7S',
               'L70', 'L80', 'L90', 'B50'}


def _read_tags(text, labelled=False):
    """Yield a leading sequence of tags and the end of each tag in the source."""
    pos = 0
    while pos < len(text):
        label = _LABEL.match(text, pos) if pos == 0 else None
        if label:
            labelled, pos = True, label.end()
        if text[pos:pos+1] in ('[', '('):
            pos += 1
        match = _TAG.match(text, pos)
        if not match:
            break
        value, prefix = match[0].upper(), match[1].upper()
        if prefix == value:
            if not labelled or prefix not in _PREFIXES or prefix == 'LED':
                break
        elif not labelled and (prefix not in _PREFIXES or re.search(r'[-_]\d{3}', value)):
            # A leading product number such as DL-100 is not a drawing reference.
            break
        if value in _LAMP_BASES or prefix in _SPEC_PREFIXES:
            break
        if re.search(r'\d(?:MM|V|W|K|LM|HZ)$', value):
            break
        pos = match.end()
        if text[pos:pos+1] in (']', ')'):
            pos += 1
        sep = _SEPARATOR.match(text, pos)
        if sep:
            pos = sep.end()
        yield value, pos
        if not sep:
            break


def detect_symbols(name, type_code=''):
    """Return ordered, unique drawing references, preferring the supplier Type."""
    text = (name or '').strip()
    tags = [tag for tag, _ in _read_tags((type_code or '').strip(), True)]
    tags.extend(tag for tag, _ in _read_tags(text))
    for match in _LABEL.finditer(text):
        tags.extend(tag for tag, _ in _read_tags(text[match.end():], True))
    bracket = _BRACKET.search(text)
    if bracket:
        tags.extend(tag for tag, _ in _read_tags(bracket[1]))
    return list(dict.fromkeys(tags))[:100]


# Menus from unconfigured supplier product forms. Keep any actual selected
# finish, following specification fields and model dimensions in the title.
_FIELD = (r'(?:(?:cord|canopy|body|cable|led|colour|color) (?:colou?r|length|temperature)|'
          r'powder coat|driver|finish|dimming|colou?r)')
_MENU = re.compile(
    rf'\b{_FIELD}\s*:?\s*\(\s*select one\s*\).*?'
    rf'(?=\s+(?:{_FIELD}|\w+)\s*:|\s+\d+(?:\.\d+)?\s*(?:mm|lm|w|v)\b|'
    r'\s+(?:IP|IK|CRI)\d+\b|[;|\r\n]|$)', re.I)


def clean_name(name, symbols):
    text = ' '.join((name or '').split())
    known = {s.upper() for s in symbols}
    start = 0
    for tag, end in _read_tags(text, True):
        if tag not in known:
            break
        start = end
    base = text[start:] or text
    # The same supplier may put the drawing reference after the description.
    # Only strip a suffix made entirely of known tags, never a product spec.
    bracket = marker = _BRACKET.search(base)
    for label in _LABEL.finditer(base):
        if not bracket or label.end() == bracket.start():
            marker = label
    if marker and marker.start():
        suffix = base[marker.start():]
        for tag, end in _read_tags(suffix, True):
            if tag not in known:
                break
            if end == len(suffix):
                base = base[:marker.start()].rstrip(' |,;:-–—') or base
    if 'select one' not in base.casefold():
        return base
    title = _MENU.sub(' ', base)
    title = re.sub(r'(?<!\S)\*+(?=\S)', '', title)
    return ' '.join(title.split()).strip(' |;') or base


def is_clutter(name):
    """Only flag obvious standalone commercial or power items for filtering."""
    text = ' '.join((name or '').casefold().split())
    if not text:
        return True
    if re.match(r'^(?:freight|shipping|delivery|handling|postage|discount|surcharge|'
                r'payment terms|terms (?:&|and) conditions|please note|notes?(?=\s*:)|'
                r'(?:sub ?total|grand total|total|gst)(?=\s*(?:$|[:$\d]|ex|inc|gst|amount|due)))\b', text):
        return True
    return bool(re.search(r'\b(?:gpos?|power ?points?|socket outlets?|data outlets?)\b', text)
                and not detect_type(text) and not re.search(r'\b(?:lights?|lighting|luminaire|driver)\b', text))
