"""Fixed template strings for the two-way Telegram bot (`en`, `hi`, `gu`).

100% offline/free translation dictionary with automatic English fallback.
Never calls any external translation or AI chat API.
"""

from __future__ import annotations

from typing import Any, Optional

STRINGS: dict[str, dict[str, str]] = {
    "en": {
        "unknown_refusal": (
            "<b>Access not approved</b>\n"
            "Your chat ID: <code>{chat_id}</code>\n"
            "Share this chat ID with your RoadGuard AI administrator to request access."
        ),
        "blocked_refusal": "<b>Access blocked</b>\nThis chat is currently blocked from using the bot.",
        "rate_limited": "Too many requests. Please wait a moment before sending another command.",
        "msg_too_long": "Message is too long. Please keep commands and notes concise.",
        "welcome": (
            "<b>RoadGuard AI Bot</b>\n"
            "Chat ID: <code>{chat_id}</code>\n"
            "Role: <b>{role}</b>\n"
            "Type /help, /menu, or /faq to view available actions."
        ),
        "help_text": (
            "<b>RoadGuard AI Commands</b>\n"
            "/start — Show your chat ID & role\n"
            "/menu — Interactive role menu\n"
            "/status — System & alert channel status\n"
            "/latest — Latest confirmed incident\n"
            "/incident &lt;id&gt; — Incident details\n"
            "/snapshot &lt;id&gt; — Incident snapshot image\n"
            "/map &lt;id&gt; — Incident map coordinates\n"
            "/today — Today's counts\n"
            "/stats — Overall counts (near-misses separate)\n"
            "/pending — Pending review incidents (reviewers)\n"
            "/subscribe | /unsubscribe — Alert feed preference\n"
            "/mute &lt;30m|2h|off&gt; | /unmute — Mute notifications\n"
            "/report — Submit an unverified accident report\n"
            "/digest &lt;on|off&gt; — Daily summary schedule\n"
            "/lang &lt;en|hi|gu&gt; — Switch language\n"
            "/faq — Fixed frequently asked questions\n"
            "/cancel — Reset current multi-step flow\n"
            "Tip: Share a Telegram location to check the nearest hotspot cluster."
        ),
        "unknown_cmd": (
            "Unknown command or message. Send /help, /menu, or /faq to see available options.\n"
            "<i>Note: This bot uses fixed commands and database lookups only — it is not an AI chat.</i>"
        ),
        "not_permitted": "Permission denied. Your role (<b>{role}</b>) cannot perform this action.",
        "cancelled": "Current operation cancelled.",
        "subscribed_on": "Alerts subscribed for this chat.",
        "subscribed_off": "Alerts unsubscribed for this chat.",
        "muted_for": "Notifications muted for {duration}.",
        "muted_off": "Notifications unmuted.",
        "mute_usage": "Usage: /mute 30m, /mute 2h, or /mute off",
        "no_confirmed": "<b>Latest Confirmed Incident</b>\nNot available (no confirmed real accidents recorded yet).",
        "incident_not_found": "Incident <code>{incident_id}</code>: Not available.",
        "snapshot_missing": "Snapshot for <code>{incident_id}</code>: Not available.",
        "no_pending": "<b>Pending Review</b>\nNot available (no pending incidents).",
        "digest_on": "Daily digest alerts enabled for this chat.",
        "digest_off": "Daily digest alerts disabled for this chat.",
        "digest_usage": "Usage: /digest on or /digest off",
        "lang_updated": "Language updated to English (<code>en</code>).",
        "lang_usage": "Usage: /lang en, /lang hi, or /lang gu",
        "report_step_media": (
            "<b>Report an Accident (Step 1/3)</b>\n"
            "Send a photo or short video clip (max 20 MB).\n"
            "All user reports are labeled <i>Unverified, user-submitted</i>. Send /cancel anytime to stop."
        ),
        "report_step_location": (
            "<b>Step 2/3 — Location (Optional)</b>\n"
            "Share a Telegram location pin, type <code>lat, lng</code>, or send <code>skip</code>."
        ),
        "report_step_summary": (
            "<b>Step 3/3 — Short Summary</b>\n"
            "Send a brief description (or type <code>skip</code>) to submit your unverified report."
        ),
        "report_saved": "Received. This is unverified and will be reviewed.",
        "report_rate_limited": "Report rate limit reached (max 3 reports per hour). Please try again later.",
        "faq_main": (
            "<b>RoadGuard AI — FAQ</b>\n"
            "<i>Note: Fixed answers only, not an AI chat.</i>\n\n"
            "<b>1. Confirmed vs Near-miss:</b> Confirmed accidents require human review; near-misses and user reports are stored separately and never inflate accident totals.\n"
            "<b>2. Estimates & Caveats:</b> Probable cause labels are auto-generated signal summaries (not official findings), and calibrated speed includes an error range.\n"
            "<b>3. Privacy:</b> License plates stay excluded from bot alerts/replies by default, and user reports expire on retention purge.\n"
            "<b>4. Alerts & Mute:</b> Use /subscribe, /unsubscribe, /mute 30m, or /digest on."
        ),
        "faq_privacy": (
            "<b>Privacy FAQ</b> <i>(fixed answer, not AI chat)</i>\n"
            "ANPR plate numbers never appear in Telegram alerts or regular bot replies by default. Admin retention purge clears expired chat IDs and uploaded media."
        ),
        "faq_nearmiss": (
            "<b>Near-Miss & Estimates FAQ</b> <i>(fixed answer, not AI chat)</i>\n"
            "Near-misses are tracked separately from confirmed accidents, never trigger emergency alerts, and are excluded from default statistics and DBSCAN clusters."
        ),
        "faq_report": (
            "<b>Reporting FAQ</b> <i>(fixed answer, not AI chat)</i>\n"
            "Use /report to submit a photo or clip (max 20 MB, up to 3/hour). Submissions are stored in an isolated table as 'Unverified, user-submitted'."
        ),
    },
    "hi": {
        "welcome": (
            "<b>RoadGuard AI बॉट</b>\n"
            "चैट आईडी: <code>{chat_id}</code>\n"
            "भूमिका: <b>{role}</b>\n"
            "उपलब्ध विकल्प देखने के लिए /help, /menu या /faq भेजें।"
        ),
        "cancelled": "वर्तमान प्रक्रिया रद्द कर दी गई है।",
        "subscribed_on": "इस चैट के लिए अलर्ट सदस्यता चालू कर दी गई है।",
        "subscribed_off": "इस चैट के लिए अलर्ट सदस्यता बंद कर दी गई है।",
        "muted_for": "सूचनाएं {duration} के लिए म्यूट कर दी गई हैं।",
        "muted_off": "सूचनाएं अनम्यूट कर दी गई हैं।",
        "digest_on": "दैनिक सारांश अलर्ट इस चैट के लिए चालू कर दिए गए हैं।",
        "digest_off": "दैनिक सारांश अलर्ट बंद कर दिए गए हैं।",
        "lang_updated": "भाषा हिंदी (<code>hi</code>) में बदल दी गई है।",
        "lang_usage": "उपयोग: /lang en, /lang hi, या /lang gu",
        "report_saved": "प्राप्त हुआ। यह अपुष्ट (Unverified) है और इसकी समीक्षा की जाएगी।",
        "unknown_cmd": (
            "अमान्य कमांड। उपलब्ध विकल्पों के लिए /help, /menu या /faq भेजें।\n"
            "<i>नोट: यह केवल निश्चित कमांड और डेटाबेस उत्तर देता है — यह AI चैट नहीं है।</i>"
        ),
        "faq_main": (
            "<b>RoadGuard AI — सामान्य प्रश्न (FAQ)</b>\n"
            "<i>नोट: यह निश्चित उत्तर हैं, AI चैट नहीं।</i>\n\n"
            "<b>1. पुष्ट बनाम नियर-मिस:</b> पुष्ट दुर्घटनाओं के लिए मानव समीक्षा आवश्यक है; नियर-मिस और उपयोगकर्ता रिपोर्ट अलग रखी जाती हैं।\n"
            "<b>2. गोपनीयता:</b> नंबर प्लेट डिफ़ॉल्ट रूप से अलर्ट या बॉट संदेशों में नहीं भेजी जाती हैं।\n"
            "<b>3. अलर्ट नियंत्रण:</b> /subscribe, /unsubscribe, /mute 30m या /digest on का उपयोग करें।"
        ),
    },
    "gu": {
        "welcome": (
            "<b>RoadGuard AI બોટ</b>\n"
            "ચેટ આઈડી: <code>{chat_id}</code>\n"
            "ભૂમિકા: <b>{role}</b>\n"
            "ઉપલબ્ધ વિકલ્પો જોવા માટે /help, /menu અથવા /faq મોકલો."
        ),
        "cancelled": "વર્તમાન પ્રક્રિયા રદ કરવામાં આવી છે.",
        "subscribed_on": "આ ચેટ માટે એલર્ટ સબ્સ્ક્રિપ્શન ચાલુ કરવામાં આવ્યું છે.",
        "subscribed_off": "આ ચેટ માટે એલર્ટ સબ્સ્ક્રિપ્શન બંધ કરવામાં આવ્યું છે.",
        "muted_for": "સૂચનાઓ {duration} માટે મ્યૂટ કરવામાં આવી છે.",
        "muted_off": "સૂચનાઓ અનમ્યૂટ કરવામાં આવી છે.",
        "digest_on": "આ ચેટ માટે દૈનિક સારાંશ ચાલુ કરવામાં આવ્યો છે.",
        "digest_off": "દૈનિક સારાંશ બંધ કરવામાં આવ્યો છે.",
        "lang_updated": "ભાષા ગુજરાતી (<code>gu</code>) પર સેટ કરવામાં આવી છે.",
        "lang_usage": "ઉપયોગ: /lang en, /lang hi, અથવા /lang gu",
        "report_saved": "મળી ગયું. આ અપ્રમાણિત (Unverified) છે અને તેની સમીક્ષા કરવામાં આવશે.",
        "unknown_cmd": (
            "અમાન્ય કમાન્ડ. વિકલ્પો જોવા માટે /help, /menu અથવા /faq મોકલો.\n"
            "<i>નોંધ: આ બોટ ફક્ત નિશ્ચિત કમાન્ડ અને ડેટાબેઝ માહિતી આપે છે — આ AI ચેટ નથી.</i>"
        ),
        "faq_main": (
            "<b>RoadGuard AI — વારંવાર પૂછાતા પ્રશ્નો (FAQ)</b>\n"
            "<i>નોંધ: આ ફક્ત નિશ્ચિત જવાબો છે, AI ચેટ નથી.</i>\n\n"
            "<b>1. કન્ફર્મ વિ. નિયર-મિસ:</b> નિયર-મિસ અને યુઝર રિપોર્ટ અલગ રાખવામાં આવે છે.\n"
            "<b>2. ગોપનીયતા:</b> નંબર પ્લેટ ડિફોલ્ટ રૂપે એલર્ટ અથવા બોટ સંદેશમાં મોકલાતી નથી.\n"
            "<b>3. એલર્ટ નિયંત્રણ:</b> /subscribe, /unsubscribe, /mute 30m અથવા /digest on વાપરો."
        ),
    },
}


def t(lang: Optional[str], key: str, **kwargs: Any) -> str:
    table = STRINGS.get(lang or "en") or STRINGS["en"]
    template = table.get(key) or STRINGS["en"].get(key) or key
    if kwargs:
        return template.format(**kwargs)
    return template


def match_faq_keyword(raw_text: str, lang: Optional[str]) -> Optional[str]:
    """Fixed keyword matching for plain text questions (no generative AI)."""
    low = (raw_text or "").lower()
    if any(k in low for k in ("privacy", "plate", "anpr", "personal data")):
        return t(lang, "faq_privacy")
    if any(k in low for k in ("near-miss", "near miss", "estimate", "accuracy", "probable cause")):
        return t(lang, "faq_nearmiss")
    if any(k in low for k in ("how to report", "submit report", "upload photo")):
        return t(lang, "faq_report")
    if any(k in low for k in ("faq", "how it works", "what is roadguard")):
        return t(lang, "faq_main")
    return None
