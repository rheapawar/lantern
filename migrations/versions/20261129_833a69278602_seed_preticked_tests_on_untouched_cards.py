"""seed preticked tests on untouched cards

Revision ID: 833a69278602
Revises: 8b9d660d2084
Create Date: 2026-11-29 03:07:45.965032

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '833a69278602'
down_revision: Union[str, Sequence[str], None] = '8b9d660d2084'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Data only (contract request 2): cards created before the store seeded the pathway pre-ticks start with
    them too. Touches only cards still 'new' with nothing ticked, so a specialist's choice is never overwritten."""
    op.execute("""
        UPDATE referrals r
        SET specialist = jsonb_set(COALESCE(r.specialist, '{}'::jsonb), '{selected_tests}',
            COALESCE((SELECT jsonb_agg(t->'id')
                      FROM cards c, jsonb_array_elements(c.card->'tests') t
                      WHERE c.case_id = r.case_id AND (t->>'prechecked')::boolean), '[]'::jsonb))
        WHERE r.state = 'new'
          AND COALESCE(jsonb_array_length(r.specialist->'selected_tests'), 0) = 0
    """)


def downgrade() -> None:
    """Nothing to undo safely: after seeding, an untouched card and a card the specialist set to exactly the
    pre-ticks look the same. The pre-ticks are what a new card starts with anyway."""
    pass
