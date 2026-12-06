"""
helpers.py -- Shared session, CSRF, OAuth, rate-limiting, RBAC, currency math,
and eager-loaded SQLAlchemy serialization helpers for 3a2belkon.
"""
from datetime import date
from decimal import Decimal, InvalidOperation
from functools import wraps
import glob
import hashlib
import hmac
import json
import os
import re
import secrets

from authlib.integrations.flask_client import OAuth
from dotenv import dotenv_values
from flask import abort, current_app, flash, g, jsonify, redirect, request, session, url_for
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from sqlalchemy import func
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import joinedload, selectinload

from models import (
    GuestAiUsage,
    ServiceProvider,
    User,
    VenueCatalog,
    VenueProvider,
    db,
)

DAILY_AI_LIMIT = 15
GUEST_DAILY_AI_LIMIT = int(os.environ.get("GUEST_DAILY_AI_LIMIT", "5"))
GLOBAL_DAILY_AI_LIMIT = int(os.environ.get("GLOBAL_DAILY_AI_LIMIT", "200"))
MAX_GUESTS_PER_WEDDING = 500
MAX_BUDGET_ITEM_USD = Decimal("9999999999.99")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")

oauth = OAuth()
limiter = Limiter(
    key_func=get_remote_address,
    storage_uri=os.environ.get("RATELIMIT_STORAGE_URI", "memory://"),
    default_limits=["300 per minute"],
)
_REPO_DIR = os.path.dirname(os.path.abspath(__file__))


def get_max_guests_per_wedding():
    return int(current_app.config.get("MAX_GUESTS_PER_WEDDING", MAX_GUESTS_PER_WEDDING))


def get_guest_daily_ai_limit():
    return int(current_app.config.get("GUEST_DAILY_AI_LIMIT", GUEST_DAILY_AI_LIMIT))


def get_global_daily_ai_limit():
    return int(current_app.config.get("GLOBAL_DAILY_AI_LIMIT", GLOBAL_DAILY_AI_LIMIT))


def req_data():
    """Return JSON body dict if present, otherwise form parameters."""
    return (request.get_json(silent=True) if request.is_json else None) or request.get_json(silent=True) or request.form


def json_ok(**payload):
    return jsonify({"ok": True, **payload})


def json_err(error, status=400, **extra):
    return jsonify({"ok": False, "error": error, **extra}), status


def to_usd(amount, curr=None):
    """Convert USD or LBP user input safely into bounded Decimal(12, 2) USD."""
    active_curr, rate = get_currency_prefs()
    unit = str(curr or active_curr).strip().upper()
    try:
        val = max(Decimal("0"), Decimal(str(amount if amount not in (None, "") else 0)))
    except (InvalidOperation, ValueError):
        val = Decimal("0")
    if unit == "LBP":
        val = val / Decimal(str(rate))
    return min(MAX_BUDGET_ITEM_USD, val.quantize(Decimal("0.01")))


# ---------- Tamper-Resistant Guest & Global AI Quotas ------------------------

def _client_ip_for_quota():
    if os.environ.get("RENDER"):
        first_ip = request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
        if first_ip:
            return first_ip
    return str(request.remote_addr or "127.0.0.1").strip()


def _guest_visitor_keys(create_session_token=False):
    secret = str(current_app.secret_key or "3a2belkon-guest-quota").encode("utf-8")
    ip_digest = hmac.new(secret, _client_ip_for_quota().encode("utf-8"), hashlib.sha256).hexdigest()[:40]
    keys = [f"ip:{ip_digest}"]

    guest_id = str(session.get("guest_ai_id") or "").strip()
    if len(guest_id) != 32:
        guest_id = ""
    if not guest_id and create_session_token:
        guest_id = secrets.token_hex(16)
        session["guest_ai_id"] = guest_id
        session.permanent = True
    if guest_id:
        sess_digest = hmac.new(secret, guest_id.encode("utf-8"), hashlib.sha256).hexdigest()[:40]
        keys.append(f"sess:{sess_digest}")
    return keys


