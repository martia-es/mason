from dataclasses import dataclass


@dataclass(frozen=True)
class Principal:
    """Who is making a request. `subject` is the stable id from the identity provider."""

    subject: str
    email: str = ""
    name: str = ""
    is_admin: bool = False  # platform role: may act on any team


ANONYMOUS_DEV = Principal(subject="dev", name="Local development", is_admin=True)
