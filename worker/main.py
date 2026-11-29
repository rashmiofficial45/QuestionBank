import hashlib
import json
import logging
import os
import re
import signal
import traceback
from datetime import datetime, timezone
from pathlib import Path
from threading import Event

from psycopg import connect
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from extract import extract
from diagnostics import failure_reason

DATABASE = os.environ.get("DATABASE_URL", "postgresql://127.0.0.1:55432/question_bank")
STORAGE = Path(os.environ.get("STORAGE_DIR", ".data"))
logging.basicConfig(level=logging.INFO, format="%(message)s")


def log(event, **details):
    level = logging.INFO
    if event == "import.warning":
        level = logging.WARNING
    elif event in {"import.failed", "worker.connection_error"}:
        level = logging.ERROR
    logging.log(level, json.dumps({"time": datetime.now(timezone.utc).isoformat(), "level": logging.getLevelName(level), "event": event, **details}))


def record(conn, import_id, kind, detail):
    conn.execute("insert into editorial_events (import_id, type, detail) values (%s, %s, %s)",
                 (import_id, kind, detail))


def claim(conn):
    with conn.transaction():
        expired = conn.execute("""
            update paper_imports set status='failed',
                error='Worker stopped reporting progress during ' || stage || '. Final automatic attempt expired.',
                stage='Import failed', lease_until=null, claim_token=null
            where status='processing' and lease_until < now() and attempts >= 3
            returning id, attempts, error
        """).fetchall()
        for row in expired:
            record(conn, row["id"], "Worker failed", f"Attempt {row['attempts']}. {row['error']}")
            log("import.failed", import_id=str(row["id"]), attempt=row["attempts"], reason=row["error"])
        job = conn.execute("""
            with queued as (
                select id, status, stage from paper_imports where attempts < 3 and (
                    status='queued' or (status='processing' and lease_until < now())
                ) order by created_at for update skip locked limit 1
            )
            update paper_imports p set status='processing', stage='Opening source documents', error=null,
                attempts=p.attempts+1, lease_until=now()+interval '3 minutes', claim_token=gen_random_uuid()
            from queued where p.id=queued.id returning p.id, p.claim_token, p.attempts, p.paper_name, p.key_name, queued.status, queued.stage
        """).fetchone()
        if job:
            if job["status"] == "processing":
                record(conn, job["id"], "Worker interrupted",
                       f"Attempt {job['attempts'] - 1}. Worker stopped reporting progress during {job['stage']}.")
            record(conn, job["id"], "Worker started", f"Attempt {job['attempts']} of 3. Opening source documents.")
        return job


