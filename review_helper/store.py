"""SQLite snapshots for a single-user self-hosted workspace."""

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from .demo import demo_review
from .graph import find_links
from .models import Review


def database_path() -> Path:
    default = "/tmp/review-helper.sqlite3" if os.getenv("VERCEL") else ".review-helper/reviews.sqlite3"
    return Path(os.getenv("REVIEW_HELPER_DB_PATH", default))


@contextmanager
def connect():
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10)
    db.execute("CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS progress (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
    try:
        with db:
            yield db
    finally:
        db.close()


def save(review: Review) -> Review:
    with connect() as db:
        db.execute("INSERT OR REPLACE INTO reviews VALUES (?, ?)", (review.id, review.model_dump_json()))
    return review


def get(review_id: str) -> Review:
    with connect() as db:
        row = db.execute("SELECT body FROM reviews WHERE id = ?", (review_id,)).fetchone()
    if row:
        review = Review.model_validate_json(row[0])
        # Reviews saved before links existed still get the ones visible in their patches.
        review.links = review.links or find_links(review)
        return review
    if review_id == "demo":
        return demo_review()
    raise KeyError(review_id)


def progress(review_id: str, files: list[str] | None = None) -> list[str]:
    """Read or replace the reviewed files of one snapshot. A new head commit starts fresh."""
    review = get(review_id)
    key = f"{review_id}:{review.head_sha}"
    valid = {file.path for file in review.files}
    with connect() as db:
        if files is not None:
            if not set(files) <= valid:
                raise ValueError("Unknown file in review progress.")
            db.execute("INSERT OR REPLACE INTO progress VALUES (?, ?)", (key, json.dumps(files)))
        row = db.execute("SELECT body FROM progress WHERE id = ?", (key,)).fetchone()
    saved = json.loads(row[0]) if row else []
    # Version 0.1 stored section IDs. Read those as every file in the section.
    sections = {s.id: s.files for s in review.sections if s.id not in valid}
    paths = [path for item in saved for path in sections.get(item, [item])]
    return [path for path in dict.fromkeys(paths) if path in valid]
