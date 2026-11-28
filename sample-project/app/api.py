"""Request handling layer tying the app together."""

from app import exporters, orders
from app.validators import CartValidator


def handle_order(cart):
    """Validate a cart, submit it, and render the result."""
    validator = CartValidator()
    total = validator.validated_total(cart)
    result = orders.submit_order(cart)
    return {"receipt": exporters.receipt(result, total), "total": total}
