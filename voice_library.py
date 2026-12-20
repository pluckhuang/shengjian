"""Local, opt-in reference recordings for both synthesis engines and the inspector."""
from contextlib import closing, contextmanager
import os
from pathlib import Path
import sqlite3
import uuid

import numpy as np

DATABASE = Path(__file__).resolve().parent / ".local" / "voices.sqlite3"


@contextmanager
def connection():
    DATABASE.parent.mkdir(mode=0o700, exist_ok=True)
    os.chmod(DATABASE.parent, 0o700)
    with closing(sqlite3.connect(DATABASE)) as db:
        os.chmod(DATABASE, 0o600)
        db.execute("PRAGMA secure_delete = ON")
        db.execute("""CREATE TABLE IF NOT EXISTS voices (
            id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
            samples BLOB NOT NULL, transcript TEXT NOT NULL, clip_count INTEGER NOT NULL
        )""")
        try:
            with db:
                yield db
        except sqlite3.IntegrityError as exc:
            raise ValueError("这个名字已被使用，请换一个名字。") from exc


def clean_name(name):
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40 or not name.strip().isprintable():
        raise ValueError("请输入 1 至 40 个字符的声音名称。")
    return name.strip()


def entries():
    with connection() as db:
        rows = db.execute("""SELECT id, name, length(samples)/4, transcript != '', clip_count
                             FROM voices ORDER BY rowid DESC""")
        return [dict(id=key, name=name, frames=frames, withText=bool(text), count=count)
                for key, name, frames, text, count in rows]


def save(name, reference, transcript, count):
    key = uuid.uuid4().hex
    with connection() as db:
        db.execute("INSERT INTO voices VALUES (?, ?, ?, ?, ?)",
                   (key, clean_name(name), reference.astype("<f4").tobytes(), transcript, count))
    return key


def load(key):
    with connection() as db:
        row = db.execute("SELECT samples, transcript FROM voices WHERE id=?", (key,)).fetchone()
    if not row:
        raise ValueError("声音已不存在，请刷新声音库。")
    return np.frombuffer(row[0], dtype="<f4"), row[1]


def rename(key, name):
    with connection() as db:
        if not db.execute("UPDATE voices SET name=? WHERE id=?", (clean_name(name), key)).rowcount:
            raise ValueError("声音已不存在，请刷新声音库。")


def delete(key):
    with connection() as db:
        if not db.execute("DELETE FROM voices WHERE id=?", (key,)).rowcount:
            raise ValueError("声音已不存在，请刷新声音库。")
