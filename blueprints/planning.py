"""blueprints/planning.py -- Couple dashboard, guests, budget, shortlist, RSVP link, AI chat."""
import re
from decimal import Decimal, InvalidOperation

from flask import Blueprint, jsonify, render_template, request

from helpers import (
    DAILY_AI_LIMIT,
    generate_rsvp_token,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    login_required,
    serialize_couple_workspace,
    serialize_public_catalog,
    verify_csrf,
)
from models import BudgetItem, Guest, SavedVenue, VenueCatalog, Wedding, db
from validators import VALID_REGIONS, clean_iso_date

planning_bp = Blueprint("planning", __name__)

TABS = ("shortlist", "guests", "budget", "bookings", "messages")
STAGES = ["Planned", "Raaboun Paid", "Settled"]
GUEST_STATUSES = ("pending", "attending", "declined")


# ---------- small helpers ----------
def _data():
    return request.get_json(silent=True) or request.form


def _ok(user, **extra):
    return jsonify({"ok": True, "couple": serialize_couple_workspace(user), **extra})


def _err(msg, code=400, **extra):
    return jsonify({"ok": False, "error": msg, **extra}), code


def _to_usd(amount, curr):
    _, rate = get_currency_prefs()
    try:
        v = max(Decimal("0"), Decimal(str(amount or 0)))
    except (InvalidOperation, ValueError):
        v = Decimal("0")
    if curr == "LBP":
        v = v / Decimal(str(rate))
    return v.quantize(Decimal("0.01"))


def normalize_phone(raw):
    """'03 712 490' / '+961 70 222 333' -> '+961 3712490' ; None if it doesn't look Lebanese."""
    digits = re.sub(r"\D", "", str(raw or ""))
    if digits.startswith("00961"):
        digits = digits[5:]
    elif digits.startswith("961"):
        digits = digits[3:]
    digits = digits.lstrip("0")
    return f"+961 {digits}" if len(digits) in (7, 8) else None


def _plus_ones(raw):
    try:
        return max(0, min(10, int(raw)))
    except (TypeError, ValueError):
        return 0


# ---------- dashboard page ----------
@planning_bp.route("/dashboard")
@login_required
def couple_dashboard():
    user = get_current_user()
    curr, rate = get_currency_prefs()
    providers, venues = serialize_public_catalog()
    tab = request.args.get("tab", "shortlist")
    bootstrap = {
        "signedIn": True,
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "providers": providers,
        "venues": venues,
        "couple": serialize_couple_workspace(user),
        "activeTab": tab if tab in TABS else "shortlist",
    }
    return render_template("dashboard.html", page_bootstrap=bootstrap)


# ---------- public guest RSVP page (no account) ----------
@planning_bp.route("/rsvp/<token>", methods=["GET", "POST"])
def guest_rsvp(token):
    w = Wedding.query.filter_by(rsvp_token=token).first()
    ctx = {"wedding": w, "csrf_token": get_csrf_token(), "error": None, "submitted": False, "guest_name": ""}
    if not w:
        ctx["error"] = "This RSVP link is invalid or has been replaced. Please ask the couple for their latest link."
        return render_template("rsvp.html", **ctx), 404

    if request.method == "POST":
        verify_csrf()
        name = request.form.get("name", "").strip()[:180]
        phone = normalize_phone(request.form.get("phone"))
        status = request.form.get("status", "attending")
        if not w.rsvp_open:
            ctx["error"] = "Online RSVPs are closed for this invitation."
        elif not name:
            ctx["error"] = "Please enter your full name."
        elif not phone:
            ctx["error"] = "Please enter a valid Lebanese mobile number."
        elif status not in ("attending", "declined"):
            ctx["error"] = "Please choose attending or declining."
        else:
            guest = Guest.query.filter_by(wedding_id=w.id, phone=phone).first()
            if not guest:
                guest = Guest(wedding_id=w.id, phone=phone, name=name)
                db.session.add(guest)
            guest.name = name
            guest.rsvp_status = status
            guest.plus_ones = _plus_ones(request.form.get("plus_ones")) if status == "attending" else 0
            guest.dietary_notes = request.form.get("dietary_notes", "").strip()[:255] or "None"
            db.session.commit()
            ctx.update(submitted=True, guest_name=name)
    return render_template("rsvp.html", **ctx)


# ---------- shortlist ----------
@planning_bp.route("/shortlist/toggle", methods=["POST"])
@login_required
def shortlist_toggle():
    verify_csrf()
    user = get_current_user()
    code = str(_data().get("venue_code", "")).strip()
    venue = VenueCatalog.query.filter_by(code=code).first()
    if not venue:
        return _err("Venue not found.", 404)
    existing = SavedVenue.query.filter_by(wedding_id=user.wedding.id, source="directory", venue_code=code).first()
    if existing:
        db.session.delete(existing)
    else:
        db.session.add(SavedVenue(
            wedding_id=user.wedding.id, source="directory", venue_code=code,
            name=venue.name, town=venue.region, lat=venue.lat, lon=venue.lon,
        ))
    db.session.commit()
    return _ok(user)


@planning_bp.route("/shortlist/custom", methods=["POST"])
@login_required
def shortlist_custom():
    verify_csrf()
    user = get_current_user()
    d = _data()
    name = str(d.get("name", "")).strip()[:200]
    town = str(d.get("town", "")).strip()[:200]
    if not name or not town:
        return _err("Please enter a venue name and a village or district.")
    # TODO: geocode `town` (e.g. via api_client / Geoapify) and fill lat/lon so it plots on the map.
    db.session.add(SavedVenue(
        wedding_id=user.wedding.id, source="custom", name=name, town=town,
        notes=str(d.get("notes", "")).strip() or "Private family property",
    ))
    db.session.commit()
    return _ok(user)


