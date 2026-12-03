"""
gemini_client.py -- Context-aware Google Gemini Wedding Concierge for 3a2belkon.

Calls the official Gemini Interactions API (/v1beta/interactions) with:
  - Free-tier eligible `gemini-4-hydrogen` (with automatic `gemini-3.5-flash-lite`
    rate-limit fallback and automatic remapping of retired `gemini-2.5-*` /
    `gemini-2.0-*` / `gemini-1.5-*` model strings),
  - `store=False` and `thinking_level="minimal"` for privacy and low latency,
  - A live, PII-free snapshot of 3a2belkon's PostgreSQL venue/vendor catalog,
    open/booked dates, and couple summary (never guest names or phone numbers).
"""
import logging
import os
import re
import requests

logger = logging.getLogger(__name__)

# A run of digits that may be split by spaces, dots, dashes or brackets
# (e.g. "03 123 456", "+961 3-123-456", "(01) 234567").
_DIGIT_RUN_RE = re.compile(r"\+?\d[\d\s.()\-]{4,20}\d")
_ISO_DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
_DEPRECATED_MODEL_PREFIXES = ("gemini-2.5", "gemini-2.0", "gemini-1.5")

DEFAULT_MODEL = "gemini-4-hydrogen"
FALLBACK_MODEL = "gemini-3.5-flash-lite"
INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
API_REVISION = "2026-05-20"
TIMEOUT = 15
OFFLINE_PREFIX = "(AI assistant unavailable right now, here is a built-in tip) "


def resolve_gemini_model(raw_model=None):
    """Return a current supported Gemini model, remapping retired 1.5/2.0/2.5 IDs to gemini-4-hydrogen."""
    candidate = str(raw_model if raw_model is not None else os.environ.get("GEMINI_MODEL", "")).strip().strip('"').strip("'")
    if candidate.startswith("models/"):
        candidate = candidate[len("models/"):]
    if not candidate:
        return DEFAULT_MODEL
    if any(candidate.lower().startswith(prefix) for prefix in _DEPRECATED_MODEL_PREFIXES):
        logger.info("Remapping deprecated GEMINI_MODEL=%s to %s", candidate, DEFAULT_MODEL)
        return DEFAULT_MODEL
    return candidate


def resolve_gemini_api_key():
    """Read GEMINI_API_KEY (or GOOGLE_API_KEY) from environment, stripping accidental quotes."""
    raw = os.environ.get("GEMINI_API_KEY", "").strip() or os.environ.get("GOOGLE_API_KEY", "").strip()
    return raw.strip('"').strip("'")


def contains_phone_pii(prompt_text):
    """Block prompts containing Lebanese phone numbers from leaving the server."""
    text = _ISO_DATE_RE.sub(" ", str(prompt_text or ""))  # wedding dates are not phones
    for run in _DIGIT_RUN_RE.findall(text):
        digits = re.sub(r"\D", "", run)
        if digits.startswith("00961"):
            digits = digits[5:]
        elif digits.startswith("961"):
            digits = digits[3:]
        if digits.startswith("0"):
            digits = digits[1:]
        # Lebanese numbers are 7-8 digits after the country code / leading 0
        if 7 <= len(digits) <= 8 and digits[0] in "13456789":
            return True
    return False


