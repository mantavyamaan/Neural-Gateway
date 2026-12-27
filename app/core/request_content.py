"""
Turns a request and its uploaded files into the messages a model receives.

Text is taken out of the files that have any. Scans, pictures and recordings are
sent as they are, in the formats that OpenRouter accepts.
"""

import base64
import mimetypes
import os
from typing import Any, Dict, List

from app.core.artifact_inspection import extract_text
from app.core.artifact_store import StoredArtifact


def _data_url(path: str, mime: str) -> str:
    with open(path, "rb") as fh:
        return f"data:{mime};base64,{base64.b64encode(fh.read()).decode('ascii')}"


def _attachment(artifact: StoredArtifact) -> Dict[str, Any]:
    ext = os.path.splitext(artifact.path)[1].lstrip(".")
    mime = mimetypes.guess_type(artifact.path)[0] or "application/octet-stream"
    if artifact.format == "image":
        return {"type": "image_url", "image_url": {"url": _data_url(artifact.path, mime)}}
    if artifact.format == "audio":
        return {"type": "input_audio", "input_audio": {"data": _data_url(artifact.path, mime).split(",", 1)[1], "format": ext}}
    if artifact.format == "video":
        return {"type": "video_url", "video_url": {"url": _data_url(artifact.path, mime)}}
    return {"type": "file", "file": {"filename": artifact.name, "file_data": _data_url(artifact.path, mime)}}


def build_messages(prompt: str, artifacts: List[StoredArtifact], as_json: bool = False) -> List[Dict[str, Any]]:
    text, attachments = prompt, []
    for artifact in artifacts:
        content = "" if artifact.format in ("image", "audio", "video") else extract_text(artifact.path, artifact.format)
        if content:
            text += f"\n\n--- Content of {artifact.name} ---\n{content}"
        else:
            attachments.append(_attachment(artifact))
    messages: List[Dict[str, Any]] = []
    if as_json:
        messages.append({"role": "system", "content": "Answer with valid JSON only."})
    messages.append({"role": "user", "content": [{"type": "text", "text": text}, *attachments] if attachments else text})
    return messages