@planning_bp.route("/shortlist/<int:row_id>/delete", methods=["POST"])
@login_required
def shortlist_delete(row_id):
    verify_csrf()
    user = get_current_user()
    row = SavedVenue.query.filter_by(id=row_id, wedding_id=user.wedding.id).first()
    if not row:
        return _err("Venue not found.", 404)
    db.session.delete(row)
    db.session.commit()
    return _ok(user)


# ---------- guests ----------
@planning_bp.route("/guests/add", methods=["POST"])
@login_required
def guests_add():
    verify_csrf()
    user = get_current_user()
    d = _data()
    name = str(d.get("name", "")).strip()[:180]
    phone = normalize_phone(d.get("phone"))
    status = str(d.get("status", "pending"))
    if not name:
        return _err("Please enter the guest's name.")
    if not phone:
        return _err("Please enter a valid Lebanese phone number.")
    if status not in GUEST_STATUSES:
        status = "pending"
    if Guest.query.filter_by(wedding_id=user.wedding.id, phone=phone).first():
        return _err("A guest with this phone number is already on your list.", 409)
    db.session.add(Guest(
        wedding_id=user.wedding.id, name=name, phone=phone, rsvp_status=status,
        plus_ones=_plus_ones(d.get("plus_ones")),
        dietary_notes=str(d.get("dietary_notes", "")).strip()[:255] or "None",
    ))
    db.session.commit()
    return _ok(user)


@planning_bp.route("/guests/<int:guest_id>/delete", methods=["POST"])
@login_required
def guests_delete(guest_id):
    verify_csrf()
    user = get_current_user()
    g = Guest.query.filter_by(id=guest_id, wedding_id=user.wedding.id).first()
    if not g:
        return _err("Guest not found.", 404)
    db.session.delete(g)
    db.session.commit()
    return _ok(user)


# ---------- budget ----------
@planning_bp.route("/budget/add", methods=["POST"])
@login_required
def budget_add():
    verify_csrf()
    user = get_current_user()
    d = _data()
    title = str(d.get("title", "")).strip()[:240]
    if not title:
        return _err("Please describe this expense.")
    curr = str(d.get("currency", "USD")).upper()
    stage = str(d.get("stage", "Planned"))
    db.session.add(BudgetItem(
        wedding_id=user.wedding.id,
        category=str(d.get("category", "Venue")).strip()[:100] or "Venue",
        title=title,
        estimated_usd=_to_usd(d.get("estimated"), curr),
        actual_usd=_to_usd(d.get("actual"), curr),
        payment_status=stage if stage in STAGES else "Planned",
    ))
    db.session.commit()
    return _ok(user)


@planning_bp.route("/budget/<int:item_id>/cycle", methods=["POST"])
@login_required
def budget_cycle(item_id):
    verify_csrf()
    user = get_current_user()
    b = BudgetItem.query.filter_by(id=item_id, wedding_id=user.wedding.id).first()
    if not b:
        return _err("Expense line not found.", 404)
    i = STAGES.index(b.payment_status) if b.payment_status in STAGES else -1
    b.payment_status = STAGES[(i + 1) % len(STAGES)]
    db.session.commit()
    return _ok(user)


@planning_bp.route("/budget/<int:item_id>/delete", methods=["POST"])
@login_required
def budget_delete(item_id):
    verify_csrf()
    user = get_current_user()
    b = BudgetItem.query.filter_by(id=item_id, wedding_id=user.wedding.id).first()
    if not b:
        return _err("Expense line not found.", 404)
    db.session.delete(b)
    db.session.commit()
    return _ok(user)


# ---------- wedding profile / RSVP link ----------
@planning_bp.route("/wedding/rsvp-toggle", methods=["POST"])
@login_required
def rsvp_toggle():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_open = not user.wedding.rsvp_open
    db.session.commit()
    return _ok(user)


@planning_bp.route("/wedding/rsvp-rotate", methods=["POST"])
@login_required
def rsvp_rotate():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_token = generate_rsvp_token()
    db.session.commit()
    return _ok(user)


@planning_bp.route("/wedding/update", methods=["POST"])
@login_required
def wedding_update():
    verify_csrf()
    user = get_current_user()
    w, d = user.wedding, _data()
    w.couple_names = str(d.get("couple_names", w.couple_names)).strip()[:180] or w.couple_names
    w.wedding_date = clean_iso_date(d.get("wedding_date"), w.wedding_date)
    city = str(d.get("city", w.city)).strip()
    w.city = city if city in VALID_REGIONS else w.city
    w.budget_total_usd = max(Decimal("500.00"), _to_usd(d.get("budget_total", 35000), str(d.get("currency", "USD")).upper()))
    db.session.commit()
    return _ok(user)


# ---------- AI concierge ----------
PII_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+|(?:\+?\d[\s-]?){7,}")


@planning_bp.route("/chat", methods=["POST"])
@login_required
def chat():
    verify_csrf()
    user = get_current_user()
    prompt = str(_data().get("prompt", "")).strip()[:300]
    if not prompt:
        return _err("Please type a question.")
    count = int(user.chat_count_today)
    if count >= DAILY_AI_LIMIT:
        return _err("Daily AI limit reached. Try again tomorrow.", 429, chatCountToday=count)
    if PII_RE.search(prompt):
        return _err("Please remove phone numbers and emails from your question.", 400,
                    piiBlocked=True, chatCountToday=count)
    user.chat_count_today = count + 1
    db.session.commit()
    # TODO: call the Gemini API here and return its text instead of this placeholder.
    reply = "The AI concierge isn't connected yet. Your team still needs to plug in the Gemini API call in /chat."
    return jsonify({"ok": True, "reply": reply, "chatCountToday": user.chat_count_today})