def build_site_context_block(site_url, venues_data, providers_data, couple_summary, lbp_rate):
    """
    Build a concise, PII-free knowledge block of the live 3a2belkon website
    (URLs, venues, contracted vendors, open/booked dates, and non-PII couple stats).
    Guest names and phone numbers are NEVER included here.
    """
    prov_by_code = {p["id"]: p["name"] for p in (providers_data or [])}
    venue_lines = []
    for v in (venues_data or []):
        prov_names = ", ".join(prov_by_code.get(c, c) for c in v.get("providers", []))
        booked_preview = ", ".join((v.get("booked") or [])[:6])
        venue_lines.append(
            f"- {v['name']} ({v['region']}, {v['setting']}, {v['cap']}): "
            f"from ${int(v['usd']):,} USD ({int(v['usd'] * lbp_rate):,} LBP); "
            f"next open {v['nextOpen']}; booked dates [{booked_preview}]; "
            f"contracted vendors: {prov_names}; map link: [{v['name']}](/map?venue={v['id']})"
        )

    prov_lines = [
        f"- {p['name']} ({p['cat']}, {p['city']}): ${int(p['price']):,} {p['unit']}"
        for p in (providers_data or [])
    ]

    # Sent to Gemini: no couple names, emails or RSVP token (the token lets anyone RSVP).
    if couple_summary:
        budget_val = float(couple_summary.get("budgetUsd") or 0)
        budget_str = f"${int(budget_val):,} USD" if budget_val > 0 else "TBD (not set yet)"
        couple_line = (
            f"Logged-in couple's wedding date: {couple_summary['date']} | "
            f"Region: {couple_summary['city']} | Target budget: {budget_str} | "
            f"Actual logged: ${int(couple_summary['spentUsd']):,} USD | "
            f"Shortlisted venues: {', '.join(couple_summary['shortlistedNames']) or 'None yet'} | "
            f"Attending seats: {couple_summary['attendingSeats']} | "
            f"Guest RSVP tab: [Guest List & RSVP](/dashboard?tab=guests)"
        )
    else:
        couple_line = (
            "Visitor status: Browsing 3a2belkon as a guest (not signed in yet — can explore "
            "[Venues Map](/map), [Venues Directory](/venues), and [Vendors Directory](/services), "
            "or [Create an Account](/auth?mode=register) / [Sign In](/auth?mode=login) to shortlist "
            "venues, track USD/LBP budgets, and message vendors)"
        )

    return (
        "LIVE 3A2BELKON WEBSITE NAVIGATION (always use Markdown clickable words [Label](/path), never raw URLs):\n"
        "- Home Page: [3a2belkon Home](/)\n"
        "- Interactive Venues Map: [Venues Map](/map)\n"
        "- Venues Directory: [Venues Directory](/venues)\n"
        "- Vendors Directory: [Vendors Directory](/services)\n"
        "- Couple Dashboard Tabs: [Venue Shortlist](/dashboard?tab=shortlist), "
        "[Guest List & RSVP](/dashboard?tab=guests), [Budget Tracker](/dashboard?tab=budget), "
        "[Bookings](/dashboard?tab=bookings), [Vendor Messages](/dashboard?tab=messages), "
        "[My Profile](/profile)\n"
        f"- Exchange Rate: 1 USD = {int(lbp_rate):,} LBP\n"
        f"- {couple_line}\n\n"
        "PUBLIC LEBANESE VENUES ON 3A2BELKON:\n"
        + "\n".join(venue_lines)
        + "\n\nCONTRACTED VENDORS ON 3A2BELKON:\n"
        + "\n".join(prov_lines)
    )


def _extract_interaction_text(payload):
    """Extract concatenated text from `model_output` steps of an Interaction response."""
    if not isinstance(payload, dict):
        return None
    direct = payload.get("output_text")
    if isinstance(direct, str) and direct.strip():
        return direct.strip()
    chunks = []
    for step in payload.get("steps") or []:
        if isinstance(step, dict) and step.get("type") == "model_output":
            for block in step.get("content") or []:
                if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                    chunks.append(str(block["text"]))
    text = "".join(chunks).strip()
    return text or None


def _call_gemini_interaction(api_key, model, system_instruction, prompt):
    headers = {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
        "Api-Revision": API_REVISION,
    }
    body = {
        "model": model,
        "system_instruction": system_instruction,
        "input": prompt,
        "store": False,
        "generation_config": {
            "thinking_level": "minimal",
            "max_output_tokens": 500,
        },
    }
    resp = requests.post(INTERACTIONS_URL, headers=headers, json=body, timeout=TIMEOUT)
    if resp.status_code != 200:
        logger.warning("Gemini Interactions API returned HTTP %s for model=%s", resp.status_code, model)
        return None, resp.status_code
    try:
        payload = resp.json()
    except ValueError:
        return None, 502
    return _extract_interaction_text(payload), 200


