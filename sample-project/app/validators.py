"""Validation rules: a local hierarchy plus cross-module inheritance."""

from app.models import OrderRecord


class Validator:
    """Base validator; subclasses override check()."""

    def check(self, value):
        return True

    def validate(self, value):
        """Shared entry point that dispatches to check()."""
        if not self.check(value):
            raise ValueError("validation failed")
        return value


class CartValidator(Validator):
    """Cart payload validation using the inherited validate()."""

    def check(self, value):
        return "total" in value and value["total"] >= 0

    def validated_total(self, value):
        return self.validate(value)["total"]


class OrderValidator(OrderRecord):
    """Cross-module inheritance: an order that can validate itself."""

    def is_paid(self, payments):
        return self.to_dict()["total"] <= payments
