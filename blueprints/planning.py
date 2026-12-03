"""
blueprints/planning.py -- Couple Planning Dashboard, Shortlist, Guests,
Isolated /rsvp/<token> & USD/LBP Raaboun Budget (with OWASP A01 IDOR protection).
"""
from decimal import Decimal, InvalidOperation
import re

from flask import Blueprint, jsonify, render_template, request, session

import api_client
from helpers import (
    commit_or_rollback,
    generate_rsvp_token,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    get_max_guests_per_wedding,
    get_stored_geoapify_key,
    limiter,
    login_required,
    require_wedding_ownership,
    serialize_couple_workspace,
    serialize_public_catalog,
    verify_csrf,
    wants_json,
)
from models import BudgetItem, Guest, SavedVenue, VenueCatalog, Wedding, db
from seed_data import hydrate_missing_coordinates_via_geoapify
from validators import (
    VALID_REGIONS,
    VALID_SHORTLIST_STATUSES,
    VALID_WEDDING_REGIONS,
    clean_iso_date,
    clean_shortlist_rating,
)

planning_bp = Blueprint("planning", __name__)

TABS = ("shortlist", "guests", "budget", "bookings", "messages")
STAGES = ["Planned", "Raaboun Paid", "Settled"]
GUEST_STATUSES = ("pending", "attending", "declined")


def _data():
    return request.get_json(silent=True) or request.form


def _ok(user, **extra):
    return jsonify({"ok": True, "couple": serialize_couple_workspace(user), **extra})


def _err(msg, code=400, **extra):
    return jsonify({"ok": False, "error": msg, **extra}), code


MAX_BUDGET_ITEM_USD = Decimal("9999999999.99")


def _to_usd(amount, curr):
    _, rate = get_currency_prefs()
    try:
        v = max(Decimal("0"), Decimal(str(amount or 0)))
    except (InvalidOperation, ValueError):
        v = Decimal("0")
    if curr == "LBP":
        v = v / Decimal(str(rate))
    return min(MAX_BUDGET_ITEM_USD, v.quantize(Decimal("0.01")))


def normalize_phone(raw):
    """'03 712 490' / '+961 70 222 333' -> '+9613712490' ; None if invalid."""
    digits = re.sub(r"\D", "", str(raw or ""))
    if digits.startswith("00961"):
        digits = digits[5:]
    elif digits.startswith("961"):
        digits = digits[3:]
    digits = digits.lstrip("0")
    return f"+961{digits}" if len(digits) in (7, 8) else None


def _plus_ones(raw):
    try:
        return max(0, min(10, int(raw)))
    except (TypeError, ValueError):
        return 0


# ---------- Dashboard Page ----------
@planning_bp.route("/dashboard")
@login_required
def couple_dashboard():
    stored_key = get_stored_geoapify_key()
    hydrate_missing_coordinates_via_geoapify(custom_api_key=stored_key)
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


# ---------- Public Guest RSVP Page (Isolated Actor 3) ----------
@planning_bp.route("/rsvp/<token>", methods=["GET", "POST"])
@limiter.limit("20 per minute", methods=["POST"])
def guest_rsvp(token):
    w = Wedding.query.filter_by(rsvp_token=str(token).strip()).first()
    ctx = {
        "wedding": w,
        "csrf_token": get_csrf_token(),
        "error": None,
        "submitted": False,
        "guest_name": "",
    }
    if not w:
        err_msg = "This RSVP link is invalid or has been replaced. Please ask the couple for their latest link."
        if wants_json():
            return _err(err_msg, 404)
        ctx["error"] = err_msg
        return render_template("rsvp.html", **ctx), 404

    if request.method == "POST":
        verify_csrf()
        payload = _data()
        name = str(payload.get("name", "")).strip()[:180]
        phone = normalize_phone(payload.get("phone"))
        status = str(payload.get("status", "attending")).strip()

        if not w.rsvp_open:
            err_msg = "Online RSVPs are closed for this invitation."
            if wants_json():
                return _err(err_msg, 403)
            ctx["error"] = err_msg
        elif not name:
            err_msg = "Please enter your full name."
            if wants_json():
                return _err(err_msg, 400)
            ctx["error"] = err_msg
        elif not phone:
            err_msg = "Please enter a valid Lebanese mobile number."
            if wants_json():
                return _err(err_msg, 400)
            ctx["error"] = err_msg
        elif status not in ("attending", "declined"):
            err_msg = "Please choose attending or declining."
            if wants_json():
                return _err(err_msg, 400)
            ctx["error"] = err_msg
        else:
            guest = Guest.query.filter_by(wedding_id=w.id, phone=phone).first()
            max_guests = get_max_guests_per_wedding()
            if not guest and Guest.query.filter_by(wedding_id=w.id).count() >= max_guests:
                err_msg = (
                    f"This wedding guest list has reached its maximum capacity ({max_guests} households). "
                    "Please contact the couple directly."
                )
                if wants_json():
                    return _err(err_msg, 403, guestCapReached=True)
                ctx["error"] = err_msg
                return render_template("rsvp.html", **ctx), 403
            if not guest:
                guest = Guest(wedding_id=w.id, phone=phone, name=name)
                db.session.add(guest)
            guest.name = name
            guest.rsvp_status = status
            guest.plus_ones = _plus_ones(payload.get("plus_ones")) if status == "attending" else 0
            guest.dietary_notes = str(payload.get("dietary_notes", "")).strip()[:255] or "None"
            if not commit_or_rollback():
                if wants_json():
                    return _err("Could not save RSVP right now. Please try again.", 500)
                ctx["error"] = "Could not save RSVP right now. Please try again."
                return render_template("rsvp.html", **ctx), 500

            if wants_json():
                return jsonify({
                    "ok": True,
                    "message": f"Thank you, {name}! Your private RSVP has been sent to {w.couple_names}.",
                })
            ctx.update(submitted=True, guest_name=name)

    if wants_json() and request.method == "GET":
        return jsonify({
            "ok": True,
            "couple": w.couple_names,
            "date": w.wedding_date,
            "city": w.city,
            "rsvpOpen": bool(w.rsvp_open),
            "token": w.rsvp_token,
        })
    return render_template("rsvp.html", **ctx)