def get_guest_ai_used_today(today=None):
    target_day = today or date.today()
    rows = GuestAiUsage.query.filter(
        GuestAiUsage.quota_date == target_day,
        GuestAiUsage.visitor_key.in_(_guest_visitor_keys(False)),
    ).all()
    return max((int(r.chat_count or 0) for r in rows), default=0)


def increment_guest_ai_usage(today=None):
    target_day = today or date.today()
    GuestAiUsage.query.filter(GuestAiUsage.quota_date < target_day).delete(synchronize_session=False)
    keys = _guest_visitor_keys(create_session_token=True)
    rows = {
        r.visitor_key: r
        for r in GuestAiUsage.query.filter(
            GuestAiUsage.quota_date == target_day,
            GuestAiUsage.visitor_key.in_(keys),
        ).all()
    }
    next_count = max((int(r.chat_count or 0) for r in rows.values()), default=0) + 1
    for key in keys:
        if key in rows:
            rows[key].chat_count = next_count
        else:
            db.session.add(GuestAiUsage(visitor_key=key, quota_date=target_day, chat_count=next_count))
    return next_count


def get_global_ai_used_today(today):
    user_total = (
        db.session.query(func.coalesce(func.sum(User.chat_count_today), 0))
        .filter(User.chat_quota_date == today)
        .scalar()
    )
    guest_total = (
        db.session.query(func.coalesce(func.sum(GuestAiUsage.chat_count), 0))
        .filter(GuestAiUsage.quota_date == today, GuestAiUsage.visitor_key.like("ip:%"))
        .scalar()
    )
    return int(user_total or 0) + int(guest_total or 0)


# ---------- Google OAuth 2.0 (Authlib) ---------------------------------------

def init_oauth(app):
    """Initialize Authlib Google OpenID Connect client."""
    app.config.setdefault("GOOGLE_CLIENT_ID", os.environ.get("GOOGLE_CLIENT_ID", "").strip())
    app.config.setdefault("GOOGLE_CLIENT_SECRET", os.environ.get("GOOGLE_CLIENT_SECRET", "").strip())
    oauth.init_app(app)
    oauth.register(
        name="google",
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )


def _discover_client_secret_json():
    """Auto-detect a local gitignored Google Cloud Console client_secret*.json file if present."""
    for directory in (_REPO_DIR, os.path.dirname(_REPO_DIR)):
        for path in sorted(glob.glob(os.path.join(directory, "client_secret*.json"))):
            try:
                with open(path, "r", encoding="utf-8") as fh:
                    raw = json.load(fh)
                block = raw.get("web") or raw.get("installed") or {}
                cid = str(block.get("client_id") or "").strip()
                csec = str(block.get("client_secret") or "").strip()
                if cid and csec:
                    return cid, csec
            except (OSError, ValueError, TypeError):
                continue
    return "", ""


def resolve_google_oauth_credentials():
    """Resolve Google OAuth Client ID & Secret strictly from env / .env / local gitignored json."""
    env_file = os.path.join(_REPO_DIR, ".env")
    dotenv_map = dotenv_values(env_file) if os.path.exists(env_file) else {}
    cid = (
        os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        or str(dotenv_map.get("GOOGLE_CLIENT_ID") or "").strip()
        or str(current_app.config.get("GOOGLE_CLIENT_ID", "")).strip()
    )
    csec = (
        os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
        or str(dotenv_map.get("GOOGLE_CLIENT_SECRET") or "").strip()
        or str(current_app.config.get("GOOGLE_CLIENT_SECRET", "")).strip()
    )
    return (cid, csec) if (cid and csec) else _discover_client_secret_json()


