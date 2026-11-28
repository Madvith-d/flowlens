"""Sample entrypoint: the top of the call graph."""

from app import api
from app.service import Service


def main(argv=None):
    service = Service()
    if service.authenticate("token"):
        return api.handle_order({"code": "LAUNCH", "total": 100})
    return None
