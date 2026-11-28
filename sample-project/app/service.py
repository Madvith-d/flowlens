"""A small class hierarchy: base service and an authenticated service."""

import json


class Base:
    """Shared service behaviour."""

    def ping(self):
        return 1


class Service(Base):
    """Concrete service used by main()."""

    def run(self, argv=None):
        def inner():
            return json.dumps({"argv": argv})

        return inner()

    def authenticate(self, token):
        return self.ping() and bool(token)