def is_google_oauth_configured():
    """Sync resolved Google OAuth credentials into Flask/Authlib and return True when ready."""
    cid, csec = resolve_google_oauth_credentials()
    if cid and csec:
        current_app.config["GOOGLE_CLIENT_ID"] = cid
        current_app.config["GOOGLE_CLIENT_SECRET"] = csec
        client = oauth.create_client("google")
        if client is not None:
            client.client_id = cid
            client.client_secret = csec
        return True
    return False


# ---------- Session, RBAC, IDOR & CSRF Helpers -------------------------------

def get_current_user():
    if hasattr(g, "user"):
        return g.user
    uid = session.get("user_id")
    if not uid:
        return None
    try:
        user = db.session.get(User, int(uid))
    except (TypeError, ValueError):
        return None
    if not user or not user.is_active:
        return None
    g.user = user
    return user


def get_csrf_token():
    token = session.get("_csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["_csrf_token"] = token
    return token


def establish_authenticated_session(user, currency=None):
    """Prevent session fixation (OWASP A07) by clearing session before binding user_id."""
    curr, rate = get_currency_prefs()
    scheme = get_color_scheme_pref()
    guest_id = str(session.get("guest_ai_id") or "").strip()
    session.clear()
    session.permanent = True
    session["user_id"] = user.id
    session["currency"] = currency if currency in ("USD", "LBP") else curr
    session["lbp_rate"] = rate
    if scheme in ("light", "dark"):
        session["color_scheme"] = scheme
    if len(guest_id) == 32:
        session["guest_ai_id"] = guest_id
    session["_csrf_token"] = secrets.token_urlsafe(32)
    g.user = user


def verify_csrf():
    expected = session.get("_csrf_token", "")
    supplied = (
        request.headers.get("X-CSRFToken")
        or request.form.get("csrf_token")
        or (request.get_json(silent=True) or {}).get("csrf_token")
        or ""
    )
    if not expected or not supplied or not hmac.compare_digest(str(expected), str(supplied)):
        current_app.logger.warning("SECURITY 400 CSRF validation failed path=%s ip=%s", request.path, request.remote_addr)
        if wants_json():
            abort(400, description="Invalid or missing CSRF token.")
        flash("Your session expired. Please try again.")
        abort(400)


def wants_json():
    return (
        request.is_json
        or request.headers.get("X-Requested-With") == "XMLHttpRequest"
        or "application/json" in request.headers.get("Accept", "")
    )


def _safe_internal_next(raw_next, default="/dashboard"):
    raw = str(raw_next or "")
    if _CTRL_RE.search(raw):
        return default
    val = raw.strip()
    aliases = {"map": "/map", "/map": "/map", "dashboard": "/dashboard", "/dashboard": "/dashboard", "profile": "/profile", "/profile": "/profile", "home": "/", "/": "/"}
    if val in aliases:
        return aliases[val]
    if val.startswith("/") and not val.startswith("//") and "\\" not in val:
        return val
    return default


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        user = get_current_user()
        if not user or not user.is_active or not user.wedding:
            session.pop("user_id", None)
            if wants_json():
                return json_err("Please sign in to continue.", 401)
            return redirect(url_for("auth.auth_page", next=request.full_path.rstrip("?")))
        return view(*args, **kwargs)
    return wrapped


def admin_required(view):
    @wraps(view)
    @login_required
    def wrapped(*args, **kwargs):
        user = get_current_user()
        if not user or not user.is_admin:
            current_app.logger.warning("SECURITY 403 admin_required denied user_id=%s path=%s", user.id if user else None, request.path)
            abort(403, description="Administrator privileges are required.")
        return view(*args, **kwargs)
    return wrapped


def require_wedding_ownership(model_cls, row_id, user, label="Record"):
    """Enforce row ownership (OWASP A01 against IDOR)."""
    row = db.session.get(model_cls, int(row_id))
    if row is None:
        return None, json_err(f"{label} not found.", 404)
    if row.wedding_id != user.wedding.id:
        current_app.logger.warning(
            "SECURITY 403 IDOR denied user_id=%s wedding_id=%s target=%s:%s path=%s",
            user.id,
            user.wedding.id,
            model_cls.__name__,
            row_id,
            request.path,
        )
        abort(403, description="Forbidden: you do not have access to this record.")
    return row, None


def commit_or_rollback():
    """Commit the current SQLAlchemy transaction safely, rolling back on database errors."""
    try:
        db.session.commit()
        return True
    except SQLAlchemyError as exc:
        db.session.rollback()
        current_app.logger.error("Database commit failed on %s: %s", request.path, type(exc).__name__)
        return False


def generate_rsvp_token():
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(14))


