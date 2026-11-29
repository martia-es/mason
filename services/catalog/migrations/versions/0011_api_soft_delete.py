"""soft delete on api: when and by whom"""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("api", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("api", sa.Column("deleted_by", sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column("api", "deleted_by")
    op.drop_column("api", "deleted_at")
