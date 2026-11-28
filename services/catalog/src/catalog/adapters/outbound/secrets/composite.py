from catalog.application.errors import SecretUnavailable
from catalog.application.ports.outbound.secret_resolver import SecretResolver


class CompositeSecretResolver:
    """Dispatches by reference scheme (`env://`, `vault://`...) to the resolver that owns it."""

    def __init__(self, resolvers: dict[str, SecretResolver]) -> None:
        self._by_scheme = resolvers

    def _owner(self, ref: str) -> SecretResolver | None:
        scheme, sep, _ = ref.partition("://")
        return self._by_scheme.get(scheme + sep) if sep else None

    def validate(self, ref: str) -> str | None:
        owner = self._owner(ref)
        if owner is None:
            known = ", ".join(sorted(self._by_scheme))
            return f"unknown secret reference scheme; use one of: {known}"
        return owner.validate(ref)

    def resolve(self, ref: str) -> str:
        owner = self._owner(ref)
        if owner is None:
            raise SecretUnavailable("unknown secret reference scheme")
        return owner.resolve(ref)
