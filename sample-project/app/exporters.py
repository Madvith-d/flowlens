"""Render orders for display using shared helpers."""

import json

from app import utils
from app.models import OrderRecord


def export_order(order):
    """Render one order record as a JSON string."""
    record = OrderRecord(order["id"], order["total"])
    return json.dumps(record.to_dict())


def receipt(result, total):
    return utils.format_currency(total)
