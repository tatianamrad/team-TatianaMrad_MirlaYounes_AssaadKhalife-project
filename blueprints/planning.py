"""
blueprints/planning.py -- Couple Planning Dashboard, Shortlist, Guests,
Isolated /rsvp/<token> & USD/LBP Raaboun Budget (with OWASP A01 IDOR protection).
"""
from flask import Blueprint, render_template, request, session

import api_client
from helpers import (
    commit_or_rollback,
    generate_rsvp_token,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    get_max_guests_per_wedding,
    get_stored_geoapify_key,
    json_err,
    json_ok,
    limiter,
    login_required,
    req_data,
    require_wedding_ownership,
    serialize_couple_workspace,
    serialize_public_catalog,
    to_usd,
    verify_csrf,
    wants_json,
)
from models import BudgetItem, Guest, SavedVenue, VenueCatalog, Wedding, db
from seed_data import hydrate_missing_coordinates_via_geoapify
from validators import (
    VALID_RSVP_STATUSES,
    VALID_SHORTLIST_STATUSES,
    VALID_WEDDING_REGIONS,
    clean_iso_date,
    clean_shortlist_rating,
    clean_text,
    normalize_lebanese_phone,
)

planning_bp = Blueprint("planning", __name__)

TABS = ("shortlist", "guests", "budget", "bookings", "messages")
STAGES = ["Planned", "Raaboun Paid", "Settled"]


def _ok(user, **extra):
    return json_ok(couple=serialize_couple_workspace(user), **extra)


def _plus_ones(raw):
    try:
        return max(0, min(10, int(raw)))
    except (TypeError, ValueError):
        return 0


def _rsvp_reply(ctx, err_msg, status_code, **extra):
    if wants_json():
        return json_err(err_msg, status_code, **extra)
    ctx["error"] = err_msg
    return render_template("rsvp.html", **ctx), status_code


@planning_bp.route("/dashboard")
@login_required
def couple_dashboard():
    hydrate_missing_coordinates_via_geoapify(custom_api_key=get_stored_geoapify_key())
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


@planning_bp.route("/rsvp/<token>", methods=["GET", "POST"])
@limiter.limit("20 per minute", methods=["POST"])
def guest_rsvp(token):
    w = Wedding.query.filter_by(rsvp_token=clean_text(token, 64)).first()
    ctx = {"wedding": w, "csrf_token": get_csrf_token(), "error": None, "submitted": False, "guest_name": ""}
    if not w:
        return _rsvp_reply(
            ctx,
            "This RSVP link is invalid or has been replaced. Please ask the couple for their latest link.",
            404,
        )

    if request.method == "POST":
        verify_csrf()
        payload = req_data()
        name = clean_text(payload.get("name"), 180)
        phone = normalize_lebanese_phone(payload.get("phone"))
        status = clean_text(payload.get("status"), 24, "attending")

        if not w.rsvp_open:
            err_pair = ("Online RSVPs are closed for this invitation.", 403)
        elif not name:
            err_pair = ("Please enter your full name.", 400)
        elif not phone:
            err_pair = ("Please enter a valid Lebanese mobile number.", 400)
        elif status not in ("attending", "declined"):
            err_pair = ("Please choose attending or declining.", 400)
        else:
            err_pair = None

        if err_pair:
            if wants_json():
                return json_err(err_pair[0], err_pair[1])
            ctx["error"] = err_pair[0]
        else:
            guest = Guest.query.filter_by(wedding_id=w.id, phone=phone).first()
            max_guests = get_max_guests_per_wedding()
            if not guest and Guest.query.filter_by(wedding_id=w.id).count() >= max_guests:
                return _rsvp_reply(
                    ctx,
                    f"This wedding guest list has reached its maximum capacity ({max_guests} households). Please contact the couple directly.",
                    403,
                    guestCapReached=True,
                )
            if not guest:
                guest = Guest(wedding_id=w.id, phone=phone, name=name)
                db.session.add(guest)
            guest.name = name
            guest.rsvp_status = status
            guest.plus_ones = _plus_ones(payload.get("plus_ones")) if status == "attending" else 0
            guest.dietary_notes = clean_text(payload.get("dietary_notes"), 255, "None")
            if not commit_or_rollback():
                return _rsvp_reply(ctx, "Could not save RSVP right now. Please try again.", 500)

            if wants_json():
                return json_ok(message=f"Thank you, {name}! Your private RSVP has been sent to {w.couple_names}.")
            ctx.update(submitted=True, guest_name=name)

    if wants_json() and request.method == "GET":
        return json_ok(
            couple=w.couple_names,
            date=w.wedding_date,
            city=w.city,
            rsvpOpen=bool(w.rsvp_open),
            token=w.rsvp_token,
        )
    return render_template("rsvp.html", **ctx)