def ask_wedding_concierge(prompt_text, site_url, venues_data, providers_data, couple_summary, lbp_rate):
    """
    Answer a couple's wedding planning question using live 3a2belkon PostgreSQL
    catalog context via the Gemini Interactions API. Never transmits guest PII.
    """
    prompt = str(prompt_text or "").strip()[:300]
    clean_url = (os.environ.get("PUBLIC_SITE_URL", "").strip() or str(site_url or "").strip()).rstrip("/")
    api_key = resolve_gemini_api_key()
    primary_model = resolve_gemini_model()

    site_context = build_site_context_block(
        site_url=clean_url,
        venues_data=venues_data,
        providers_data=providers_data,
        couple_summary=couple_summary,
        lbp_rate=lbp_rate,
    )

    if api_key and prompt:
        visitor_context = (
            "The couple chatting with you is ALREADY signed in on 3a2belkon, so never tell them to 'log in'. "
            if couple_summary
            else (
                "The visitor chatting with you is exploring 3a2belkon as a guest (not signed in yet). "
                "Answer their question helpfully using live venue and vendor data, and when relevant "
                "mention they can [Create an Account](/auth?mode=register) or [Sign In](/auth?mode=login) "
                "to save venues, track USD/LBP budgets, and message vendors. "
            )
        )
        system_instruction = (
            "You are 3a2belkon AI, the official concierge for the Lebanese wedding planning atelier. "
            + visitor_context
            + "Use the live 3a2belkon website data below to give specific, accurate recommendations "
            "referencing actual venues, contracted vendors (Traiteur, Photographer, Zaffe), open dates, "
            "Raaboun (رعبون) deposit stages, and prices in both USD ($) and LBP (ل.ل.). "
            "IMPORTANT LINK RULE: Never output raw http/https URLs or bare /paths. Whenever you refer to "
            "a page, tab, or venue, ALWAYS format it as concise clickable words in Markdown with a relative "
            "path, e.g. [Venues Map](/map), [Orizon Byblos](/map?venue=v1), [Vendor Messages](/dashboard?tab=messages), "
            "[Budget Tracker](/dashboard?tab=budget), or [Guest List & RSVP](/dashboard?tab=guests). "
            "Keep answers under 110 words and never ask for or output personal guest phone numbers.\n\n"
            f"{site_context}"
        )
        models_to_try = [primary_model]
        if FALLBACK_MODEL != primary_model:
            models_to_try.append(FALLBACK_MODEL)
        for model_name in models_to_try:
            try:
                ans, status = _call_gemini_interaction(api_key, model_name, system_instruction, prompt)
                if ans:
                    return ans
                if status not in (404, 429, 500, 502, 503, 504):
                    break
            except requests.RequestException as exc:
                logger.warning("Gemini API request failed for model=%s (%s)", model_name, type(exc).__name__)
    elif not api_key:
        logger.warning("GEMINI_API_KEY is not configured; returning built-in offline concierge tip.")

    # Gemini not configured or unreachable: answer from built-in tips, clearly labelled
    return OFFLINE_PREFIX + _offline_answer(prompt, clean_url, venues_data, providers_data, couple_summary, lbp_rate)


