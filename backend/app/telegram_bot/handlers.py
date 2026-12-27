"""Command & callback dispatchers for the isolated two-way Telegram bot."""

from __future__ import annotations

import datetime as dt
import logging
import threading
from collections import defaultdict
from pathlib import Path
from typing import Any, Callable, Optional

from sqlalchemy.orm import Session

from app import flags
from app.config import SNAPSHOTS_DIR
from app.db import history, settings_store
from app.detection import anpr
from app.services import alerts as alerts_service
from app.telegram_bot import formatters, reports, repository, state
from app.telegram_bot.client import BotApiResult, OutboundSendQueue, TelegramBotClient
from app.telegram_bot.i18n import match_faq_keyword, t
from app.telegram_bot.security import (
    ChatRateLimiter,
    INCIDENT_ID_RE,
    MAX_TEXT_LENGTH,
    VALID_LANGS,
    escape_html,
    extract_incoming_event,
    has_min_role,
    mask_chat_id,
    parse_callback_data,
    validate_text_length,
)
from app.telegram_bot.watcher import build_incident_keyboard

logger = logging.getLogger("roadguard.telegram_bot.handlers")


def _resolve_snapshot_path(raw: Optional[str]) -> Optional[Path]:
    if not raw:
        return None
    root = SNAPSHOTS_DIR.resolve()
    candidate = Path(str(raw))
    if not candidate.is_absolute():
        candidate_in_dir = (root / candidate.name).resolve()
        if candidate_in_dir.is_file() and candidate_in_dir.is_relative_to(root):
            return candidate_in_dir
    try:
        resolved = candidate.resolve()
        if resolved.is_file() and resolved.is_relative_to(root):
            return resolved
    except OSError:
        return None
    return None


def build_role_menu_markup(role: str) -> dict[str, Any]:
    rows: list[list[dict[str, str]]] = [
        [
            {"text": "System Status", "callback_data": "menu:status"},
            {"text": "Latest Incident", "callback_data": "menu:latest"},
        ],
        [
            {"text": "Today Counts", "callback_data": "menu:today"},
            {"text": "Overall Stats", "callback_data": "menu:stats"},
        ],
        [
            {"text": "Subscribe", "callback_data": "menu:subscribe"},
            {"text": "Unsubscribe", "callback_data": "menu:unsubscribe"},
        ],
        [
            {"text": "Report Accident", "callback_data": "menu:report"},
        ],
    ]
    if has_min_role(role, "reviewer"):
        rows.append([{"text": "Pending Reviews", "callback_data": "menu:pending"}])
    return {"inline_keyboard": rows}