# ---------- Shortlist ----------
@planning_bp.route("/shortlist/toggle", methods=["POST"])
@login_required
def shortlist_toggle():
    verify_csrf()
    user = get_current_user()
    d = _data()
    code = str(d.get("venue_code", "")).strip()
    venue = VenueCatalog.query.filter_by(code=code).first()
    if not venue:
        return _err("Venue not found.", 404)

    raw_status = str(d.get("status", "shortlisted")).strip()
    status_val = raw_status if raw_status in VALID_SHORTLIST_STATUSES else "shortlisted"
    rating_val = clean_shortlist_rating(d.get("rating"))

    existing = SavedVenue.query.filter_by(
        wedding_id=user.wedding.id, source="directory", venue_code=code
    ).first()
    if existing:
        db.session.delete(existing)
        action = "removed"
    else:
        db.session.add(
            SavedVenue(
                wedding_id=user.wedding.id,
                source="directory",
                venue_code=code,
                api_place_id=venue.api_place_id,
                name=venue.name,
                town=venue.region,
                lat=venue.lat,
                lon=venue.lon,
                notes=venue.setting,
                status=status_val,
                rating=rating_val,
            )
        )
        action = "saved"

    if not commit_or_rollback():
        return _err("Could not update shortlist.", 500)
    return _ok(user, action=action, venueName=venue.name)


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

    stored_key = get_stored_geoapify_key()
    geo = api_client.geocode_lebanon(f"{name}, {town}, Lebanon", custom_api_key=stored_key)
    if not geo:
        geo = api_client.geocode_lebanon(f"{town}, Lebanon", custom_api_key=stored_key)

    raw_status = str(d.get("status", "shortlisted")).strip()
    status_val = raw_status if raw_status in VALID_SHORTLIST_STATUSES else "shortlisted"
    rating_val = clean_shortlist_rating(d.get("rating"))

    db.session.add(
        SavedVenue(
            wedding_id=user.wedding.id,
            source="custom",
            venue_code=None,
            api_place_id=geo["place_id"] if geo else None,
            name=name,
            town=town,
            lat=geo["lat"] if geo else None,
            lon=geo["lon"] if geo else None,
            notes=str(d.get("notes", "")).strip()[:500] or "Private family property",
            status=status_val,
            rating=rating_val,
        )
    )
    if not commit_or_rollback():
        return _err("Could not save custom venue.", 500)
    return _ok(
        user,
        geocoded=bool(geo),
        lat=geo["lat"] if geo else None,
        lon=geo["lon"] if geo else None,
    )


