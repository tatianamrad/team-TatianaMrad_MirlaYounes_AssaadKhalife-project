"""
gemini_client.py -- Context-aware Google Gemini Wedding Concierge for 3a2belkon.

Gives Gemini BOTH:
  1. The live website URL (e.g. https://<your-app>.onrender.com/ and /map, with
     Gemini's url_context tool enabled on public HTTPS deployments), AND
  2. A live, privacy-safe snapshot of the website's PostgreSQL venue/vendor
     catalog, availability dates, and non-PII couple summary so the assistant can
     truly answer questions about 3a2belkon's venues, prices, contracts, and pages
     both locally (127.0.0.1) and on Render—without ever sending guest names or phones.
"""
import os
import re
import requests

# A run of digits that may be split by spaces, dots, dashes or brackets
# (e.g. "03 123 456", "+961 3-123-456", "(01) 234567").
_DIGIT_RUN_RE = re.compile(r"\+?\d[\d\s.()\-]{4,20}\d")
_ISO_DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
TIMEOUT = 10
OFFLINE_PREFIX = "(AI assistant unavailable right now, here is a built-in tip) "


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
            f"contracted vendors: {prov_names}; map link: {site_url}/map?venue={v['id']}"
        )

    prov_lines = [
        f"- {p['name']} ({p['cat']}, {p['city']}): ${int(p['price']):,} {p['unit']}"
        for p in (providers_data or [])
    ]

    # Sent to Gemini: no couple names, emails or RSVP token (the token lets anyone RSVP).
    couple_line = (
        f"Logged-in couple's wedding date: {couple_summary['date']} | "
        f"Region: {couple_summary['city']} | Target budget: ${int(couple_summary['budgetUsd']):,} USD | "
        f"Actual logged: ${int(couple_summary['spentUsd']):,} USD | "
        f"Shortlisted venues: {', '.join(couple_summary['shortlistedNames']) or 'None yet'} | "
        f"Attending seats: {couple_summary['attendingSeats']} | "
        f"Guest RSVP page: {site_url}/rsvp/<the couple's private token, shown on their dashboard>"
    )

    return (
        f"LIVE 3A2BELKON WEBSITE ACCESS:\n"
        f"- About & Features Home Page: {site_url}/\n"
        f"- Full-View Venues Map & Pull-Up List Page: {site_url}/map\n"
        f"- Couple Login & Register Page: {site_url}/auth\n"
        f"- Couple Planning Dashboard Page: {site_url}/dashboard\n"
        f"- Exchange Rate: 1 USD = {int(lbp_rate):,} LBP\n"
        f"- {couple_line}\n\n"
        f"PUBLIC LEBANESE VENUES ON 3A2BELKON:\n"
        + "\n".join(venue_lines)
        + "\n\nCONTRACTED VENDORS ON 3A2BELKON:\n"
        + "\n".join(prov_lines)
    )


def _call_gemini_http(api_key, model, system_instruction, prompt, use_url_context=False):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    body = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"maxOutputTokens": 260, "temperature": 0.4},
    }
    if use_url_context:
        body["tools"] = [{"url_context": {}}]

    resp = requests.post(url, params={"key": api_key}, json=body, timeout=TIMEOUT)
    if resp.status_code != 200:
        return None
    candidates = (resp.json() or {}).get("candidates") or []
    if not candidates:
        return None
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts).strip()
    return text or None


