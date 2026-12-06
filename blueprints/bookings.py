"""
blueprints/bookings.py -- Venue Date Locks, Provider Bookings, Custom Providers &
Exclusive 3a2belkon Messaging (with OWASP A01 IDOR protection & safe rollbacks).
"""
from decimal import Decimal

from flask import Blueprint, session
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from helpers import (
    commit_or_rollback,
    get_current_user,
    json_err,
    json_ok,
    login_required,
    req_data,
    require_wedding_ownership,
    serialize_couple_workspace,
    serialize_public_catalog,
    to_usd,
    verify_csrf,
)
from models import ProviderMessage, ServiceBooking, ServiceProvider, VenueBookedDate, VenueCatalog, db
from validators import VALID_BOOKING_STATUSES, clean_iso_date, clean_text

bookings_bp = Blueprint("bookings", __name__)


def _ok_with_venues(user):
    _, venues_data = serialize_public_catalog()
    return json_ok(venues=venues_data, couple=serialize_couple_workspace(user))


@bookings_bp.route("/bookings/venue-date", methods=["POST"])
@login_required
def book_venue_date():
    verify_csrf()
    user = get_current_user()
    w, data = user.wedding, req_data()
    venue_code = clean_text(data.get("venue_code"), 32)
    iso_date = clean_iso_date(data.get("iso_date"), "")

    venue = VenueCatalog.query.filter_by(code=venue_code).first()
    if not venue or not iso_date:
        return json_err("Select a valid venue and open calendar date.", 400)
    if VenueBookedDate.query.filter_by(venue_id=venue.id, iso_date=iso_date).first():
        return json_err(f"{iso_date} is already booked at {venue.name}.", 409)

    try:
        bk = ServiceBooking(
            wedding_id=w.id,
            provider_id=None,
            booking_kind="venue",
            venue_code=venue.code,
            request_type="Venue Date Request",
            target_name=venue.name,
            event_date=iso_date,
            budget_estimate_usd=venue.starting_price_usd,
            status="confirmed",
        )
        db.session.add(bk)
        db.session.flush()
        db.session.add(VenueBookedDate(venue_id=venue.id, iso_date=iso_date, booking_id=bk.id))
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return json_err("That date was just booked.", 409)
    except SQLAlchemyError:
        db.session.rollback()
        return json_err("Could not reserve date right now.", 500)

    return _ok_with_venues(user)


@bookings_bp.route("/bookings/provider", methods=["POST"])
@login_required
def book_provider():
    verify_csrf()
    user = get_current_user()
    w = user.wedding
    prov_code = clean_text(req_data().get("provider_code"), 32)
    prov = ServiceProvider.query.filter_by(code=prov_code, is_active=True).first()
    if not prov:
        return json_err("Provider not found.", 404)

    db.session.add(
        ServiceBooking(
            wedding_id=w.id,
            provider_id=prov.id,
            booking_kind="service",
            venue_code=None,
            request_type=f"{prov.category} Request",
            target_name=prov.name,
            event_date=w.wedding_date,
            budget_estimate_usd=prov.starting_price_usd,
            status="requested",
        )
    )
    if not commit_or_rollback():
        return json_err("Could not submit booking request.", 500)
    return json_ok(providerName=prov.name, couple=serialize_couple_workspace(user))


@bookings_bp.route("/bookings/custom-provider", methods=["POST"])
@login_required
def add_custom_provider_booking():
    verify_csrf()
    user = get_current_user()
    w, data = user.wedding, req_data()
    name = clean_text(data.get("name"), 180)
    if not name:
        return json_err("Please enter the custom provider's name.", 400)
    category = clean_text(data.get("category"), 80, "Custom Vendor")
    entry_curr = clean_text(data.get("currency", session.get("currency", "USD")), 8, "USD").upper()

    db.session.add(
        ServiceBooking(
            wedding_id=w.id,
            provider_id=None,
            booking_kind="service",
            venue_code=None,
            request_type=f"Custom {category}",
            target_name=name,
            event_date=w.wedding_date,
            budget_estimate_usd=to_usd(data.get("estimated_amount"), entry_curr),
            status="confirmed",
        )
    )
    if not commit_or_rollback():
        return json_err("Could not save custom provider.", 500)
    return json_ok(providerName=name, couple=serialize_couple_workspace(user))


@bookings_bp.route("/bookings/<int:booking_id>/delete", methods=["POST"])
@login_required
def delete_booking_row(booking_id):
    verify_csrf()
    user = get_current_user()
    bk, not_found = require_wedding_ownership(ServiceBooking, booking_id, user, label="Booking")
    if not_found:
        return not_found

    if bk.booking_kind == "venue" and bk.venue_code:
        venue = VenueCatalog.query.filter_by(code=bk.venue_code).first()
        if venue:
            VenueBookedDate.query.filter_by(venue_id=venue.id, booking_id=bk.id).delete()
    db.session.delete(bk)
    return _ok_with_venues(user) if commit_or_rollback() else json_err("Could not delete booking.", 500)


