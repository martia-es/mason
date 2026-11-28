from types import TracebackType
from typing import Self

from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from catalog.adapters.outbound.persistence.sql_repository import SqlApiRepository
from catalog.adapters.outbound.persistence.sql_version_repository import SqlApiVersionRepository


class SqlUnitOfWork:
    """One session = one transaction shared by both repositories."""

    apis: SqlApiRepository
    versions: SqlApiVersionRepository

    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._session: Session | None = None

    def __enter__(self) -> Self:
        self._session = Session(self._engine, expire_on_commit=False)
        self.apis = SqlApiRepository(self._engine, self._session)
        self.versions = SqlApiVersionRepository(self._engine, self._session)
        return self

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        # close() rolls back anything not committed
        if self._session is not None:
            self._session.close()
            self._session = None