@planning_bp.route("/shortlist/toggle", methods=["POST"])
@login_required
def shortlist_toggle():
    verify_csrf()
    user, d = get_current_user(), req_data()
    code = clean_text(d.get("venue_code"), 50)
    venue = VenueCatalog.query.filter_by(code=code).first()
    if not venue:
        return json_err("Venue not found.", 404)

    raw_status = clean_text(d.get("status"), 32, "shortlisted")
    status_val = raw_status if raw_status in VALID_SHORTLIST_STATUSES else "shortlisted"
    existing = SavedVenue.query.filter_by(wedding_id=user.wedding.id, source="directory", venue_code=code).first()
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
                rating=clean_shortlist_rating(d.get("rating")),
            )
        )
        action = "saved"

    if not commit_or_rollback():
        return json_err("Could not update shortlist.", 500)
    return _ok(user, action=action, venueName=venue.name)


@planning_bp.route("/shortlist/custom", methods=["POST"])
@login_required
def shortlist_custom():
    verify_csrf()
    user, d = get_current_user(), req_data()
    name = clean_text(d.get("name"), 200)
    town = clean_text(d.get("town"), 200)
    if not name or not town:
        return json_err("Please enter a venue name and a village or district.")

    stored_key = get_stored_geoapify_key()
    geo = api_client.geocode_lebanon(f"{name}, {town}, Lebanon", custom_api_key=stored_key) or api_client.geocode_lebanon(
        f"{town}, Lebanon", custom_api_key=stored_key
    )
    raw_status = clean_text(d.get("status"), 32, "shortlisted")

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
            notes=clean_text(d.get("notes"), 500, "Private family property"),
            status=raw_status if raw_status in VALID_SHORTLIST_STATUSES else "shortlisted",
            rating=clean_shortlist_rating(d.get("rating")),
        )
    )
    if not commit_or_rollback():
        return json_err("Could not save custom venue.", 500)
    return _ok(user, geocoded=bool(geo), lat=geo["lat"] if geo else None, lon=geo["lon"] if geo else None)


@planning_bp.route("/shortlist/<int:row_id>/update", methods=["POST"])
@planning_bp.route("/shortlist/<int:row_id>/edit", methods=["POST"])
@login_required
def shortlist_update_item(row_id):
    verify_csrf()
    user = get_current_user()
    sv, not_found = require_wedding_ownership(SavedVenue, row_id, user, label="Shortlist item")
    if not_found:
        return not_found

    d = req_data()
    if "status" in d:
        st = clean_text(d.get("status"), 32)
        if st not in VALID_SHORTLIST_STATUSES:
            return json_err("Invalid shortlist status.", 400)
        sv.status = st
    if "rating" in d:
        raw_r = d.get("rating")
        if raw_r in (None, "", 0, "0"):
            sv.rating = None
        else:
            parsed_r = clean_shortlist_rating(raw_r)
            if parsed_r is None:
                return json_err("Rating must be between 1 and 5.", 400)
            sv.rating = parsed_r
    if "notes" in d:
        sv.notes = clean_text(d.get("notes"), 500)
    if sv.source == "custom":
        if "name" in d:
            new_name = clean_text(d.get("name"), 200)
            if not new_name:
                return json_err("Please enter a venue name.", 400)
            sv.name = new_name
        if "town" in d:
            new_town = clean_text(d.get("town"), 200)
            if not new_town:
                return json_err("Please enter a village or district.", 400)
            sv.town = new_town

    return _ok(user) if commit_or_rollback() else json_err("Could not update shortlist item.", 500)


