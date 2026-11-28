"""Checkout flow built on the cart module."""

from app import cart


def checkout(cart):
    """Return the payable total for a cart."""
    return cart.calculate_total(cart)


def submit_order(cart):
    """Finalize a cart into an order."""
    total = checkout(cart)
    return {"status": "ok", "total": total}
