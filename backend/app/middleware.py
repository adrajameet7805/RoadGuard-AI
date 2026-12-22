"""
middleware.py — reject oversized uploads BEFORE the body is received.

FastAPI parses a multipart body before it runs the endpoint, so an endpoint
cannot refuse a 4 GB file until it has already been written to disk. This
tiny ASGI middleware looks only at the Content-Length header and answers
413 immediately for upload routes, using the limit saved in Settings.
"""

import json

from app.db.database import SessionLocal
from app.db import settings_store

UPLOAD_PATHS = {"/api/uploads", "/api/upload"}   # new route + legacy route
MULTIPART_OVERHEAD_BYTES = 1024 * 1024           # form fields + boundaries


class UploadSizeLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] == "POST" and scope["path"] in UPLOAD_PATHS:
            length = dict(scope["headers"]).get(b"content-length")
            if length and length.isdigit():
                db = SessionLocal()
                try:
                    limit_mb = settings_store.get(db, "max_upload_mb")
                finally:
                    db.close()
                if int(length) > limit_mb * 1024 * 1024 + MULTIPART_OVERHEAD_BYTES:
                    body = json.dumps({"detail": (
                        f"This file is too large. The maximum allowed size is {limit_mb} MB "
                        f"(change it in Settings)."
                    )}).encode()
                    await send({"type": "http.response.start", "status": 413,
                                "headers": [(b"content-type", b"application/json"),
                                            (b"content-length", str(len(body)).encode())]})
                    await send({"type": "http.response.body", "body": body})
                    return
        await self.app(scope, receive, send)
