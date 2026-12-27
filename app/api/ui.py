"""
The gateway's own screen.

    GET  /ui          -> the page
    GET  /ui/<file>   -> its styles, scripts and picture (app/static)

The page talks to the same public endpoints as any other client.
"""

from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

STATIC_DIR = Path(__file__).resolve().parents[1] / "static"

router = APIRouter(include_in_schema=False)


@router.get("/ui")
async def ui_home() -> RedirectResponse:
    return RedirectResponse("/ui/")


@router.get("/ui/")
async def ui_page() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@router.get("/ui/{name}")
async def ui_file(name: str) -> FileResponse:
    path = STATIC_DIR / name
    if path.parent != STATIC_DIR or not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path)