@planning_bp.route("/shortlist/<int:row_id>/update", methods=["POST"])
@planning_bp.route("/shortlist/<int:row_id>/edit", methods=["POST"])
@login_required
def shortlist_update_item(row_id):
    verify_csrf()
    user = get_current_user()
    sv, not_found = require_wedding_ownership(SavedVenue, row_id, user, label="Shortlist item")
    if not_found:
        return not_found

    d = _data()
    if "status" in d:
        st = str(d.get("status", "")).strip()
        if st not in VALID_SHORTLIST_STATUSES:
            return _err("Invalid shortlist status.", 400)
        sv.status = st
    if "rating" in d:
        raw_r = d.get("rating")
        if raw_r in (None, "", 0, "0"):
            sv.rating = None
        else:
            parsed_r = clean_shortlist_rating(raw_r)
            if parsed_r is None:
                return _err("Rating must be between 1 and 5.", 400)
            sv.rating = parsed_r
    if "notes" in d:
        sv.notes = str(d.get("notes", "")).strip()[:500]
    if sv.source == "custom":
        if "name" in d:
            new_name = str(d.get("name", "")).strip()[:200]
            if not new_name:
                return _err("Please enter a venue name.", 400)
            sv.name = new_name
        if "town" in d:
            new_town = str(d.get("town", "")).strip()[:200]
            if not new_town:
                return _err("Please enter a village or district.", 400)
            sv.town = new_town

    if not commit_or_rollback():
        return _err("Could not update shortlist item.", 500)
    return _ok(user)


@planning_bp.route("/shortlist/<int:row_id>/delete", methods=["POST"])
@login_required
def shortlist_delete(row_id):
    verify_csrf()
    user = get_current_user()
    row, not_found = require_wedding_ownership(SavedVenue, row_id, user, label="Venue")
    if not_found:
        return not_found
    db.session.delete(row)
    if not commit_or_rollback():
        return _err("Could not delete shortlist item.", 500)
    return _ok(user)


# ---------- Guests ----------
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

    existing = Guest.query.filter_by(wedding_id=user.wedding.id, phone=phone).first()
    max_guests = get_max_guests_per_wedding()
    if not existing and Guest.query.filter_by(wedding_id=user.wedding.id).count() >= max_guests:
        return _err(f"Your guest list has reached the maximum of {max_guests} households.", 400)
    if existing:
        existing.name = name
        existing.rsvp_status = status
        existing.plus_ones = _plus_ones(d.get("plus_ones"))
        existing.dietary_notes = str(d.get("dietary_notes", "")).strip()[:255] or "None"
    else:
        db.session.add(
            Guest(
                wedding_id=user.wedding.id,
                name=name,
                phone=phone,
                rsvp_status=status,
                plus_ones=_plus_ones(d.get("plus_ones")),
                dietary_notes=str(d.get("dietary_notes", "")).strip()[:255] or "None",
            )
        )
    if not commit_or_rollback():
        return _err("Could not save guest.", 500)
    return _ok(user)


@planning_bp.route("/guests/<int:guest_id>/edit", methods=["POST"])
@login_required
def guests_edit(guest_id):
    verify_csrf()
    user = get_current_user()
    guest, not_found = require_wedding_ownership(Guest, guest_id, user, label="Guest")
    if not_found:
        return not_found

    d = _data()
    name = str(d.get("name", guest.name)).strip()[:180]
    phone = normalize_phone(d.get("phone", guest.phone))
    status = str(d.get("status", guest.rsvp_status)).strip()
    if not name:
        return _err("Please enter the guest's name.", 400)
    if not phone:
        return _err("Please enter a valid Lebanese phone number.", 400)
    if status not in GUEST_STATUSES:
        return _err("Invalid RSVP status.", 400)

    clash = Guest.query.filter(
        Guest.wedding_id == user.wedding.id,
        Guest.phone == phone,
        Guest.id != guest.id,
    ).first()
    if clash is not None:
        return _err("Another guest on your list already uses this phone number.", 409)

    guest.name = name
    guest.phone = phone
    guest.rsvp_status = status
    if "plus_ones" in d:
        guest.plus_ones = 0 if status == "declined" else _plus_ones(d.get("plus_ones"))
    elif status == "declined":
        guest.plus_ones = 0
    if "dietary_notes" in d:
        guest.dietary_notes = str(d.get("dietary_notes", "")).strip()[:255] or "None"

    if not commit_or_rollback():
        return _err("Could not update guest.", 500)
    return _ok(user)


@planning_bp.route("/guests/<int:guest_id>/delete", methods=["POST"])
@login_required
def guests_delete(guest_id):
    verify_csrf()
    user = get_current_user()
    guest, not_found = require_wedding_ownership(Guest, guest_id, user, label="Guest")
    if not_found:
        return not_found
    db.session.delete(guest)
    if not commit_or_rollback():
        return _err("Could not remove guest.", 500)
    return _ok(user)