@planning_bp.route("/shortlist/<int:row_id>/delete", methods=["POST"])
@login_required
def shortlist_delete(row_id):
    verify_csrf()
    user = get_current_user()
    row, not_found = require_wedding_ownership(SavedVenue, row_id, user, label="Venue")
    if not_found:
        return not_found
    db.session.delete(row)
    return _ok(user) if commit_or_rollback() else json_err("Could not delete shortlist item.", 500)


@planning_bp.route("/guests/add", methods=["POST"])
@login_required
def guests_add():
    verify_csrf()
    user, d = get_current_user(), req_data()
    name = clean_text(d.get("name"), 180)
    phone = normalize_lebanese_phone(d.get("phone"))
    status = clean_text(d.get("status"), 24, "pending")
    if not name:
        return json_err("Please enter the guest's name.")
    if not phone:
        return json_err("Please enter a valid Lebanese phone number.")
    if status not in VALID_RSVP_STATUSES:
        status = "pending"

    existing = Guest.query.filter_by(wedding_id=user.wedding.id, phone=phone).first()
    max_guests = get_max_guests_per_wedding()
    if not existing and Guest.query.filter_by(wedding_id=user.wedding.id).count() >= max_guests:
        return json_err(f"Your guest list has reached the maximum of {max_guests} households.", 400)

    diet = clean_text(d.get("dietary_notes"), 255, "None")
    plus = _plus_ones(d.get("plus_ones"))
    if existing:
        existing.name, existing.rsvp_status, existing.plus_ones, existing.dietary_notes = name, status, plus, diet
    else:
        db.session.add(Guest(wedding_id=user.wedding.id, name=name, phone=phone, rsvp_status=status, plus_ones=plus, dietary_notes=diet))

    return _ok(user) if commit_or_rollback() else json_err("Could not save guest.", 500)


@planning_bp.route("/guests/<int:guest_id>/edit", methods=["POST"])
@login_required
def guests_edit(guest_id):
    verify_csrf()
    user = get_current_user()
    guest, not_found = require_wedding_ownership(Guest, guest_id, user, label="Guest")
    if not_found:
        return not_found

    d = req_data()
    name = clean_text(d.get("name", guest.name), 180)
    phone = normalize_lebanese_phone(d.get("phone", guest.phone))
    status = clean_text(d.get("status", guest.rsvp_status), 24)
    if not name:
        return json_err("Please enter the guest's name.", 400)
    if not phone:
        return json_err("Please enter a valid Lebanese phone number.", 400)
    if status not in VALID_RSVP_STATUSES:
        return json_err("Invalid RSVP status.", 400)

    clash = Guest.query.filter(Guest.wedding_id == user.wedding.id, Guest.phone == phone, Guest.id != guest.id).first()
    if clash is not None:
        return json_err("Another guest on your list already uses this phone number.", 409)

    guest.name, guest.phone, guest.rsvp_status = name, phone, status
    if "plus_ones" in d or status == "declined":
        guest.plus_ones = 0 if status == "declined" else _plus_ones(d.get("plus_ones"))
    if "dietary_notes" in d:
        guest.dietary_notes = clean_text(d.get("dietary_notes"), 255, "None")

    return _ok(user) if commit_or_rollback() else json_err("Could not update guest.", 500)


@planning_bp.route("/guests/<int:guest_id>/delete", methods=["POST"])
@login_required
def guests_delete(guest_id):
    verify_csrf()
    user = get_current_user()
    guest, not_found = require_wedding_ownership(Guest, guest_id, user, label="Guest")
    if not_found:
        return not_found
    db.session.delete(guest)
    return _ok(user) if commit_or_rollback() else json_err("Could not remove guest.", 500)


