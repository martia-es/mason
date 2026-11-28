from typing import Protocol


class SecretResolver(Protocol):
    def validate(self, ref: str) -> str | None:
        """Error message if `ref` is not a resolvable reference format, else None."""
        ...

    def resolve(self, ref: str) -> str:
        """Value for `ref`. Raises SecretUnavailable if it cannot be resolved."""
        ...
