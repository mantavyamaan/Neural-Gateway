"""
Uploaded files, kept by the service itself.

A caller uploads a file to POST /artifacts and gets an ID back. Requests then
name the ID, never a path, so nobody can make the router read some other file
on the server. The ID is random, and only files this module saved can be found.
"""

import json
import os
import re
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import List

from app.core.artifact_inspection import detect_format

UPLOAD_DIR = Path(os.getenv("NEURAL_GATEWAY_UPLOAD_DIR") or Path(__file__).resolve().parents[2] / "data" / "uploads")
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
KEEP_SECONDS = 24 * 60 * 60

_ID = re.compile(r"[0-9a-f]{32}")


class ArtifactError(ValueError):
    """The upload can't be used, or the ID is unknown."""


@dataclass(frozen=True)
class StoredArtifact:
    artifact_id: str
    name: str
    format: str
    path: str


def save(name: str, data: bytes) -> StoredArtifact:
    name = os.path.basename(name.replace("\\", "/")).strip() or "file"
    fmt = detect_format(name)
    if fmt is None:
        raise ArtifactError(f"{name}: this kind of file is not supported.")
    if not data:
        raise ArtifactError(f"{name}: the file is empty.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ArtifactError(f"{name}: the file is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    _drop_expired()
    artifact_id = uuid.uuid4().hex
    path = UPLOAD_DIR / (artifact_id + os.path.splitext(name)[1].lower())
    path.write_bytes(data)
    # Written last: an upload that was cut short has no record and is never found.
    _record(artifact_id).write_text(json.dumps({"name": name, "format": fmt, "file": path.name}), encoding="utf-8")
    return StoredArtifact(artifact_id, name, fmt, str(path))


def load(artifact_ids: List[str]) -> List[StoredArtifact]:
    found = []
    for artifact_id in artifact_ids:
        # The pattern check comes first, so an ID can never point outside the folder.
        if not _ID.fullmatch(artifact_id) or not _record(artifact_id).is_file():
            raise ArtifactError(f"Unknown or expired artifact: {artifact_id[:40]}")
        record = json.loads(_record(artifact_id).read_text(encoding="utf-8"))
        found.append(StoredArtifact(artifact_id, record["name"], record["format"], str(UPLOAD_DIR / record["file"])))
    return found


def _record(artifact_id: str) -> Path:
    return UPLOAD_DIR / f"{artifact_id}.json.meta"


def _drop_expired() -> None:
    """Uploads are only needed until the answer is made, so copies older than a day go."""
    limit = time.time() - KEEP_SECONDS
    for record in UPLOAD_DIR.glob("*.json.meta"):
        try:
            if record.stat().st_mtime < limit:
                (UPLOAD_DIR / json.loads(record.read_text(encoding="utf-8"))["file"]).unlink(missing_ok=True)
                record.unlink(missing_ok=True)
        except (OSError, ValueError, KeyError):
            continue