@planning_bp.route("/budget/add", methods=["POST"])
@login_required
def budget_add():
    verify_csrf()
    user, d = get_current_user(), req_data()
    title = clean_text(d.get("title"), 240)
    if not title:
        return json_err("Please describe this expense.")
    curr = clean_text(d.get("currency"), 8, "USD").upper()
    stage = clean_text(d.get("stage"), 40, "Planned")
    db.session.add(
        BudgetItem(
            wedding_id=user.wedding.id,
            category=clean_text(d.get("category"), 100, "Venue"),
            title=title,
            estimated_usd=to_usd(d.get("estimated"), curr),
            actual_usd=to_usd(d.get("actual"), curr),
            payment_status=stage if stage in STAGES else "Planned",
        )
    )
    return _ok(user) if commit_or_rollback() else json_err("Could not add expense line.", 500)


@planning_bp.route("/budget/<int:item_id>/edit", methods=["POST"])
@login_required
def budget_edit(item_id):
    verify_csrf()
    user = get_current_user()
    b, not_found = require_wedding_ownership(BudgetItem, item_id, user, label="Expense line")
    if not_found:
        return not_found

    d = req_data()
    title = clean_text(d.get("title", b.title), 240)
    category = clean_text(d.get("category", b.category), 100)
    if not title:
        return json_err("Please describe this expense.", 400)
    if not category:
        return json_err("Please choose a category.", 400)
    curr = clean_text(d.get("currency"), 8, "USD").upper()
    curr = curr if curr in ("USD", "LBP") else "USD"
    stage = clean_text(d.get("stage", d.get("payment_status", b.payment_status)), 40)
    if stage not in STAGES:
        return json_err("Invalid payment stage.", 400)

    b.title, b.category, b.payment_status = title, category, stage
    if "estimated" in d or "est" in d:
        b.estimated_usd = to_usd(d.get("estimated") if "estimated" in d else d.get("est"), curr)
    if "actual" in d or "act" in d:
        b.actual_usd = to_usd(d.get("actual") if "actual" in d else d.get("act"), curr)

    return _ok(user) if commit_or_rollback() else json_err("Could not update expense line.", 500)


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
    return _ok(user, stage=b.payment_status) if commit_or_rollback() else json_err("Could not update expense stage.", 500)


@planning_bp.route("/budget/<int:item_id>/delete", methods=["POST"])
@login_required
def budget_delete(item_id):
    verify_csrf()
    user = get_current_user()
    b, not_found = require_wedding_ownership(BudgetItem, item_id, user, label="Expense line")
    if not_found:
        return not_found
    db.session.delete(b)
    return _ok(user) if commit_or_rollback() else json_err("Could not delete expense line.", 500)


@planning_bp.route("/wedding/rsvp-toggle", methods=["POST"])
@login_required
def rsvp_toggle():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_open = not bool(user.wedding.rsvp_open)
    return _ok(user) if commit_or_rollback() else json_err("Could not toggle RSVP link.", 500)


@planning_bp.route("/wedding/rsvp-rotate", methods=["POST"])
@login_required
def rsvp_rotate():
    verify_csrf()
    user = get_current_user()
    user.wedding.rsvp_token = generate_rsvp_token()
    return _ok(user) if commit_or_rollback() else json_err("Could not rotate RSVP link.", 500)


@planning_bp.route("/wedding/update", methods=["POST"])
@login_required
def wedding_update():
    verify_csrf()
    user = get_current_user()
    w, d = user.wedding, req_data()
    names = clean_text(d.get("couple_names"), 180, w.couple_names)
    w.couple_names = names
    user.name = clean_text(d.get("account_name"), 160, names)
    if "wedding_date" in d:
        raw_date = clean_text(d.get("wedding_date"), 20)
        w.wedding_date = "TBD" if not raw_date else clean_iso_date(raw_date, w.wedding_date)
    city = clean_text(d.get("city", w.city), 100)
    if city in VALID_WEDDING_REGIONS:
        w.city = city
    curr_choice = clean_text(d.get("currency"), 8, "USD").upper()
    if "budget_total" in d:
        w.budget_total_usd = to_usd(d.get("budget_total"), curr_choice)
    if not commit_or_rollback():
        return json_err("Could not save profile changes.", 500)
    if curr_choice in ("USD", "LBP"):
        session["currency"] = curr_choice
    return _ok(user)
