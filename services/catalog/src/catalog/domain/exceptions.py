class DomainError(Exception):
    """Base class for domain errors."""


class InvalidLifecycleTransition(DomainError):
    pass


class OwnerRequired(DomainError):
    pass


class InvalidEnvironment(DomainError):
    pass


class InvalidApi(DomainError):
    pass


class InvalidDependency(DomainError):
    pass


class InvalidDeprecation(DomainError):
    pass


class SunsetNotReached(DomainError):
    pass