def ask_wedding_concierge(prompt_text, site_url, venues_data, providers_data, couple_summary, lbp_rate):
    """
    Answer a couple's wedding planning question using live 3a2belkon site URL +
    PostgreSQL catalog context. Never transmits guest names or phone numbers.
    """
    prompt = str(prompt_text or "").strip()[:300]
    clean_url = (os.environ.get("PUBLIC_SITE_URL", "").strip() or str(site_url or "").strip()).rstrip("/")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    site_context = build_site_context_block(
        site_url=clean_url,
        venues_data=venues_data,
        providers_data=providers_data,
        couple_summary=couple_summary,
        lbp_rate=lbp_rate,
    )

    if api_key and prompt:
        system_instruction = (
            f"You are 3a2belkon AI, the official concierge for the Lebanese wedding planning "
            f"website at {clean_url}/ (full-view map at {clean_url}/map, login/register at "
            f"{clean_url}/auth, and couple dashboard at {clean_url}/dashboard). "
            "Use the live 3a2belkon website data below (and url_context when reachable) to give "
            "specific, accurate recommendations referencing actual venues, contracted vendors "
            "(Traiteur, Photographer, Zaffe), open dates, Raaboun (رعبون) deposit stages, "
            "prices in both USD ($) and LBP (ل.ل.), and exact site paths (/map, /dashboard, /rsvp/<token>). "
            "All providers are contacted exclusively inside 3a2belkon by logged-in couples (/dashboard?tab=messages). "
            "Keep answers under 110 words and never ask for or output personal guest phone numbers.\n\n"
            f"{site_context}"
        )
        try:
            # Enable Gemini's native url_context tool when running on a public HTTPS URL (e.g. Render)
            if clean_url.startswith("https://"):
                ans = _call_gemini_http(api_key, model, system_instruction, prompt, use_url_context=True)
                if ans:
                    return ans
            ans = _call_gemini_http(api_key, model, system_instruction, prompt, use_url_context=False)
            if ans:
                return ans
        except requests.RequestException:
            pass

    # Gemini not configured or unreachable: answer from built-in tips, clearly labelled
    return OFFLINE_PREFIX + _offline_answer(prompt, clean_url, venues_data, couple_summary, lbp_rate)


def _offline_answer(prompt, clean_url, venues_data, couple_summary, lbp_rate):
    """Built-in answers used when Gemini is unavailable (runs on the server only)."""
    lower = prompt.lower()
    for v in (venues_data or []):
        if v["name"].lower() in lower or v["region"].lower() in lower:
            return (
                f"On 3a2belkon ({clean_url}/map?venue={v['id']}), {v['name']} in {v['region']} "
                f"({v['cap']}) starts at ${int(v['usd']):,} USD ({int(v['usd'] * lbp_rate):,} LBP) "
                f"with next open Saturday {v['nextOpen']}. Check its contracted Traiteur, Photo & Zaffe "
                "list in the directory or lock an open date on its Availability Calendar!"
            )
    if "raaboun" in lower or "deposit" in lower:
        return (
            "In Lebanon, estates and contracted Traiteurs typically take a 30–40% "
            "Raaboun (رعبون) deposit upon signing to lock your Saturday date, a second "
            "installment 3 weeks prior with your final headcount, and final settlement on wedding week."
        )
    if "lbp" in lower or "usd" in lower or "currency" in lower:
        return (
            f"Most Lebanese estates quote base packages in USD ($), while Valet, Zaffe tips, "
            f"municipal permits, and smaller supplier items are often settled in Lebanese Pounds "
            f"(LBP ل.ل. — currently 1 USD = {int(lbp_rate):,} LBP on {clean_url}/)."
        )
    if "whatsapp" in lower or "rsvp" in lower or "link" in lower:
        return (
            f'Shareable WhatsApp note for {couple_summary["couple"]}: "Mabrouk! Join us on '
            f'{couple_summary["date"]} in {couple_summary["city"]}. Kindly confirm attendance & '
            f'dietary notes via our private 3a2belkon link: {clean_url}/rsvp/{couple_summary["rsvpToken"]} — عقبالكن!"'
        )
    if "map" in lower:
        return (
            f"Open {clean_url}/map to explore plotted Lebanese estates, filter by contracted "
            "Traiteur + Photographer + Zaffe, and plot your private custom off-map venues!"
        )
    return (
        f"For {couple_summary['couple']}'s celebration ({couple_summary['city']}, budget "
        f"${int(couple_summary['budgetUsd']):,} USD), explore matched estates on {clean_url}/ "
        f"and {clean_url}/map, track USD/LBP Raaboun stages in your Budget tab, or share "
        f"{clean_url}/rsvp/{couple_summary['rsvpToken']} with guests!"
    )
