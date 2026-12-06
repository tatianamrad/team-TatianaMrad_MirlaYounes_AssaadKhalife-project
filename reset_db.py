"""
reset_db.py -- Sync (or optionally reset) PostgreSQL tables and seed rows from models.py.

Run with:
    python reset_db.py          # Non-destructive schema sync + idempotent seed
    python reset_db.py --drop   # Explicit full drop + recreate + seed
"""
import os
import sys

os.environ["SKIP_STARTUP_SEED"] = "1"

from app import _ensure_user_columns, app
from models import db
from seed_data import seed_database

with app.app_context():
    if "--drop" in sys.argv:
        db.drop_all()
        db.create_all()
        seed_database()
        print("PostgreSQL reset: all 3a2belkon tables dropped, recreated, and seeded.")
    else:
        db.create_all()
        _ensure_user_columns()
        seed_database()
        print("PostgreSQL synced non-destructively: all 3a2belkon tables, columns, and seed rows are up to date.")
