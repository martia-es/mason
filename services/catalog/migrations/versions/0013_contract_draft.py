"""contract_draft: mutable working copies of a version's contract"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "contract_draft",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=False),
        sa.Column("base_version", sa.String(length=100), nullable=False),
        sa.Column("contract", JSONB(), nullable=False),
        sa.Column("author", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_contract_draft_api_id", "contract_draft", ["api_id"])


def downgrade() -> None:
    op.drop_table("contract_draft")
