"""Cart totals — the hottest module in the sample project."""

from app import pricing


def apply_discount(cart):
    """Apply the promo-code discount to the cart total."""
    rate = pricing.discount_rate(cart.get("code"))
    return cart["total"] * (1 - rate)


def calculate_total(cart):
    """Sum the cart, apply the discount, then add tax."""
    discounted = apply_discount(cart)
    return discounted * (1 + pricing.TAX_RATE)
