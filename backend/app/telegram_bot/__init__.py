"""Isolated two-way Telegram bot add-on for RoadGuard AI.

Protected core modules never import this package directly except for optional
startup/lifespan wiring in `app.main` when `ROADGUARD_FLAG_TELEGRAM_BOT` is ON.
"""

__all__ = ["manager"]
