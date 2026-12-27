"""Shared fixtures for isolated Telegram bot tests (mock HTTP server + throw-away DB)."""

from __future__ import annotations

import http.server
import json
import socketserver
import threading
import time

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.migrate import run_migrations
from app.telegram_bot import repository
from app.telegram_bot.client import OutboundSendQueue, TelegramBotClient
from app.telegram_bot.handlers import BotDispatcher
from app.telegram_bot.poller import TelegramBotPoller
from app.telegram_bot.security import ChatRateLimiter


class MockTelegramServer:
    """Thread-safe local HTTP server mimicking api.telegram.org for realistic tests."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.updates_queue: list[dict] = []
        self.next_status: dict[str, int] = {}
        self.files: dict[str, bytes] = {}
        self.file_meta: dict[str, dict] = {}
        self.lock = threading.Lock()
        self.event = threading.Event()
        parent = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                return

            def do_GET(self):  # noqa: N802
                # Serves /file/bot<token>/<file_path>
                parts = self.path.split("/", 3)
                rel = parts[3] if len(parts) >= 4 else ""
                with parent.lock:
                    data = parent.files.get(rel)
                if data is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length", "0") or 0)
                raw = self.rfile.read(length) if length > 0 else b""
                ctype = self.headers.get("Content-Type", "")
                method = self.path.rsplit("/", 1)[-1]
                payload: dict = {}
                if "application/json" in ctype and raw:
                    try:
                        payload = json.loads(raw.decode("utf-8"))
                    except ValueError:
                        payload = {}
                elif "multipart/form-data" in ctype:
                    payload = {"_multipart_bytes": len(raw)}

                with parent.lock:
                    forced = parent.next_status.pop(method, None)
                    if method == "getUpdates" and not forced:
                        resp_data = {"ok": True, "result": list(parent.updates_queue)}
                        parent.updates_queue.clear()
                    elif forced == 409:
                        resp_data = {"ok": False, "description": "Conflict: terminated by other getUpdates request"}
                    elif forced == 429:
                        resp_data = {"ok": False, "description": "Too Many Requests", "parameters": {"retry_after": 1}}
                    elif method == "getFile":
                        fid = payload.get("file_id", "")
                        meta = parent.file_meta.get(fid)
                        if meta is None:
                            resp_data = {"ok": False, "description": "file not found"}
                            forced = 404
                        else:
                            resp_data = {"ok": True, "result": meta}
                    else:
                        resp_data = {"ok": True, "result": {"message_id": len(parent.calls) + 1}}
                        parent.calls.append({"method": method, "payload": payload})
                        parent.event.set()

                code = forced or 200
                body = json.dumps(resp_data).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self._srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._srv.server_address[1]}"
        self._thread = threading.Thread(target=self._srv.serve_forever, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._srv.shutdown()
        self._srv.server_close()

    def wait_calls(self, count: int, timeout: float = 3.0) -> list[dict]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self.lock:
                if len(self.calls) >= count:
                    return list(self.calls)
            time.sleep(0.02)
        with self.lock:
            return list(self.calls)


@pytest.fixture
def mock_tg(monkeypatch):
    srv = MockTelegramServer()
    monkeypatch.setenv("TELEGRAM_API_BASE", srv.base_url)
    yield srv
    srv.stop()


@pytest.fixture
def bot_session(tmp_path):
    db_file = tmp_path / "bot_test.db"
    run_migrations(db_file)
    repository.ensure_bot_tables(db_path=db_file)
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Session = sessionmaker(bind=eng)
    yield db_file, eng, Session
    eng.dispose()


@pytest.fixture
def make_poller():
    def _factory(Session, *, per_chat_interval: float = 0.0, **limiter_kw):
        client = TelegramBotClient(timeout=5.0)
        outbound = OutboundSendQueue(per_chat_interval=per_chat_interval, global_max_per_sec=100)
        limiter = ChatRateLimiter(**limiter_kw) if limiter_kw else ChatRateLimiter()
        dispatcher = BotDispatcher(
            client=client,
            outbound=outbound,
            session_factory=Session,
            rate_limiter=limiter,
        )
        poller = TelegramBotPoller(
            session_factory=Session,
            client=client,
            outbound=outbound,
            dispatcher=dispatcher,
            poll_timeout=1,
        )
        return poller, dispatcher, outbound

    return _factory