def _offline_answer(prompt, clean_url, venues_data, providers_data, couple_summary, lbp_rate):
    """Built-in answers used when Gemini is unavailable (runs on the server only)."""
    _ = clean_url
    lower = prompt.lower()
    for v in (venues_data or []):
        if v["name"].lower() in lower or v["region"].lower() in lower:
            return (
                f"Explore [{v['name']}](/map?venue={v['id']}) in {v['region']} "
                f"({v['cap']}), starting at ${int(v['usd']):,} USD ({int(v['usd'] * lbp_rate):,} LBP) "
                f"with next open Saturday {v['nextOpen']}. Check its contracted Traiteur, Photo & Zaffe "
                "list in the [Venues Directory](/venues) or lock an open date on its Availability Calendar!"
            )
    if "raaboun" in lower or "deposit" in lower:
        return (
            "In Lebanon, estates and contracted Traiteurs typically take a 30–40% "
            "Raaboun (رعبون) deposit upon signing to lock your Saturday date, a second "
            "installment 3 weeks prior with your final headcount, and final settlement on wedding week."
        )
    if "traiteur" in lower or "cater" in lower or "food" in lower or "menu" in lower:
        traiteurs = [p["name"] for p in (providers_data or []) if p.get("cat") == "traiteur"][:3]
        names = ", ".join(traiteurs) or "our approved Lebanese traiteurs"
        return (
            f"Approved traiteurs on 3a2belkon include {names}. Filter the [Venues Map](/map) or "
            "[Venues Directory](/venues) by your preferred traiteur to see only estates where they "
            "are on the approved vendor list (liste agréée)."
        )
    if "photo" in lower or "film" in lower or "video" in lower:
        photos = [p["name"] for p in (providers_data or []) if p.get("cat") == "photographer"][:3]
        names = ", ".join(photos) or "our contracted photo & film teams"
        return (
            f"Contracted photo & film studios on 3a2belkon include {names}. Book 9–12 months ahead "
            "for peak Lebanese summer Saturdays and message studios directly in [Vendor Messages](/dashboard?tab=messages)."
        )
    if "zaffe" in lower or "dabke" in lower or "music" in lower or "entrance" in lower:
        zaffes = [p["name"] for p in (providers_data or []) if p.get("cat") == "zaffe"][:3]
        names = ", ".join(zaffes) or "our Zaffe & Dabke troupes"
        return (
            f"Approved Zaffe & Dabke troupes on 3a2belkon include {names}. Confirm sound curfews "
            "and fireworks rules with your shortlisted estate before locking your Zaffe package."
        )
    if "timeline" in lower or "when" in lower or "start" in lower or "checklist" in lower or "month" in lower:
        rsvp_target = f"/rsvp/{couple_summary['rsvpToken']}" if couple_summary else "/auth?mode=register"
        return (
            "Lebanese wedding timeline: 12+ months out lock your estate & contracted Traiteur on the [Venues Map](/map); "
            "9 months out book Photographer & Zaffe in the [Vendors Directory](/services); 3 months out share your "
            f"[Guest RSVP Page]({rsvp_target}); 3 weeks out finalize seating & dietary headcounts."
        )
    if "lbp" in lower or "usd" in lower or "currency" in lower or "budget" in lower or "cost" in lower:
        return (
            "Most Lebanese estates quote base packages in USD ($), while Valet, Zaffe tips, "
            "municipal permits, and smaller supplier items are often settled in Lebanese Pounds "
            f"(LBP ل.ل. — currently 1 USD = {int(lbp_rate):,} LBP in your [Budget Tracker](/dashboard?tab=budget))."
        )
    if "whatsapp" in lower or "rsvp" in lower or "link" in lower or "guest" in lower:
        if not couple_summary:
            return (
                'Sample WhatsApp RSVP note: "Mabrouk! Kindly confirm your attendance & dietary notes '
                'via our private 3a2belkon invitation link — عقبالكن!" '
                "[Create an Account](/auth?mode=register) to generate your private RSVP page."
            )
        date_part = f"on {couple_summary['date']} " if couple_summary["date"] and couple_summary["date"] != "TBD" else ""
        city_part = f"in {couple_summary['city']}" if couple_summary["city"] and couple_summary["city"] != "All of Lebanon" else "in Lebanon"
        return (
            f'Shareable WhatsApp note for {couple_summary["couple"]}: "Mabrouk! Join us {date_part}'
            f'{city_part}. Kindly confirm attendance & dietary notes via our '
            f'[Guest RSVP Page](/rsvp/{couple_summary["rsvpToken"]}) — عقبالكن!"'
        )
    if "map" in lower:
        return (
            "Open the [Venues Map](/map) to explore plotted Lebanese estates, filter by contracted "
            "Traiteur + Photographer + Zaffe, and plot your private custom off-map venues!"
        )
    if not couple_summary:
        return (
            "Explore Lebanese wedding estates on [3a2belkon Home](/) and the [Venues Map](/map), "
            "browse contracted Traiteurs, Photographers, and Zaffe troupes in the [Vendors Directory](/services), "
            "or [Create an Account](/auth?mode=register) to track USD/LBP Raaboun stages and guest RSVPs!"
        )
    budget_val = float(couple_summary.get("budgetUsd") or 0)
    budget_bit = f", budget ${int(budget_val):,} USD" if budget_val > 0 else ""
    return (
        f"For {couple_summary['couple']}'s celebration ({couple_summary['city']}{budget_bit}), "
        "explore matched estates on [3a2belkon Home](/) and the [Venues Map](/map), track USD/LBP "
        "Raaboun stages in your [Budget Tracker](/dashboard?tab=budget), or share your "
        f"[Guest RSVP Page](/rsvp/{couple_summary['rsvpToken']}) with guests!"
    )
