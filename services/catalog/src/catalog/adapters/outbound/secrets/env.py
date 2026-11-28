import os
import re
from collections.abc import Mapping

from catalog.application.errors import SecretUnavailable

PREFIX = "env://"
ALLOWED_VAR = re.compile(r"^MASON_SECRET_[A-Z0-9_]{1,100}$")


class EnvSecretResolver:
    """`env://MASON_SECRET_X` reads the server's environment variable MASON_SECRET_X.

    Only variables with the MASON_SECRET_ prefix can be referenced, so an environment definition
    can never point at unrelated server secrets (DATABASE_URL, cloud keys...).
    A Vault/cloud-secret resolver can replace this behind the same port.
    """

    def __init__(self, environ: Mapping[str, str] | None = None) -> None:
        self._environ = environ if environ is not None else os.environ

    def validate(self, ref: str) -> str | None:
        if not ref.startswith(PREFIX) or not ALLOWED_VAR.match(ref[len(PREFIX) :]):
            return "reference must look like env://MASON_SECRET_<NAME> (A-Z, 0-9, _)"
        return None

    def resolve(self, ref: str) -> str:
        problem = self.validate(ref)
        if problem:
            raise SecretUnavailable(problem)
        value = self._environ.get(ref[len(PREFIX) :])
        if not value:
            raise SecretUnavailable(f"Secret not available: {ref}")
        return value
