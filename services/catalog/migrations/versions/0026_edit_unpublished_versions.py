"""Allow draft contract edits while keeping published contracts and version identity immutable."""

from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE OR REPLACE FUNCTION api_version_immutable() RETURNS trigger AS $$
        BEGIN
            IF NEW.version IS DISTINCT FROM OLD.version
               OR NEW.api_id IS DISTINCT FROM OLD.api_id
               OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
                RAISE EXCEPTION 'api_version identity is immutable'
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            IF OLD.lifecycle <> 'draft' AND NEW.lifecycle = 'draft' THEN
                RAISE EXCEPTION 'published api_version contracts are immutable; lifecycle cannot return to draft'
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            IF NEW.contract IS DISTINCT FROM OLD.contract
               OR NEW.contract_sha256 IS DISTINCT FROM OLD.contract_sha256 THEN
                IF OLD.lifecycle <> 'draft' OR NEW.lifecycle <> 'draft' THEN
                    RAISE EXCEPTION 'published api_version contracts are immutable'
                        USING ERRCODE = 'integrity_constraint_violation';
                END IF;
                IF COALESCE(NEW.test_evidence, 'null'::jsonb) <> 'null'::jsonb THEN
                    RAISE EXCEPTION 'editing a draft must clear previous CI evidence'
                        USING ERRCODE = 'integrity_constraint_violation';
                END IF;
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
    """)


def downgrade() -> None:
    op.execute("""
        CREATE OR REPLACE FUNCTION api_version_immutable() RETURNS trigger AS $$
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
    """)
