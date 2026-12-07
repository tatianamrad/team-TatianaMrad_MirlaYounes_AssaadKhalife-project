"""
3a2belkon (عقبالكن) -- Lebanese Wedding Discovery & Planning Atelier (Flask + PostgreSQL).

Modular Flask application registering 5 domain Blueprints:
  - public   (/, /map, /venues, /services, /api/*)
  - auth     (/auth, /register, /signup, /login, /profile*, /auth/google*, /logout, /preferences/*)
  - planning (/dashboard, /wedding/*, /shortlist/*, /guests/*, /rsvp/<token>, /budget/*)
  - bookings (/bookings/*, /messages/provider)
  - chat     (/chat)
"""
from datetime import date, timedelta
import os

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

from flask import Flask, flash, g, redirect, render_template, request, session, url_for
from jinja2 import select_autoescape
from sqlalchemy import inspect, text

from blueprints import ALL_BLUEPRINTS
from helpers import (
    DAILY_AI_LIMIT,
    get_color_scheme_pref,
    get_csrf_token,
    get_currency_prefs,
    get_guest_ai_used_today,
    get_guest_daily_ai_limit,
    init_oauth,
    json_err,
    limiter,
    wants_json,
)
from models import User, db
from seed_data import seed_database


def database_uri():
    """Resolve PostgreSQL connection URI from DATABASE_URL (no local SQLite fallback)."""
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL environment variable is required (PostgreSQL).")
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
    if ".render.com" in url and "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return url


def _ensure_user_columns():
    """Ensure upgraded databases have latest user flags and TEXT api_place_id columns."""
    inspector = inspect(db.engine)
    table_names = set(inspector.get_table_names())
    with db.engine.begin() as conn:
        if "users" in table_names:
            existing_cols = {col["name"] for col in inspector.get_columns("users")}
            if "is_active" not in existing_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE"))
            if "is_admin" not in existing_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE"))
        if db.engine.dialect.name == "postgresql" and "venue_catalog" in table_names:
            vc_cols = {col["name"]: col for col in inspector.get_columns("venue_catalog")}
            if "api_place_id" in vc_cols and getattr(vc_cols["api_place_id"]["type"], "length", None):
                conn.execute(text("ALTER TABLE venue_catalog ALTER COLUMN api_place_id TYPE TEXT"))


def _render_error(code, title, msg):
    if wants_json():
        return json_err(str(msg), code)
    return render_template("404.html", status_code=code, error_title=title, error_message=str(msg)), code


