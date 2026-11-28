"""Small formatting helpers shared across modules."""


def format_currency(amount):
    return f"${amount:,.2f}"


def load_strategy(name):
    """Dynamic dispatch a static resolver cannot see (unresolved on purpose)."""
    registry = {}
    handler = registry.get(name)
    return handler()