# ---------- Budget ----------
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
    db.session.add(
        BudgetItem(
            wedding_id=user.wedding.id,
            category=str(d.get("category", "Venue")).strip()[:100] or "Venue",
            title=title,
            estimated_usd=_to_usd(d.get("estimated"), curr),
            actual_usd=_to_usd(d.get("actual"), curr),
            payment_status=stage if stage in STAGES else "Planned",
        )
    )
    if not commit_or_rollback():
        return _err("Could not add expense line.", 500)
    return _ok(user)


@planning_bp.route("/budget/<int:item_id>/edit", methods=["POST"])
@login_required
def budget_edit(item_id):
    verify_csrf()
    user = get_current_user()
    b, not_found = require_wedding_ownership(BudgetItem, item_id, user, label="Expense line")
    if not_found:
        return not_found

    d = _data()
    title = str(d.get("title", b.title)).strip()[:240]
    if not title:
        return _err("Please describe this expense.", 400)
    category = str(d.get("category", b.category)).strip()[:100]
    if not category:
        return _err("Please choose a category.", 400)
    curr = str(d.get("currency", "USD")).upper()
    if curr not in ("USD", "LBP"):
        curr = "USD"
    stage = str(d.get("stage", d.get("payment_status", b.payment_status))).strip()
    if stage not in STAGES:
        return _err("Invalid payment stage.", 400)

    b.title = title
    b.category = category
    if "estimated" in d or "est" in d:
        raw_est = d.get("estimated") if "estimated" in d else d.get("est")
        b.estimated_usd = _to_usd(raw_est, curr)
    if "actual" in d or "act" in d:
        raw_act = d.get("actual") if "actual" in d else d.get("act")
        b.actual_usd = _to_usd(raw_act, curr)
    b.payment_status = stage

    if not commit_or_rollback():
        return _err("Could not update expense line.", 500)
    return _ok(user)


@planning_bp.route("/budget/<int:item_id>/cycle", methods=["POST"])
@login_required
def budget_cycle(item_id):
    verify_csrf()
    user = get_current_user()
    b, not_found = require_wedding_ownership(BudgetItem, item_id, user, label="Expense line")
    if not_found:
        return not_found
    i = STAGES.index(b.payment_status) if b.payment_status in STAGES else -1
    b.payment_status = STAGES[(i + 1) % len(STAGES)]
    if not commit_or_rollback():
        return _err("Could not update expense stage.", 500)
    return _ok(user, stage=b.payment_status)


@planning_bp.route("/budget/<int:item_id>/delete", methods=["POST"])
@login_required
def budget_delete(item_id):
    verify_csrf()
    user = get_current_user()
    b, not_found = require_wedding_ownership(BudgetItem, item_id, user, label="Expense line")
    if not_found:
        return not_found
    db.session.delete(b)
    if not commit_or_rollback():
        return _err("Could not delete expense line.", 500)
    return _ok(user)


# ---------- Wedding Profile / RSVP Link ----------
@planning_bp.route("/wedding/rsvp-toggle", methods=["POST"])
@login_required
def rsvp_toggle():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_open = not bool(user.wedding.rsvp_open)
    if not commit_or_rollback():
        return _err("Could not toggle RSVP link.", 500)
    return _ok(user)


@planning_bp.route("/wedding/rsvp-rotate", methods=["POST"])
@login_required
def rsvp_rotate():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_token = generate_rsvp_token()
    if not commit_or_rollback():
        return _err("Could not rotate RSVP link.", 500)
    return _ok(user)


@planning_bp.route("/wedding/update", methods=["POST"])
@login_required
def wedding_update():
    verify_csrf()
    user = get_current_user()
    w, d = user.wedding, _data()
    names = str(d.get("couple_names", w.couple_names)).strip()[:180] or w.couple_names
    w.couple_names = names
    account_name = str(d.get("account_name", "")).strip()[:160]
    user.name = account_name or names
    if "wedding_date" in d:
        raw_date = str(d.get("wedding_date") or "").strip()
        w.wedding_date = "TBD" if not raw_date else clean_iso_date(raw_date, w.wedding_date)
    city = str(d.get("city", w.city)).strip()
    if city in VALID_WEDDING_REGIONS:
        w.city = city
    curr_choice = str(d.get("currency", "USD")).strip().upper()
    if "budget_total" in d:
        w.budget_total_usd = max(
            Decimal("0.00"),
            _to_usd(d.get("budget_total"), curr_choice),
        )
    if not commit_or_rollback():
        return _err("Could not save profile changes.", 500)
    if curr_choice in ("USD", "LBP"):
        session["currency"] = curr_choice
    return _ok(user)