def get_color_scheme_pref():
    val = str(session.get("color_scheme") or "").strip().lower()
    return val if val in ("light", "dark") else "light dark"


def get_currency_prefs():
    curr = session.get("currency", "USD")
    if curr not in ("USD", "LBP"):
        curr = "USD"
    try:
        rate = int(session.get("lbp_rate", 89500))
        if rate < 1000:
            rate = 89500
    except (TypeError, ValueError):
        rate = 89500
    return curr, rate


def get_stored_geoapify_key():
    return os.environ.get("GEOAPIFY_KEY", "").strip()


# ---------- Public & Couple Serializers (Eager-Loaded) -----------------------

def _normalize_static_webp_path(path):
    raw = str(path or "").strip()
    if raw.startswith("/static/") and raw.lower().endswith((".jpg", ".jpeg", ".png")):
        return raw.rsplit(".", 1)[0] + ".webp"
    return raw


def serialize_venue_row(v):
    prov_codes = [vp.provider.code for vp in v.provider_links if vp.provider and vp.provider.is_active]
    booked_isos = sorted({bd.iso_date for bd in v.booked_dates})
    return {
        "id": v.code,
        "dbId": v.id,
        "name": v.name,
        "region": v.region,
        "addressQuery": v.address_query,
        "setting": v.setting,
        "cap": v.capacity_label,
        "usd": float(v.starting_price_usd),
        "nextOpen": v.next_open_label,
        "lat": float(v.lat) if v.lat is not None else None,
        "lon": float(v.lon) if v.lon is not None else None,
        "apiPlaceId": v.api_place_id or "",
        "sketch": _normalize_static_webp_path(v.sketch_path),
        "providers": prov_codes,
        "booked": booked_isos,
    }


def serialize_provider_row(p):
    """Serialize public provider metadata — external phone/WhatsApp is NEVER exposed."""
    return {
        "id": p.code,
        "dbId": p.id,
        "name": p.name,
        "cat": p.category,
        "city": p.city,
        "price": float(p.starting_price_usd),
        "unit": p.price_unit,
        "bio": p.description,
    }


def serialize_public_catalog():
    providers_rows = ServiceProvider.query.filter_by(is_active=True).order_by(ServiceProvider.id.asc()).all()
    venues_rows = (
        VenueCatalog.query.options(
            selectinload(VenueCatalog.provider_links).joinedload(VenueProvider.provider),
            selectinload(VenueCatalog.booked_dates),
        )
        .order_by(VenueCatalog.id.asc())
        .all()
    )
    return (
        [serialize_provider_row(p) for p in providers_rows],
        [serialize_venue_row(v) for v in venues_rows],
    )


def parse_venue_filters_from_url():
    traiteur_id = request.args.get("traiteur_id", "").strip()
    photographer_id = request.args.get("photographer_id", "").strip()
    zaffe_id = request.args.get("zaffe_id", "").strip()
    hero_prov = request.args.get("provider", "").strip()
    if hero_prov:
        p = ServiceProvider.query.filter_by(code=hero_prov, is_active=True).first()
        if p:
            if p.category == "traiteur" and not traiteur_id:
                traiteur_id = p.code
            elif p.category == "photographer" and not photographer_id:
                photographer_id = p.code
            elif p.category == "zaffe" and not zaffe_id:
                zaffe_id = p.code
    return {
        "q": request.args.get("q", "").strip(),
        "region": request.args.get("region", "").strip(),
        "setting": request.args.get("setting", "").strip(),
        "traiteur_id": traiteur_id,
        "photographer_id": photographer_id,
        "zaffe_id": zaffe_id,
    }