class BotDispatcher:
    """Thread-safe dispatcher guaranteeing per-chat ordering and server-side RBAC."""

    def __init__(
        self,
        *,
        client: TelegramBotClient,
        outbound: OutboundSendQueue,
        session_factory: Callable[[], Session],
        rate_limiter: Optional[ChatRateLimiter] = None,
    ) -> None:
        self.client = client
        self.outbound = outbound
        self.session_factory = session_factory
        self.rate_limiter = rate_limiter or ChatRateLimiter()
        self._locks_guard = threading.Lock()
        self._chat_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)

    def _lock_for_chat(self, chat_id: str) -> threading.Lock:
        with self._locks_guard:
            return self._chat_locks[chat_id]

    def process_update(self, update: dict[str, Any], token: str) -> None:
        kind, payload = extract_incoming_event(update)
        if kind is None or payload is None:
            return

        if kind == "message":
            chat_id = str((payload.get("chat") or {}).get("id") or "")
        else:
            msg_obj = payload.get("message") or {}
            chat_id = str((msg_obj.get("chat") or {}).get("id") or (payload.get("from") or {}).get("id") or "")

        if not chat_id:
            return

        with self._lock_for_chat(chat_id):
            with self.session_factory() as db:
                if kind == "message":
                    self._handle_message(db, payload, chat_id, token)
                elif kind == "callback_query":
                    self._handle_callback(db, payload, chat_id, token)

    def _enqueue_text(
        self,
        token: str,
        chat_id: str,
        text: str,
        *,
        reply_markup: Optional[dict[str, Any]] = None,
    ) -> None:
        self.outbound.enqueue(
            chat_id,
            lambda: self.client.send_message(token, chat_id, text, reply_markup=reply_markup),
        )

    def _resolve_user_or_refuse(self, db: Session, chat_id: str, cmd: str, token: str) -> Optional[dict[str, Any]]:
        user = repository.get_user(db, chat_id)
        is_registered = user is not None

        if not self.rate_limiter.allow(chat_id, is_registered=is_registered):
            if is_registered:
                lang = user.get("lang", "en") if user else "en"
                self._enqueue_text(token, chat_id, t(lang, "rate_limited"))
            return None

        if user is not None:
            if user.get("blocked"):
                self._enqueue_text(token, chat_id, t(user.get("lang"), "blocked_refusal"))
                return None
            return user

        open_sub = bool(settings_store.get(db, "telegram_bot_open_subscribe"))
        if open_sub and cmd in ("/start", "/subscribe"):
            user = repository.upsert_user(
                db,
                chat_id,
                role="subscriber",
                subscribed=(cmd == "/subscribe"),
            )
            repository.record_audit(
                db,
                "open_subscribe_created",
                chat_id=chat_id,
                actor_role="subscriber",
                detail="Self-registered via open subscribe setting.",
            )
            return user

        repository.record_audit(
            db,
            "unknown_chat_denied",
            chat_id=chat_id,
            actor_role="unknown",
            detail=f"Command denied: {cmd[:32]}",
        )
        self._enqueue_text(
            token,
            chat_id,
            t("en", "unknown_refusal", chat_id=escape_html(chat_id)),
        )
        return None

    def _handle_message(self, db: Session, msg: dict[str, Any], chat_id: str, token: str) -> None:
        raw_text = msg.get("text") if msg.get("text") is not None else msg.get("caption")
        checked = validate_text_length(raw_text, MAX_TEXT_LENGTH)
        if checked is None:
            user = repository.get_user(db, chat_id)
            lang = user["lang"] if user else "en"
            if self.rate_limiter.allow(chat_id, is_registered=user is not None):
                self._enqueue_text(token, chat_id, t(lang, "msg_too_long"))
            return

        stripped = checked.strip()
        cmd_token = stripped.split()[0].lower() if stripped.startswith("/") else ""
        # Handle /cmd@bot_username syntax cleanly
        if "@" in cmd_token:
            cmd_token = cmd_token.split("@", 1)[0]

        user = self._resolve_user_or_refuse(db, chat_id, cmd_token or stripped[:20], token)
        if user is None:
            return

        lang = user.get("lang", "en")
        role = user.get("role", "subscriber")

        if cmd_token:
            args = stripped.split()[1:]
            self._dispatch_command(db, user, lang, role, chat_id, cmd_token, args, token)
            return

        active_state = state.get_chat_state(db, chat_id)
        if active_state and active_state.get("flow") == "report":
            self._handle_report_step(db, msg, active_state, lang, role, chat_id, stripped, token)
            return

        loc = msg.get("location")
        if isinstance(loc, dict) and loc.get("latitude") is not None and loc.get("longitude") is not None:
            try:
                lat = float(loc["latitude"])
                lng = float(loc["longitude"])
                if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
                    self._enqueue_text(token, chat_id, reports.check_danger_zone(db, lat, lng))
                    return
            except (TypeError, ValueError):
                pass

        faq_reply = match_faq_keyword(stripped, lang)
        if faq_reply is not None:
            self._enqueue_text(token, chat_id, faq_reply)
            return

        self._enqueue_text(token, chat_id, t(lang, "unknown_cmd"))

    def _parse_lat_lng(self, msg: dict[str, Any], stripped: str) -> Optional[tuple[float, float]]:
        loc = msg.get("location")
        if isinstance(loc, dict) and loc.get("latitude") is not None and loc.get("longitude") is not None:
            try:
                lat, lng = float(loc["latitude"]), float(loc["longitude"])
                if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
                    return lat, lng
            except (TypeError, ValueError):
                return None
        parts = stripped.replace(",", " ").split()
        if len(parts) == 2:
            try:
                lat, lng = float(parts[0]), float(parts[1])
                if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
                    return lat, lng
            except ValueError:
                return None
        return None

    def _handle_report_step(
        self,
        db: Session,
        msg: dict[str, Any],
        active_state: dict[str, Any],
        lang: str,
        role: str,
        chat_id: str,
        stripped: str,
        token: str,
    ) -> None:
        step = active_state.get("step")
        data = dict(active_state.get("data") or {})

        if step == "media":
            ok, result = reports.download_and_validate_report_media(
                db, client=self.client, token=token, chat_id=chat_id, msg=msg
            )
            if not ok:
                self._enqueue_text(token, chat_id, escape_html(result.get("error") or "Invalid media."))
                return
            data.update(result)
            state.set_chat_state(db, chat_id, flow="report", step="location", data=data)
            self._enqueue_text(token, chat_id, t(lang, "report_step_location"))
            return

        if step == "location":
            if stripped.lower() in ("skip", "none", "-"):
                data["location_lat"] = None
                data["location_lng"] = None
            else:
                coords = self._parse_lat_lng(msg, stripped)
                if coords is None:
                    self._enqueue_text(
                        token,
                        chat_id,
                        "Send a valid Telegram location pin, coordinates like <code>23.02, 72.57</code>, or <code>skip</code>.",
                    )
                    return
                data["location_lat"], data["location_lng"] = coords
            state.set_chat_state(db, chat_id, flow="report", step="summary", data=data)
            self._enqueue_text(token, chat_id, t(lang, "report_step_summary"))
            return

        if step == "summary":
            summary = "" if stripped.lower() == "skip" else stripped[:500]
            rep_id = reports.save_user_report(
                db,
                chat_id=chat_id,
                media_type=str(data.get("media_type") or "photo"),
                media_path=str(data.get("media_path") or ""),
                file_sha256=str(data.get("file_sha256") or ""),
                lat=data.get("location_lat"),
                lng=data.get("location_lng"),
                summary=summary,
            )
            state.clear_chat_state(db, chat_id)
            repository.record_audit(
                db,
                "user_report_submitted",
                chat_id=chat_id,
                actor_role=role,
                target_id=rep_id,
                detail="Status: Unverified, user-submitted",
            )
            self._enqueue_text(token, chat_id, t(lang, "report_saved"))
            return

        state.clear_chat_state(db, chat_id)
        self._enqueue_text(token, chat_id, t(lang, "unknown_cmd"))

    def _dispatch_command(
        self,
        db: Session,
        user: dict[str, Any],
        lang: str,
        role: str,
        chat_id: str,
        cmd: str,
        args: list[str],
        token: str,
    ) -> None:
        if cmd == "/cancel":
            repository.clear_chat_state(db, chat_id)
            self._enqueue_text(token, chat_id, t(lang, "cancelled"))
            return

        if cmd == "/start":
            self._enqueue_text(
                token,
                chat_id,
                t(lang, "welcome", chat_id=escape_html(chat_id), role=escape_html(role)),
            )
            return

        if cmd == "/help":
            self._enqueue_text(token, chat_id, t(lang, "help_text"))
            return

        if cmd == "/menu":
            self._enqueue_text(
                token,
                chat_id,
                f"<b>Menu</b> (Role: <b>{escape_html(role)}</b>)",
                reply_markup=build_role_menu_markup(role),
            )
            return

        if cmd == "/status":
            tg_tok, tg_cid = alerts_service.telegram_credentials(db)
            dc_configured = bool(alerts_service.discord_webhook()) and alerts_service.discord_enabled(db)
            last_analysis = repository.get_last_analysis_time(db)
            self._enqueue_text(
                token,
                chat_id,
                formatters.format_status(
                    last_analysis=last_analysis,
                    telegram_configured=bool(tg_tok and tg_cid),
                    discord_configured=dc_configured,
                ),
            )
            return

        if cmd == "/latest":
            inc = repository.get_latest_confirmed_incident(db)
            if inc is None:
                self._enqueue_text(token, chat_id, t(lang, "no_confirmed"))
                return
            include_plate = bool(
                has_min_role(role, "admin") and settings_store.get(db, "telegram_bot_include_plates")
            )
            caption = formatters.format_incident_detail(
                inc, include_plate=include_plate, heading="Latest Confirmed Incident"
            )
            snap = _resolve_snapshot_path(inc.snapshot_path)
            if snap is not None:
                self.outbound.enqueue(
                    chat_id,
                    lambda: self.client.send_photo(token, chat_id, snap, caption),
                )
            else:
                self._enqueue_text(token, chat_id, caption)
            return

        if cmd == "/incident":
            if not args or not INCIDENT_ID_RE.fullmatch(args[0]):
                self._enqueue_text(token, chat_id, "Usage: /incident &lt;incident_id&gt;")
                return
            inc_id = args[0]
            inc = repository.get_incident_by_id(db, inc_id)
            if inc is None:
                self._enqueue_text(token, chat_id, t(lang, "incident_not_found", incident_id=escape_html(inc_id)))
                return
            include_plate = bool(
                has_min_role(role, "admin") and settings_store.get(db, "telegram_bot_include_plates")
            )
            self._enqueue_text(
                token,
                chat_id,
                formatters.format_incident_detail(inc, include_plate=include_plate),
            )
            return

        if cmd == "/snapshot":
            if not args or not INCIDENT_ID_RE.fullmatch(args[0]):
                self._enqueue_text(token, chat_id, "Usage: /snapshot &lt;incident_id&gt;")
                return
            inc_id = args[0]
            inc = repository.get_incident_by_id(db, inc_id)
            if inc is None:
                self._enqueue_text(token, chat_id, t(lang, "incident_not_found", incident_id=escape_html(inc_id)))
                return
            snap = _resolve_snapshot_path(inc.snapshot_path)
            if snap is None:
                self._enqueue_text(token, chat_id, t(lang, "snapshot_missing", incident_id=escape_html(inc_id)))
                return
            caption = f"Snapshot for <code>{escape_html(inc.id)}</code> ({escape_html(inc.severity)})"
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.send_photo(token, chat_id, snap, caption),
            )
            return

        if cmd == "/map":
            if not args or not INCIDENT_ID_RE.fullmatch(args[0]):
                self._enqueue_text(token, chat_id, "Usage: /map &lt;incident_id&gt;")
                return
            inc_id = args[0]
            inc = repository.get_incident_by_id(db, inc_id)
            if inc is None:
                self._enqueue_text(token, chat_id, t(lang, "incident_not_found", incident_id=escape_html(inc_id)))
                return
            self._enqueue_text(token, chat_id, formatters.format_map_reply(inc))
            return

        if cmd == "/today":
            today_start = dt.datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
            stats = repository.get_incident_stats(db, since=today_start)
            self._enqueue_text(token, chat_id, formatters.format_stats(stats, title="Today's Counts (UTC)"))
            return

        if cmd == "/stats":
            stats = repository.get_incident_stats(db)
            self._enqueue_text(token, chat_id, formatters.format_stats(stats, title="Overall Incident Stats"))
            return

        if cmd == "/pending":
            if not has_min_role(role, "reviewer"):
                self._enqueue_text(token, chat_id, t(lang, "not_permitted", role=escape_html(role)))
                return
            items = repository.list_pending_incidents(db, limit=5)
            if not items:
                self._enqueue_text(token, chat_id, t(lang, "no_pending"))
                return
            action_rows = [
                [
                    {"text": f"Confirm {inc.id}", "callback_data": f"rev:confirm:{inc.id}"},
                    {"text": f"False {inc.id}", "callback_data": f"rev:false_alarm:{inc.id}"},
                ]
                for inc in items
            ]
            self._enqueue_text(
                token,
                chat_id,
                formatters.format_pending_list(items),
                reply_markup={"inline_keyboard": action_rows},
            )
            return

        if cmd == "/subscribe":
            repository.update_user_fields(db, chat_id, subscribed=True)
            repository.record_audit(db, "user_subscribed", chat_id=chat_id, actor_role=role)
            self._enqueue_text(token, chat_id, t(lang, "subscribed_on"))
            return

        if cmd == "/unsubscribe":
            repository.update_user_fields(db, chat_id, subscribed=False)
            repository.record_audit(db, "user_unsubscribed", chat_id=chat_id, actor_role=role)
            self._enqueue_text(token, chat_id, t(lang, "subscribed_off"))
            return

        if cmd == "/unmute":
            repository.update_user_fields(db, chat_id, muted_until=None)
            self._enqueue_text(token, chat_id, t(lang, "muted_off"))
            return

        if cmd == "/mute":
            arg = args[0].lower() if args else ""
            if arg == "off":
                repository.update_user_fields(db, chat_id, muted_until=None)
                self._enqueue_text(token, chat_id, t(lang, "muted_off"))
                return
            if arg == "30m":
                until = dt.datetime.utcnow() + dt.timedelta(minutes=30)
                repository.update_user_fields(db, chat_id, muted_until=until)
                self._enqueue_text(token, chat_id, t(lang, "muted_for", duration="30 minutes"))
                return
            if arg == "2h":
                until = dt.datetime.utcnow() + dt.timedelta(hours=2)
                repository.update_user_fields(db, chat_id, muted_until=until)
                self._enqueue_text(token, chat_id, t(lang, "muted_for", duration="2 hours"))
                return
            self._enqueue_text(token, chat_id, t(lang, "mute_usage"))
            return

        if cmd == "/report":
            allowed, _used = reports.check_report_rate_limit(db, chat_id)
            if not allowed:
                self._enqueue_text(token, chat_id, t(lang, "report_rate_limited"))
                return
            state.set_chat_state(db, chat_id, flow="report", step="media", data={})
            self._enqueue_text(token, chat_id, t(lang, "report_step_media"))
            return

        if cmd == "/dangerzone":
            if len(args) != 2:
                self._enqueue_text(
                    token,
                    chat_id,
                    "Share your Telegram location attachment or use <code>/dangerzone &lt;lat&gt; &lt;lng&gt;</code>.",
                )
                return
            try:
                lat, lng = float(args[0]), float(args[1])
                if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
                    raise ValueError("out of range")
            except ValueError:
                self._enqueue_text(token, chat_id, "Invalid coordinates.")
                return
            self._enqueue_text(token, chat_id, reports.check_danger_zone(db, lat, lng))
            return

        if cmd == "/digest":
            arg = args[0].lower() if args else ""
            if arg == "on":
                repository.update_user_fields(db, chat_id, digest=True)
                self._enqueue_text(token, chat_id, t(lang, "digest_on"))
                return
            if arg == "off":
                repository.update_user_fields(db, chat_id, digest=False)
                self._enqueue_text(token, chat_id, t(lang, "digest_off"))
                return
            self._enqueue_text(token, chat_id, t(lang, "digest_usage"))
            return

        if cmd == "/lang":
            arg = args[0].lower() if args else ""
            if arg not in VALID_LANGS:
                self._enqueue_text(token, chat_id, t(lang, "lang_usage"))
                return
            repository.update_user_fields(db, chat_id, lang=arg)
            repository.record_audit(db, "user_lang_changed", chat_id=chat_id, actor_role=role, detail=f"lang={arg}")
            self._enqueue_text(token, chat_id, t(arg, "lang_updated"))
            return

        if cmd == "/faq":
            self._enqueue_text(token, chat_id, t(lang, "faq_main"))
            return

        self._enqueue_text(token, chat_id, t(lang, "unknown_cmd"))

    def _handle_callback(self, db: Session, cb: dict[str, Any], chat_id: str, token: str) -> None:
        cb_id = str(cb.get("id") or "")
        parsed = parse_callback_data(cb.get("data"))
        if parsed is None:
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id, text="Invalid action.", show_alert=True),
            )
            logger.warning("Rejected malformed callback_data from %s", mask_chat_id(chat_id))
            return

        user = repository.get_user(db, chat_id)
        if not self.rate_limiter.allow(chat_id, is_registered=user is not None):
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id, text="Rate limited.", show_alert=False),
            )
            return

        if user is None or user.get("blocked"):
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id, text="Access not authorized.", show_alert=True),
            )
            return

        lang = user.get("lang", "en")
        role = user.get("role", "subscriber")

        if parsed[0] == "menu":
            cmd = f"/{parsed[1]}"
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id),
            )
            self._dispatch_command(db, user, lang, role, chat_id, cmd, [], token)
            return

        if parsed[0] == "rev":
            _, action, inc_id = parsed
            self._handle_review_callback(
                db=db,
                cb=cb,
                cb_id=cb_id,
                chat_id=chat_id,
                role=role,
                action=action,
                inc_id=inc_id,
                token=token,
            )
            return

        self.outbound.enqueue(
            chat_id,
            lambda: self.client.answer_callback_query(token, cb_id, text="Action not supported.", show_alert=False),
        )

    def _handle_review_callback(
        self,
        *,
        db: Session,
        cb: dict[str, Any],
        cb_id: str,
        chat_id: str,
        role: str,
        action: str,
        inc_id: str,
        token: str,
    ) -> None:
        if not has_min_role(role, "reviewer"):
            repository.record_audit(
                db,
                "unauthorized_review_callback",
                chat_id=chat_id,
                actor_role=role,
                target_id=inc_id,
                detail=f"Attempted {action} without reviewer role",
            )
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(
                    token, cb_id, text="Permission denied: reviewers only.", show_alert=True
                ),
            )
            return

        inc = repository.get_incident_by_id(db, inc_id)
        if inc is None:
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id, text="Incident not found.", show_alert=True),
            )
            return

        if inc.is_near_miss and action == "confirm":
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(
                    token, cb_id, text="Near-miss events cannot be confirmed.", show_alert=True
                ),
            )
            return

        msg_obj = cb.get("message") or {}
        message_id = msg_obj.get("message_id")
        masked = mask_chat_id(chat_id)

        if inc.status in ("confirmed", "false_alarm"):
            self.outbound.enqueue(
                chat_id,
                lambda st=inc.status: self.client.answer_callback_query(
                    token, cb_id, text=f"Already reviewed ({st}).", show_alert=False
                ),
            )
            if isinstance(message_id, int):
                edited = (
                    formatters.format_incident_detail(inc, include_plate=False, heading="Incident Already Reviewed")
                    + f"\n\n<b>Result:</b> ALREADY {escape_html(inc.status.upper())}"
                )
                kb = build_incident_keyboard(inc, for_reviewer=False) or {"inline_keyboard": []}
                self.outbound.enqueue(
                    chat_id,
                    lambda mid=message_id, txt=edited, mk=kb: self.client.edit_message_text(
                        token, chat_id, mid, txt, reply_markup=mk
                    ),
                )
            return

        target_status = "confirmed" if action == "confirm" else "false_alarm"
        updated = history.change_status(
            db,
            inc.id,
            target_status,
            actor=f"telegram:{masked}",
            note=f"Reviewed via Telegram bot by {role} ({masked})",
        )
        if updated is None:
            self.outbound.enqueue(
                chat_id,
                lambda: self.client.answer_callback_query(token, cb_id, text="Could not update incident.", show_alert=True),
            )
            return

        if target_status == "confirmed" and flags.is_enabled("anpr_privacy"):
            try:
                anpr.process_confirmed_incident(db, inc.id)
            except Exception as exc:  # noqa: BLE001 — never fail confirmation on OCR errors
                logger.warning("ANPR post-confirm hook error (%s)", type(exc).__name__)

        repository.record_audit(
            db,
            f"review_{target_status}",
            chat_id=chat_id,
            actor_role=role,
            target_id=inc.id,
            detail=f"Incident marked {target_status} via Telegram button",
        )

        self.outbound.enqueue(
            chat_id,
            lambda st=target_status: self.client.answer_callback_query(
                token, cb_id, text=f"Marked {st}.", show_alert=False
            ),
        )
        if isinstance(message_id, int):
            edited = (
                formatters.format_incident_detail(updated, include_plate=False, heading="Incident Reviewed")
                + f"\n\n<b>Result:</b> {escape_html(target_status.upper())} by {escape_html(role)} (<code>{escape_html(masked)}</code>)"
            )
            kb = build_incident_keyboard(updated, for_reviewer=False) or {"inline_keyboard": []}
            self.outbound.enqueue(
                chat_id,
                lambda mid=message_id, txt=edited, mk=kb: self.client.edit_message_text(
                    token, chat_id, mid, txt, reply_markup=mk
                ),
            )