def create_app(test_config=None):
    flask_app = Flask(__name__)
    flask_app.jinja_env.autoescape = select_autoescape(["html", "htm", "xml", "j2"])

    env_secret = os.environ.get("SECRET_KEY", "").strip()
    if os.environ.get("RENDER") and not env_secret:
        raise RuntimeError("SECRET_KEY must be configured in production environment variables.")
    flask_app.secret_key = env_secret or "dev-only-local-3a2belkon-secret"

    db_uri = (test_config or {}).get("SQLALCHEMY_DATABASE_URI") or database_uri()
    flask_app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=bool(os.environ.get("RENDER")),
        PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
        SEND_FILE_MAX_AGE_DEFAULT=timedelta(days=7),
        SQLALCHEMY_DATABASE_URI=db_uri,
        SQLALCHEMY_TRACK_MODIFICATIONS=False,
        SQLALCHEMY_ENGINE_OPTIONS={"pool_pre_ping": True, "pool_recycle": 280},
    )

    if test_config:
        flask_app.config.update(test_config)

    db.init_app(flask_app)
    limiter.init_app(flask_app)
    init_oauth(flask_app)

    for bp in ALL_BLUEPRINTS:
        flask_app.register_blueprint(bp)

    @flask_app.before_request
    def enforce_active_user():
        """Load g.user and verify user.is_active on every request (OWASP A07)."""
        g.user = None
        uid = session.get("user_id")
        if not uid:
            return None
        try:
            user = db.session.get(User, int(uid))
        except (TypeError, ValueError):
            session.pop("user_id", None)
            return None

        if not user:
            session.pop("user_id", None)
            return None

        if not user.is_active:
            flask_app.logger.warning("SECURITY 403 deactivated account blocked user_id=%s path=%s", user.id, request.path)
            session.clear()
            if wants_json():
                return json_err("This account has been deactivated.", 403)
            flash("This account has been deactivated.")
            return redirect(url_for("auth.auth_page"))

        g.user = user
        return None

    @flask_app.after_request
    def apply_security_headers(response):
        """Apply Cache-Control, CSP, nosniff, frame protection, Permissions-Policy, and HSTS."""
        if response.mimetype == "text/html":
            response.headers["Cache-Control"] = "no-store"

        response.headers.setdefault(
            "Content-Security-Policy",
            (
                "default-src 'self'; "
                "script-src 'self'; "
                "object-src 'none'; "
                "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; "
                "font-src 'self' https://fonts.gstatic.com; "
                "img-src 'self' data: https:; "
                "connect-src 'self'; "
                "frame-ancestors 'none'; "
                "base-uri 'self'; "
                "form-action 'self' https://accounts.google.com"
            ),
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=()")

        if os.environ.get("RENDER") or request.is_secure:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    @flask_app.context_processor
    def inject_globals():
        curr, rate = get_currency_prefs()
        user = getattr(g, "user", None)
        today = date.today()
        if user and user.wedding:
            ai_used = int(user.chat_count_today or 0) if user.chat_quota_date == today else 0
            ai_limit, ai_is_guest = DAILY_AI_LIMIT, False
        else:
            ai_used = get_guest_ai_used_today(today)
            ai_limit, ai_is_guest = get_guest_daily_ai_limit(), True
        return {
            "current_user": user,
            "csrf_token": get_csrf_token(),
            "active_currency": curr,
            "active_lbp_rate": rate,
            "color_scheme_meta": get_color_scheme_pref(),
            "ai_quota_used": ai_used,
            "ai_quota_limit": ai_limit,
            "ai_is_guest": ai_is_guest,
        }

    @flask_app.errorhandler(403)
    def handle_forbidden(err):
        msg = getattr(err, "description", None) or "You do not have permission to perform this action."
        flask_app.logger.warning("SECURITY 403 Forbidden path=%s ip=%s", request.path, request.remote_addr)
        return _render_error(403, "Access Denied", msg)

    @flask_app.errorhandler(404)
    def handle_not_found(_err):
        if wants_json():
            return json_err("The requested resource was not found.", 404)
        return _render_error(404, "Page Not Found", "We could not find that page on 3a2belkon.")

    @flask_app.errorhandler(429)
    def handle_rate_limit(_err):
        flask_app.logger.warning("SECURITY 429 Rate limit exceeded path=%s ip=%s", request.path, request.remote_addr)
        if wants_json():
            return json_err("Too many requests. Please wait a moment and try again.", 429)
        return _render_error(429, "Too Many Requests", "Please wait a moment before trying again.")

    @flask_app.errorhandler(500)
    def handle_server_error(err):
        db.session.rollback()
        flask_app.logger.error("ERROR 500 on path=%s: %s", request.path, type(err).__name__)
        if wants_json():
            return json_err("An unexpected server error occurred. Please try again.", 500)
        return render_template("500.html"), 500

    if not os.environ.get("SKIP_STARTUP_SEED") and not flask_app.config.get("TESTING"):
        with flask_app.app_context():
            db.create_all()
            _ensure_user_columns()
            seed_database()

    return flask_app


app = (
    create_app({"TESTING": True, "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:"})
    if os.environ.get("APP_TESTING_IMPORT") == "1"
    else create_app()
)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=os.environ.get("FLASK_DEBUG") == "1")
