"""Data records for orders."""

class OrderRecord:
    """One finalized order with a stable identity."""

    def __init__(self, order_id, total):
        self.order_id = order_id
        self.total = total

    def to_dict(self):
        return {"order_id": self.order_id, "total": self.total}
