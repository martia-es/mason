from catalog.application.errors import ApiNotFound, EnvironmentInUse, EnvironmentNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.environment_repository import EnvironmentRepository
from catalog.application.ports.outbound.global_environment_repository import (
    GlobalEnvironmentRepository,
)
from catalog.application.ports.outbound.secret_resolver import SecretResolver
from catalog.application.ports.outbound.variable_repository import VariableRepository
from catalog.domain.entities.environment import Environment
from catalog.domain.entities.global_environment import GlobalEnvironment
from catalog.domain.exceptions import InvalidEnvironment


class PutEnvironment:
    def __init__(
        self,
        apis: ApiRepository,
        envs: EnvironmentRepository,
        secrets: SecretResolver,
        globals_: GlobalEnvironmentRepository,
    ) -> None:
        self._apis = apis
        self._envs = envs
        self._secrets = secrets
        self._globals = globals_

    def execute(
        self, slug: str, name: str, base_url: str, credentials: dict[str, str]
    ) -> Environment:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        env = Environment(slug, name, base_url, credentials)
        for scheme, ref in env.credentials.items():
            problem = self._secrets.validate(ref)
            if problem:
                raise InvalidEnvironment(f"Credential for '{scheme}': {problem}")
        self._globals.ensure(name)  # an unknown name is adopted as a global environment (open)
        self._envs.put(env)
        return env


class ListEnvironments:
    def __init__(self, apis: ApiRepository, envs: EnvironmentRepository) -> None:
        self._apis = apis
        self._envs = envs

    def execute(self, slug: str) -> list[Environment]:
        if self._apis.get_by_slug(slug) is None:
            raise ApiNotFound(slug)
        return self._envs.list(slug)


class DeleteEnvironment:
    def __init__(self, envs: EnvironmentRepository) -> None:
        self._envs = envs

    def execute(self, slug: str, name: str) -> None:
        if not self._envs.delete(slug, name):
            raise EnvironmentNotFound(f"{slug}/{name}")


class PutGlobalEnvironment:
    def __init__(self, globals_: GlobalEnvironmentRepository) -> None:
        self._globals = globals_

    def execute(
        self,
        name: str,
        description: str,
        console_rule: str,
        requires_published: bool = False,
        requires_deployed_in: str | None = None,
        allows_example_sets: bool = False,
    ) -> GlobalEnvironment:
        env = GlobalEnvironment(
            name,
            description,
            console_rule,  # type: ignore[arg-type]
            requires_published,
            requires_deployed_in,
            allows_example_sets,
        )
        self._globals.put(env)
        return env


class ListGlobalEnvironments:
    def __init__(self, globals_: GlobalEnvironmentRepository) -> None:
        self._globals = globals_

    def execute(self) -> list[GlobalEnvironment]:
        return self._globals.list()


class DeleteGlobalEnvironment:
    """Refuses while any API is linked to the environment."""

    def __init__(
        self,
        globals_: GlobalEnvironmentRepository,
        envs: EnvironmentRepository,
        variables: VariableRepository,
    ) -> None:
        self._globals = globals_
        self._envs = envs
        self._variables = variables

    def execute(self, name: str) -> None:
        if self._globals.get(name) is None:
            raise EnvironmentNotFound(name)
        linked = self._envs.count_by_name(name)
        if linked:
            raise EnvironmentInUse(name, linked)
        self._variables.drop_environment(name)
        self._globals.delete(name)
