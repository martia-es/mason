"""api_dependency.source and last_seen: edges inferred from workflow traffic"""

import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "api_dependency",
        sa.Column("source", sa.Text(), nullable=False, server_default="declared"),
    )
    op.add_column("api_dependency", sa.Column("last_seen", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("api_dependency", "last_seen")
    op.drop_column("api_dependency", "source")
