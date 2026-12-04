"""Compare estimate-only fitting prices using the existing quantities and mark-ups."""
import json
import math


BASE_FIELDS = {'supply': 'supply_material', 'material': 'total_material',
               'quoted': 'quoted_total', 'supply_quoted': 'supply_quoted'}


def prices(value):
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, dict):
        raise ValueError('Alternative supply prices must be numbered options.')
    for slot, price in value.items():
        if not isinstance(slot, str) or not slot.isascii() or not slot.isdecimal() or slot.startswith('0'):
            raise ValueError('Choose a valid alternative number.')
        if price is not None and (type(price) not in (int, float) or not 0 <= price <= 1e12 or not math.isfinite(price)):
            raise ValueError('Enter a finite, non-negative alternative supply price.')
    return value


def encode_prices(value):
    return json.dumps(prices(value), separators=(',', ':'))


def initialize(conn):
    if 'alternative_supply_costs' not in {row[1] for row in conn.execute('PRAGMA table_info(project_lines)')}:
        conn.execute("ALTER TABLE project_lines ADD COLUMN alternative_supply_costs TEXT NOT NULL DEFAULT '{}'")


def price_line(line, fitting_material, material_rate, quote_factor):
    options = prices(line.get('alternative_supply_costs', {}))
    line['alternative_supply_costs'] = options
    line['alternative_totals'] = {}
    if not options or not line['has_supply_allowance']:
        return
    for slot, unit_price in options.items():
        if unit_price is None:
            continue
        # Editing supply/unit overrides the primary fitting's price and material factor.
        # Separately priced copies and other installation components keep their own prices.
        delta = line['supply_quantity'] * unit_price * (1 + material_rate) - fitting_material
        quoted_delta = delta * quote_factor
        line['alternative_totals'][slot] = {
            'supply': line['supply_material'] + delta,
            'material': line['total_material'] + delta,
            'quoted': line['quoted_total'] + quoted_delta,
            'supply_quoted': line['supply_quoted'] + quoted_delta,
        }


def comparison(lines, base_fields=BASE_FIELDS):
    """Each numbered option uses original rates for items without a price in that slot."""
    original = dict.fromkeys(BASE_FIELDS, 0.)
    changes = {}
    for line in lines:
        for key, field in base_fields.items():
            original[key] += line.get(field, 0.)
        for slot, amounts in line.get('alternative_totals', {}).items():
            delta = changes.setdefault(slot, dict.fromkeys(BASE_FIELDS, 0.))
            for key, field in base_fields.items():
                delta[key] += amounts[key] - line[field]
    alternatives = {slot: {k: original[k] + delta[k] for k in BASE_FIELDS}
                    for slot, delta in sorted(changes.items(), key=lambda pair: (len(pair[0]), pair[0]))}
    return {**original, 'alternative_totals': alternatives}