@bookings_bp.route("/bookings/<int:booking_id>/status", methods=["POST"])
@login_required
def booking_update_status(booking_id):
    verify_csrf()
    user = get_current_user()
    bk, not_found = require_wedding_ownership(ServiceBooking, booking_id, user, label="Booking")
    if not_found:
        return not_found

    new_status = clean_text(req_data().get("status"), 32)
    if new_status not in VALID_BOOKING_STATUSES:
        return json_err("Invalid booking status.", 400)

    if bk.booking_kind == "venue" and bk.venue_code:
        venue = VenueCatalog.query.filter_by(code=bk.venue_code).first()
        if venue:
            existing_lock = VenueBookedDate.query.filter_by(venue_id=venue.id, iso_date=bk.event_date).first()
            if new_status == "confirmed" and bk.status != "confirmed":
                if existing_lock and existing_lock.booking_id != bk.id:
                    return json_err(f"Cannot confirm: {bk.event_date} is already booked at {venue.name}.", 409)
                if not existing_lock:
                    db.session.add(VenueBookedDate(venue_id=venue.id, iso_date=bk.event_date, booking_id=bk.id))
            elif bk.status == "confirmed" and new_status != "confirmed":
                if existing_lock and (existing_lock.booking_id == bk.id or existing_lock.booking_id is None):
                    db.session.delete(existing_lock)

    bk.status = new_status
    return _ok_with_venues(user) if commit_or_rollback() else json_err("Could not update booking status.", 500)


def _resolve_or_provision_platform_desk(prov_code, target_name="", target_city="Lebanon"):
    code = clean_text(prov_code, 32)
    if not code or code.startswith(("cv_", "custom")):
        return None
    prov = ServiceProvider.query.filter_by(code=code).first()
    if prov:
        return prov

    venue = VenueCatalog.query.filter_by(code=code).first()
    if venue:
        desk = ServiceProvider(
            code=venue.code,
            name=venue.name,
            category="venue",
            city=venue.region,
            description=f"{venue.setting} · {venue.capacity_label}",
            whatsapp="",
            starting_price_usd=venue.starting_price_usd,
            price_unit="estate",
            is_active=False,
        )
        db.session.add(desk)
        db.session.flush()
        return desk

    if code.startswith("gp_") and target_name:
        desk = ServiceProvider(
            code=code,
            name=clean_text(target_name, 180),
            category="venue",
            city=clean_text(target_city, 100, "Lebanon"),
            description="3a2belkon Live Discovered Venue Desk",
            whatsapp="",
            starting_price_usd=Decimal("0.00"),
            price_unit="estate",
            is_active=False,
        )
        db.session.add(desk)
        db.session.flush()
        return desk

    return None


@bookings_bp.route("/messages/provider", methods=["POST"])
@login_required
def send_provider_message():
    verify_csrf()
    user = get_current_user()
    w, data = user.wedding, req_data()
    prov_code = clean_text(data.get("provider_code"), 32)
    body = clean_text(data.get("message"), 600)

    if not body:
        return json_err("Please enter a message for the provider.", 400)
    if prov_code.startswith(("cv_", "custom")):
        return json_err("Custom providers added by you do not have 3a2belkon platform messaging.", 400)

    try:
        prov = _resolve_or_provision_platform_desk(
            prov_code,
            target_name=clean_text(data.get("target_name"), 180),
            target_city=clean_text(data.get("target_city"), 100, "Lebanon"),
        )
        if not prov:
            return json_err("Provider not found.", 404)

        db.session.add(ProviderMessage(wedding_id=w.id, provider_id=prov.id, sender_role="couple", body=body))
        price_clause = (
            f"({prov.category}, starting ${int(prov.starting_price_usd):,} {prov.price_unit})"
            if float(prov.starting_price_usd or 0) > 0
            else f"({prov.city} venue desk)"
        )
        db.session.add(
            ProviderMessage(
                wedding_id=w.id,
                provider_id=prov.id,
                sender_role="provider",
                body=(
                    f"Received via 3a2belkon Exclusive Desk for {prov.name} {price_clause}. "
                    f"Our team is reviewing {w.couple_names}'s {w.wedding_date} inquiry and will send "
                    "your official quote & Raaboun terms right here inside 3a2belkon."
                ),
            )
        )

        if prov.is_active and not ServiceBooking.query.filter_by(wedding_id=w.id, provider_id=prov.id, booking_kind="service").first():
            db.session.add(
                ServiceBooking(
                    wedding_id=w.id,
                    provider_id=prov.id,
                    booking_kind="service",
                    venue_code=None,
                    request_type=f"{prov.category} Inquiry",
                    target_name=prov.name,
                    event_date=w.wedding_date,
                    budget_estimate_usd=prov.starting_price_usd,
                    status="contacted",
                )
            )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        return json_err("Could not send message right now.", 500)

    return json_ok(providerCode=prov.code, providerName=prov.name, couple=serialize_couple_workspace(user))
