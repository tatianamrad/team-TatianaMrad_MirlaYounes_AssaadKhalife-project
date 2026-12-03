"""
blueprints/chat.py -- Protected 3a2belkon AI Wedding Concierge (/chat)
with Rate Limiting, Daily Quota & Lebanese Phone PII Guard.
"""
from datetime import date

from flask import Blueprint, jsonify, request

import gemini_client
from helpers import (
    DAILY_AI_LIMIT,
    commit_or_rollback,
    get_currency_prefs,
    get_current_user,
    get_global_ai_used_today,
    get_global_daily_ai_limit,
    limiter,
    login_required,
    serialize_public_catalog,
    verify_csrf,
)

chat_bp = Blueprint("chat", __name__)


@chat_bp.route("/chat", methods=["POST"])
@login_required
@limiter.limit("20 per minute")
def ai_chat():
    """Protected AI Wedding Concierge endpoint with live site URL + PostgreSQL context."""
    verify_csrf()
    user = get_current_user()
    w = user.wedding
    today = date.today()
    if user.chat_quota_date != today:
        user.chat_count_today = 0
        user.chat_quota_date = today

    data = request.get_json(silent=True) or request.form
    prompt = str(data.get("prompt", "")).strip()[:300]
    if not prompt:
        return jsonify({"ok": False, "error": "Prompt cannot be empty."}), 400

    if user.chat_count_today >= DAILY_AI_LIMIT:
        commit_or_rollback()
        return jsonify({
            "ok": False,
            "quotaExceeded": True,
            "chatCountToday": user.chat_count_today,
            "dailyAiLimit": DAILY_AI_LIMIT,
            "error": f"Daily AI quota reached ({DAILY_AI_LIMIT}/{DAILY_AI_LIMIT}). Quota resets at 00:00 Beirut time.",
        }), 429

    global_limit = get_global_daily_ai_limit()
    if get_global_ai_used_today(today) >= global_limit:
        commit_or_rollback()
        return jsonify({
            "ok": False,
            "quotaExceeded": True,
            "globalQuotaExceeded": True,
            "chatCountToday": user.chat_count_today,
            "dailyAiLimit": DAILY_AI_LIMIT,
            "globalAiLimit": global_limit,
            "error": (
                "3a2belkon's shared daily AI concierge limit has been reached. "
                "All core planning tools remain active, and AI resets at 00:00 Beirut time."
            ),
        }), 429

    if gemini_client.contains_phone_pii(prompt):
        return jsonify({
            "ok": False,
            "piiBlocked": True,
            "chatCountToday": user.chat_count_today,
            "dailyAiLimit": DAILY_AI_LIMIT,
            "error": "Privacy Guard: Guest phone numbers and PII are never transmitted to Gemini. Please ask your question without phone numbers.",
        }), 400

    _, rate = get_currency_prefs()
    providers_data, venues_data = serialize_public_catalog()
    attending = [g for g in w.guests if g.rsvp_status == "attending"]
    attending_seats = sum(1 + int(g.plus_ones or 0) for g in attending)
    spent_usd = sum(float(b.actual_usd) for b in w.budget_items)
    shortlisted_names = [sv.name for sv in w.saved_venues]

    couple_summary = {
        "couple": w.couple_names,
        "date": w.wedding_date,
        "city": w.city,
        "budgetUsd": float(w.budget_total_usd),
        "spentUsd": spent_usd,
        "shortlistedNames": shortlisted_names,
        "attendingSeats": attending_seats,
        "rsvpToken": w.rsvp_token,
    }

    reply = gemini_client.ask_wedding_concierge(
        prompt_text=prompt,
        site_url=request.url_root.rstrip("/"),
        venues_data=venues_data,
        providers_data=providers_data,
        couple_summary=couple_summary,
        lbp_rate=rate,
    )
    user.chat_count_today += 1
    user.chat_quota_date = today
    if not commit_or_rollback():
        return jsonify({"ok": False, "error": "Could not save chat usage."}), 500

    return jsonify({
        "ok": True,
        "reply": reply,
        "chatCountToday": user.chat_count_today,
        "dailyAiLimit": DAILY_AI_LIMIT,
    })
