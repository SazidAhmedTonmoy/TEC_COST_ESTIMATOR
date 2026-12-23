"""Match price identities, never infer a gauge from the price or parent assembly."""
from __future__ import annotations

from collections.abc import Mapping
from functools import lru_cache
import re
import unicodedata

from .utils import clean_text


SEEDS = (
    dict(short_name="2C Dali- 1mm", description="450/750V TPS FLAT CU CABLE 2C", size="1mm", uom="M"),
    dict(short_name="2C&E-2.5mm", description="450/750V TPS FLAT CU CABLE 2C&E", size="2.5mm", uom="M"),
    dict(short_name="Cable Ties-188mm", description="BLACK U/V STANDARD CABLE TIES", size="188mm", uom="EA"),
    dict(short_name="MUSHROOM HEAD", description="MUSHROOM HEAD NYLON NAIL IN ANCHOR", size="6.5X75MM", uom="EA"),
)


@lru_cache(maxsize=256)
def _unit(value):
    unit = clean_text(value).casefold().rstrip(".")
    if unit in {"m", "mtr", "mtrs", "lm", "lin m", "metre", "metres", "meter", "meters"}:
        return "m"
    if unit in {"ea", "each", "no", "nos", "nr", "pc", "pcs", "piece", "pieces", "item", "items", "unit", "units"}:
        return "ea"
    return unit


def compatible_unit(actual, expected):
    """Only unit synonyms are interchangeable. Do not convert packs, rolls or sets."""
    return bool(_unit(actual)) and _unit(actual) == _unit(expected)


@lru_cache(maxsize=8192)
def _text(value):
    return unicodedata.normalize("NFKC", clean_text(value)).casefold().replace("×", "x")


# Keep decimal points and the earth conductor significant. The compact names
# below are whole labels, never substring matches inside an assembly name.
@lru_cache(maxsize=8192)
def _compact(text):
    # Never join adjacent numeric tokens: 18-8 or 18 8 is not 188.
    text = re.sub(r"(?<=\d)[\s_()\[\];:–—-]+(?=\d)", "!", text)
    text = re.sub(r"[\s_()\[\];:–—-]+", "", text)
    text = re.sub(r"(?<=\d),(?=\d)", ".", text)
    text = text.replace("u/v", "uv").replace("2c+e", "2c&e")
    return text.replace("2c&earth", "2c&e").replace("2candearth", "2c&e")


_NAMES = {_compact(_text(seed["description"])): i for i, seed in enumerate(SEEDS)}
_NAMES.update({"2cdali": 0, "2c&e": 1, "cableties": 2, "mushroomhead": 3})
_DIMENSIONS = (
    re.compile(r"1(?:\.0+)?(?:mm(?:\^?2)?|sq\.?mm)?"),
    re.compile(r"2\.50*(?:mm(?:\^?2)?|sq\.?mm)?"),
    re.compile(r"188(?:\.0+)?(?:mm)?"),
    re.compile(r"[ø⌀]?6\.50*(?:mm)?[x*]75(?:\.0+)?(?:mm)?"),
)
_SIZE_IN_CODE = re.compile(r"[ø⌀]?\d+(?:\.\d+)?(?:(?:mm)?[x*]\d+(?:\.\d+)?)?mm(?:\^?2)?")


@lru_cache(maxsize=8192)
def _seed_label(text):
    """Return the seed index and whether its size was embedded in the label."""
    label = _compact(text)
    if label in _NAMES:
        return _NAMES[label], False
    for name, index in _NAMES.items():
        if label.startswith(name) and _DIMENSIONS[index].fullmatch(label[len(name):]):
            return index, True
        if label.endswith(name) and _DIMENSIONS[index].fullmatch(label[:-len(name)]):
            return index, True
    return None, False


@lru_cache(maxsize=8192)
def _seed_match(description, size, code):
    index, embedded = _seed_label(description or code)
    if index is None:
        return None
    # A few older CONEST sheets put a dimension in the item number column.
    # Plain part numbers are never dimensions, even if the digits happen to fit.
    sizes = [_compact(size)] if size else []
    compact_code = _compact(code)
    if _SIZE_IN_CODE.fullmatch(compact_code):
        sizes.append(compact_code)
    code_index, code_embedded = _seed_label(code)
    if code_index is not None and code_index != index:
        return None
    if not (sizes or embedded or code_embedded):
        return None
    if all(_DIMENSIONS[index].fullmatch(s) for s in sizes):
        return index
    return None


@lru_cache(maxsize=2048)
def _size_key(size):
    """Normalise unit spacing in a custom size without discarding dimensions."""
    size = re.sub(r"(?<=\d)\s+(?=mm\b|mm2\b)", "", size)
    return re.sub(r"\s*x\s*(?=\d)", "x", size)


def match_component(row, library) -> int | None:
    """Return a unique compatible library ID, or None for uncertain matches."""
    if not isinstance(row, dict):
        row = dict(row)
    description = _text(row.get("description"))
    size = _text(row.get("size"))
    code = _text(row.get("short_name") or row.get("item_no"))
    seed = _seed_match(description, size, code)
    found = set()
    for entry in library.values() if isinstance(library, Mapping) else library:
        if not compatible_unit(row.get("uom"), entry["uom"]):
            continue
        label = _text(entry["description"])
        short = _text(entry["short_name"])
        dimension = _text(entry["size"])
        index = _NAMES.get(_compact(label))
        if index is not None and _DIMENSIONS[index].fullmatch(_compact(dimension)):
            matches = seed == index
        else:
            # New user-defined products require an exact identity. Never apply
            # a fuzzy catalogue search score to a shared price change.
            same_size = _size_key(size) == _size_key(dimension)
            matches = bool(description and description == label and same_size)
            if short and (description or code) == short and (not size or same_size):
                matches = True
        if matches:
            found.add(int(entry["id"]))
    return next(iter(found)) if len(found) == 1 else None
