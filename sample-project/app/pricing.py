"""Pricing rules used by the cart module."""

TAX_RATE = 0.08


def discount_rate(code):
    """Return the fraction discounted for a promo code."""
    if code == "LAUNCH":
        return 0.2
    return 0.0
