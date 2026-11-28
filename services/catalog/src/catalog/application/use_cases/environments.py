from catalog.application.errors import ApiNotFound, EnvironmentNotFound
from catalog.application.ports.outbound.api_repository import ApiRepository
from catalog.application.ports.outbound.environment_repository import EnvironmentRepository
from catalog.application.ports.outbound.secret_resolver import SecretResolver
from catalog.domain.entities.environment import Environment
from catalog.domain.exceptions import InvalidEnvironment


class PutEnvironment:
    def __init__(
        self, apis: ApiRepository, envs: EnvironmentRepository, secrets: SecretResolver
    ) -> None:
        self._apis = apis
        self._envs = envs
        self._secrets = secrets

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
