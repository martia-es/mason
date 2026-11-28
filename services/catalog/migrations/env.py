import os

from alembic import context
from sqlalchemy import create_engine, text

from catalog.adapters.outbound.persistence.models import Base

url = os.environ["DATABASE_URL"]

if context.is_offline_mode():
    context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    with create_engine(url).connect() as connection:
        # One replica migrates at a time; the others wait and then find nothing to do.
        connection.execute(text("SELECT pg_advisory_lock(727274)"))
        try:
            connection.commit()
            context.configure(connection=connection, target_metadata=Base.metadata)
            with context.begin_transaction():
                context.run_migrations()
            connection.commit()
        finally:
            connection.execute(text("SELECT pg_advisory_unlock(727274)"))
            connection.commit()
