"""Suggest actual material and labour combinations for a catalog detail row."""
from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache
import re
import unicodedata

from .read_cache import catalog_read_cache
from .utils import clean_text


_FIELDS = ("description", "size", "uom", "unit_material", "labor_pricing",
           "unit_hours", "unit_labor_price", "labor_source", "short_name",
           "dedicated_component_id", "usage_count")


@lru_cache(maxsize=8192)
def _search_text(value):
    """Normalise common electrical punctuation for lookup, never for pricing identity."""
    text = unicodedata.normalize("NFKC", clean_text(value)).casefold()
    text = re.sub(r"(\d+)\s*c\s*(?:[&+]|and)\s*e(?:arth)?\b", r"\1ce", text)
    text = re.sub(r"\bu\s*/\s*v\b", "uv", text)
    text = re.sub(r"(?<=\d)\s*(?:mm)?\s*[×x*]\s*(?=\d)", "x", text)
    text = re.sub(r"(?<=\d)\s*mm(?:\^?2)?\b", "mm", text)
    text = re.sub(r"[^\w.]|_|(?<!\d)\.|\.(?!\d)", " ", text)
    return " ".join(text.split())


def _identity(values):
    # Keep the complete variant, including its basis and both original rates.
    # Ignore only formatting and the binary tail of an imported Excel number.
    description, size, uom, material, basis, hours, fixed = values[:7]
    numbers = tuple(format(v, ".15g") if v is not None else None for v in (material, hours, fixed))
    return (clean_text(description).casefold(), clean_text(size).casefold().replace("×", "x"),
            clean_text(uom).casefold(), basis, numbers)


class _Index(tuple):
    """Only tuples and scalar values are cached. Each response gets fresh dicts."""
    def __deepcopy__(self, memo):
        return self


@catalog_read_cache
def _component_suggestion_index(conn, library):
    products = {}
    linked = {}
    counts = Counter()
    aliases = defaultdict(set)
    for product in library:
        key = _identity(product)
        products[key] = product
        linked[product[-1]] = key

    # Collapse repeated source rows in SQL. A linked row contributes only
    # aliases and usage to the library entry, never stale prices or labour.
    rows = conn.execute("""
        SELECT c.description, COALESCE(c.size,''), COALESCE(c.uom,''), c.unit_material,
               c.labor_pricing, c.unit_hours, c.unit_labor_price,
               c.dedicated_component_id, c.item_no, COUNT(*)
        FROM catalog_components c JOIN catalog_items i ON i.id=c.catalog_item_id
        WHERE i.is_active=1 AND i.work_type<>'installation_only' AND c.is_supply_copy=0
        GROUP BY 1,2,3,4,5,6,7,8,9""")
    for row in rows:
        component_id, code, usage = row[-3:]
        if component_id is None:
            key = _identity(row)
            products.setdefault(key, tuple(row[:7]) + ("catalog", "", None))
        else:
            key = linked[component_id]
            aliases[key].add(_search_text(row[0]))
        if code:
            aliases[key].add(_search_text(code))
        counts[key] += usage

    records = []
    for key, product in products.items():
        description, size, uom = product[:3]
        names = aliases[key]
        names.update((_search_text(description), _search_text(product[-2])))
        names.discard("")
        # Keep fields separate so a partial word cannot straddle two aliases.
        text = " ".join((_search_text(description), _search_text(size), _search_text(uom)))
        records.append((product + (counts[key],), tuple(names), text + "\n" + "\n".join(names)))
    return _Index(records)


def search_suggestions(conn, query, limit=12):
    """Search active catalog rows and the shared library, including unused entries."""
    limit = max(0, min(50, int(limit)))
    query = clean_text(query)[:200]
    phrase = _search_text(query)
    if not limit or (query and not phrase):
        return []
    # Unused components may change without touching catalog_components or its
    # generation triggers. Include the small library snapshot in the cache key.
    library = tuple(map(tuple, conn.execute("""
        SELECT description,size,uom,unit_material,labor_pricing,unit_hours,
               unit_labor_price,labor_source,short_name,id FROM dedicated_components ORDER BY id""")))
    tokens = phrase.split()
    matches = []
    for values, names, text in _component_suggestion_index(conn, library):
        if not phrase:
            rank = 0
        elif phrase in names:
            rank = 4
        elif any(name.startswith(phrase) for name in names):
            rank = 3
        elif phrase in text:
            rank = 2
        elif all(token in text for token in tokens):
            rank = 1
        else:
            continue
        # Prefer an exact identity first, then shared suggestions. This keeps
        # frequently reused cables visible ahead of one-off assembly labels.
        component_id, usage = values[-2:]
        matches.append(((rank != 4, component_id is None, -rank, -usage), values))
    matches.sort(key=lambda hit: hit[0])
    return [dict(zip(_FIELDS, values)) for _, values in matches[:limit]]
