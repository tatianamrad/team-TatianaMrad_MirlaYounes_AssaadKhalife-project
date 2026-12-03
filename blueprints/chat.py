"""
blueprints/chat.py -- Site-Wide 3a2belkon AI Wedding Concierge (/chat)
with Couple (15/day) & Guest (5/day) Quotas, Rate Limiting & Phone PII Guard.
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
    get_guest_ai_used_today,
    get_guest_daily_ai_limit,
    increment_guest_ai_usage,
    limiter,
    serialize_public_catalog,
    verify_csrf,
)

chat_bp = Blueprint("chat", __name__)


@chat_bp.route("/chat", methods=["POST"])
@limiter.limit("20 per minute")
def ai_chat():
    """AI Wedding Concierge endpoint supporting signed-in couples and tracked guest visitors."""
    verify_csrf()
    today = date.today()
    user = get_current_user()
    is_couple = bool(user and user.wedding)

    if is_couple:
        if user.chat_quota_date != today:
            user.chat_count_today = 0
            user.chat_quota_date = today
        used_today = int(user.chat_count_today or 0)
        personal_limit = DAILY_AI_LIMIT
    else:
        used_today = get_guest_ai_used_today(today)
        personal_limit = get_guest_daily_ai_limit()

    data = request.get_json(silent=True) or request.form
    prompt = str(data.get("prompt", "")).strip()[:300]
    if not prompt:
        return jsonify({"ok": False, "error": "Prompt cannot be empty."}), 400

    if used_today >= personal_limit:
        if is_couple:
            commit_or_rollback()
            err_msg = f"Daily AI quota reached ({personal_limit}/{personal_limit}). Quota resets at 00:00 Beirut time."
        else:
            err_msg = (
                f"Guest AI quota reached ({personal_limit}/{personal_limit} today). "
                "Please [Sign In](/auth?mode=login) or [Create an Account](/auth?mode=register) "
                f"for {DAILY_AI_LIMIT} daily prompts tailored to your wedding!"
            )
        return jsonify({
            "ok": False,
            "isGuest": not is_couple,
            "quotaExceeded": True,
            "chatCountToday": used_today,
            "dailyAiLimit": personal_limit,
            "error": err_msg,
        }), 429

    global_limit = get_global_daily_ai_limit()
    if get_global_ai_used_today(today) >= global_limit:
        if is_couple:
            commit_or_rollback()
        return jsonify({
            "ok": False,
            "isGuest": not is_couple,
            "quotaExceeded": True,
            "globalQuotaExceeded": True,
            "chatCountToday": used_today,
            "dailyAiLimit": personal_limit,
            "globalAiLimit": global_limit,
            "error": (
                "3a2belkon's shared daily AI concierge limit has been reached. "
                "All core planning tools remain active, and AI resets at 00:00 Beirut time."
            ),
        }), 429

    if gemini_client.contains_phone_pii(prompt):
        return jsonify({
            "ok": False,
            "isGuest": not is_couple,
            "piiBlocked": True,
            "chatCountToday": used_today,
            "dailyAiLimit": personal_limit,
            "error": "Privacy Guard: Guest phone numbers and PII are never transmitted to Gemini. Please ask your question without phone numbers.",
        }), 400

    _, rate = get_currency_prefs()
    providers_data, venues_data = serialize_public_catalog()

    couple_summary = None
    if is_couple:
        w = user.wedding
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

    if is_couple:
        user.chat_count_today += 1
        user.chat_quota_date = today
        new_count = user.chat_count_today
    else:
        new_count = increment_guest_ai_usage(today)

    if not commit_or_rollback():
        return jsonify({"ok": False, "error": "Could not save chat usage."}), 500

    return jsonify({
        "ok": True,
        "isGuest": not is_couple,
        "reply": reply,
        "chatCountToday": new_count,
        "dailyAiLimit": personal_limit,
    })
