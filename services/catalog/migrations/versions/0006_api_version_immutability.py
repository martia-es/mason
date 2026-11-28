"""a published contract can never change: enforce it in the database, not only in the API"""

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE FUNCTION api_version_immutable() RETURNS trigger AS $$
        BEGIN
            IF NEW.contract IS DISTINCT FROM OLD.contract
               OR NEW.contract_sha256 IS DISTINCT FROM OLD.contract_sha256
               OR NEW.version IS DISTINCT FROM OLD.version
               OR NEW.api_id IS DISTINCT FROM OLD.api_id
               OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
                RAISE EXCEPTION 'api_version rows are immutable (only lifecycle may change)'
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        "CREATE TRIGGER api_version_immutable BEFORE UPDATE ON api_version "
        "FOR EACH ROW EXECUTE FUNCTION api_version_immutable()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER api_version_immutable ON api_version")
    op.execute("DROP FUNCTION api_version_immutable()")