def parse_service_filters_from_url():
    return {
        "q": request.args.get("q", "").strip(),
        "category": request.args.get("category", "").strip(),
        "city": request.args.get("city", "").strip(),
        "venue_code": request.args.get("venue_code", "").strip(),
    }


def serialize_couple_workspace(user):
    """Serialize ONLY the authenticated couple's private workspace records."""
    if not user or not user.wedding:
        return None
    today = date.today()
    if user.chat_quota_date != today:
        user.chat_count_today = 0
        user.chat_quota_date = today
        commit_or_rollback()

    w = user.wedding
    return {
        "name": user.name,
        "email": user.email,
        "isAdmin": bool(user.is_admin),
        "googleLinked": bool(user.google_id),
        "hasPassword": bool(user.password_hash),
        "couple": w.couple_names,
        "date": w.wedding_date,
        "city": w.city,
        "budgetUsd": float(w.budget_total_usd),
        "rsvpToken": w.rsvp_token,
        "rsvpOpen": bool(w.rsvp_open),
        "chatCountToday": int(user.chat_count_today),
        "dailyAiLimit": DAILY_AI_LIMIT,
        "savedVenues": [sv.venue_code for sv in w.saved_venues if sv.source == "directory" and sv.venue_code],
        "savedVenueDetails": [
            {
                "id": sv.id,
                "source": sv.source,
                "venueCode": sv.venue_code or "",
                "name": sv.name,
                "town": sv.town,
                "notes": sv.notes,
                "status": sv.status,
                "rating": sv.rating,
            }
            for sv in w.saved_venues
        ],
        "customVenues": [
            {
                "id": f"cv_{sv.id}",
                "dbId": sv.id,
                "name": sv.name,
                "town": sv.town,
                "lat": float(sv.lat) if sv.lat is not None else None,
                "lon": float(sv.lon) if sv.lon is not None else None,
                "notes": sv.notes,
                "status": sv.status,
                "rating": sv.rating,
            }
            for sv in w.saved_venues
            if sv.source == "custom"
        ],
        "guests": [
            {
                "id": g_row.id,
                "name": g_row.name,
                "phone": g_row.phone,
                "status": g_row.rsvp_status,
                "plus": g_row.plus_ones,
                "diet": g_row.dietary_notes,
            }
            for g_row in w.guests
        ],
        "budget": [
            {
                "id": b.id,
                "cat": b.category,
                "item": b.title,
                "est": float(b.estimated_usd),
                "act": float(b.actual_usd),
                "stage": b.payment_status,
            }
            for b in w.budget_items
        ],
        "bookings": [
            {
                "id": bk.id,
                "kind": bk.booking_kind,
                "venueId": bk.venue_code,
                "providerCode": bk.provider.code if bk.provider else (bk.venue_code or ""),
                "isCustomProvider": bool(bk.booking_kind == "service" and bk.provider_id is None and not bk.venue_code),
                "type": bk.request_type,
                "name": bk.target_name,
                "date": bk.event_date,
                "usd": float(bk.budget_estimate_usd),
                "status": bk.status,
            }
            for bk in w.bookings
        ],
        "providerMessages": [
            {
                "id": pm.id,
                "providerCode": pm.provider.code if pm.provider else "",
                "providerName": pm.provider.name if pm.provider else "Provider",
                "category": pm.provider.category if pm.provider else "provider",
                "sender": pm.sender_role,
                "body": pm.body,
                "sentAt": pm.created_at.strftime("%Y-%m-%d %H:%M") if pm.created_at else "",
            }
            for pm in w.provider_messages
        ],
    }
