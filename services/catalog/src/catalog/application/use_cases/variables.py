from dataclasses import dataclass

from catalog.application.errors import (
    ApiNotFound,
    InvalidProxyRequest,
    UnresolvedVariable,
    VariableNotFound,
)
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.ports.outbound.secret_resolver import SecretResolver
from catalog.application.ports.outbound.variable_repository import VariableRepository
from catalog.domain.entities.variable import Variable
from catalog.domain.exceptions import InvalidVariable
from catalog.domain.services.placeholders import placeholders, substitute


class PutVariable:
    def __init__(
        self,
        apis: ApiRepository,
        variables: VariableRepository,
        globals_: GlobalEnvironmentRepository,
        secrets: SecretResolver,
    ) -> None:
        self._apis = apis
        self._variables = variables
        self._globals = globals_
        self._secrets = secrets

    def execute(
        self, api_slug: str | None, key: str, is_secret: bool, values: dict[str, str]
    ) -> Variable:
        if api_slug is not None and self._apis.get_by_slug(api_slug) is None:
            raise ApiNotFound(api_slug)
        var = Variable(key, is_secret, values, api_slug)
        known = {e.name for e in self._globals.list()}
        for env, value in var.values.items():
            if env not in known:
                raise InvalidVariable(f"Unknown environment '{env}'")
            if is_secret and (problem := self._secrets.validate(value)):
                raise InvalidVariable(f"Secret for '{env}': {problem}")
        self._variables.put(var)
        return var


class ListVariables:
    def __init__(self, apis: ApiRepository, variables: VariableRepository) -> None:
        self._apis = apis
        self._variables = variables

    def execute(self, api_slug: str | None) -> list[Variable]:
        if api_slug is not None and self._apis.get_by_slug(api_slug) is None:
            raise ApiNotFound(api_slug)
        return self._variables.list(api_slug)


class DeleteVariable:
    def __init__(self, variables: VariableRepository) -> None:
        self._variables = variables

    def execute(self, api_slug: str | None, key: str) -> None:
        if not self._variables.delete(api_slug, key):
            raise VariableNotFound(key)


@dataclass(frozen=True)
class Resolved:
    text: str
    secrets: tuple[str, ...] = ()  # resolved secret values: must be masked wherever shown


class ResolveVariables:
    """Fills `{{KEY}}` for one environment. An API variable wins over a global one."""

    def __init__(self, variables: VariableRepository, secrets: SecretResolver) -> None:
        self._variables = variables
        self._secrets = secrets

    def for_request(self, api_slug: str, environment: str, keys: list[str]) -> dict[str, str]:
        """Values for `{{KEY}}` typed by a *caller* (path, query, headers, body of a console request).

        Only plain variables: a secret may go to the base URL, which the owning team controls, but
        never into a field any consumer can fill, or they could send it wherever the API points.
        """
        if not keys:
            return {}
        by_key = self._index(api_slug)
        secret = [k for k in keys if k in by_key and by_key[k].is_secret]
        if secret:
            raise InvalidProxyRequest(
                "Secret variables can only be used in the environment base URL, not in a request: "
                + ", ".join(secret)
            )
        missing = [k for k in keys if not (k in by_key and by_key[k].values.get(environment))]
        if missing:
            raise UnresolvedVariable(missing, environment)
        return {k: by_key[k].values[environment] for k in keys}

    def _index(self, api_slug: str) -> dict[str, Variable]:
        by_key = {v.key: v for v in self._variables.list(None)}
        by_key.update({v.key: v for v in self._variables.list(api_slug)})
        return by_key

    def execute(self, api_slug: str, environment: str, template: str) -> Resolved:
        wanted = placeholders(template)
        if not wanted:
            return Resolved(template)
        by_key = self._index(api_slug)
        missing = [k for k in wanted if not (k in by_key and by_key[k].values.get(environment))]
        if missing:
            raise UnresolvedVariable(missing, environment)
        values: dict[str, str] = {}
        secret_values: list[str] = []
        for k in wanted:
            raw = by_key[k].values[environment]
            if by_key[k].is_secret:
                raw = self._secrets.resolve(raw)
                secret_values.append(raw)
            values[k] = raw
        return Resolved(substitute(template, values), tuple(secret_values))