def process(conn, job):
    import_id, token = job["id"], job["claim_token"]
    folder = STORAGE / str(import_id)

    attempt = job["attempts"]
    current_stage = "Opening source documents"
    phase = current_stage
    log("import.started", import_id=str(import_id), attempt=attempt)

    def stage(label):
        nonlocal current_stage, phase
        current_stage = label
        next_phase = re.sub(r" \d+ of \d+$", "", label)
        with conn.transaction():
            updated = conn.execute("""
                update paper_imports set stage=%s, lease_until=now()+interval '3 minutes'
                where id=%s and claim_token=%s
            """, (label, import_id, token))
            if not updated.rowcount:
                raise RuntimeError("Worker lease lost.")
            if phase != next_phase:
                record(conn, import_id, "Worker progress", f"Attempt {attempt}. {label}.")
                phase = next_phase
        log("import.progress", import_id=str(import_id), attempt=attempt, stage=label)

    try:
        # Each claim writes images to a unique directory. A stale claim cannot overwrite the winning artifacts.
        artifacts = folder / str(token)
        artifacts.mkdir(mode=0o700, exist_ok=True)
        explanation = folder / "explanations.pdf"
        key = folder / "key.pdf"
        detailed = folder / "detailed.pdf"
        answers = folder / "answers.pdf"
        fingerprints = hashlib.sha256()
        sources = [folder / "paper.pdf", key, explanation, detailed]
        if answers.is_file():
            sources.append(answers)
        for source in sources:
            fingerprints.update(source.name.encode())
            if source.is_file():
                with source.open("rb") as handle:
                    fingerprints.update(hashlib.file_digest(handle, "sha256").digest())
        checkpoint = folder / "page-checkpoints" / fingerprints.hexdigest()

        def warn(message):
            with conn.transaction():
                conn.execute("""
                    insert into editorial_events (import_id, type, detail)
                    select id, 'Paper code warning', %s from paper_imports where id=%s and claim_token=%s for share
                """, (message, import_id, token))
            log("import.warning", import_id=str(import_id), attempt=attempt, reason=message)

        items = extract(folder / "paper.pdf", key if key.is_file() else None, artifacts, stage,
                        explanation=explanation if explanation.is_file() else None,
                        detailed=detailed if detailed.is_file() else None,
                        answer_document=answers if answers.is_file() else None, checkpoint=checkpoint,
                        warn=warn)
        source_error = next((issue for _, _, _, issues in items for issue in issues
                             if issue.startswith(("Question numbering and the answer key differ",
                                                  "The answer key booklet could not be matched"))), None)
        with conn.transaction():
            confirmed = conn.execute("""
                update paper_imports set status='ready', stage='Drafts ready', error=%s, lease_until=null
                where id=%s and claim_token=%s returning id
            """, (source_error, import_id, token)).fetchone()
            if not confirmed:
                return
            record(conn, import_id, "Worker completed",
                   f"Attempt {attempt}. Saved {len(items)} drafts. {sum(bool(row[3]) for row in items)} flagged for review.")
            with conn.cursor() as cursor:
                cursor.executemany("""
                    insert into question_drafts (import_id, number, page, content, original, issues)
                    values (%s,%s,%s,%s,%s,%s)
                """, [(import_id, number, page, Jsonb(content), Jsonb(content), Jsonb(issues))
                      for number, page, content, issues in items])
        log("import.ready", import_id=str(import_id), count=len(items), attempt=attempt)
    except Exception as error:
        retry = not isinstance(error, ValueError) and job["attempts"] < 3
        reason = failure_reason(error)
        detail = f"Attempt {attempt} of 3 · {current_stage}. {reason}"
        source = None
        if current_stage in ("Opening questions PDF", "Finding numbered questions in the questions PDF") or current_stage.startswith(("Reading paper page", "Resolving OCR reading order")):
            source = job["paper_name"]
        elif current_stage in ("Opening answers PDF", "Opening answer key PDF") or current_stage.startswith(("Reading detailed answers page", "Reading answer key page")):
            source = job["key_name"] if not (folder / "detailed.pdf").exists() else None
        if source:
            detail += f" File: {source}"
        frames = [f"{Path(frame.filename).name}:{frame.lineno}:{frame.name}"
                  for frame in traceback.extract_tb(error.__traceback__)]
        log("import.failed", import_id=str(import_id), attempt=attempt, stage=current_stage,
            retry=retry, reason=reason, exception=type(error).__name__,
            cause=type(error.__cause__).__name__ if error.__cause__ else None, stack=frames)
        with conn.transaction():
            updated = conn.execute("""
                update paper_imports set status=%s, stage=%s, error=%s, lease_until=null, claim_token=null
                where id=%s and claim_token=%s
            """, ("queued" if retry else "failed", "Retry queued" if retry else "Import failed",
                  detail, import_id, token))
            if updated.rowcount:
                record(conn, import_id, "Worker retry" if retry else "Worker failed",
                       detail + (" Automatic retry queued." if retry else ""))


def main():
    stop = Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    while not stop.is_set():
        try:
            with connect(DATABASE, autocommit=True, row_factory=dict_row) as conn:
                while not stop.is_set():
                    job = claim(conn)
                    if job:
                        process(conn, job)
                    else:
                        stop.wait(2)
        except Exception as error:
            log("worker.connection_error", reason=str(error))
            stop.wait(4)


if __name__ == "__main__":
    main()
