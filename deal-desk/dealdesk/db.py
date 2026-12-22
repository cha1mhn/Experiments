import os
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row


@contextmanager
def connect():
    """One connection per request. Commits on success, rolls back on error.

    prepare_threshold=None is required by Supabase's transaction pooler.
    """
    with psycopg.connect(
        os.environ["DATABASE_URL"],
        row_factory=dict_row,
        prepare_threshold=None,
        connect_timeout=10,
    ) as conn:
        yield conn
