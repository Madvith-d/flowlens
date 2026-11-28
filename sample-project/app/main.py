"""Sample entrypoint: orders plus a service call."""

from app import orders
from app.service import Service


def main(argv=None):
    service = Service()
    if service.authenticate("token"):
        return orders.submit_order({"code": "LAUNCH", "total": 100})
    return None
