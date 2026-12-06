"""
blueprints/auth.py -- Couple Sign In, Registration, Google OAuth 2.0 (Authlib),
Account Profile & Currency Preferences (hardened for OWASP Top 10:2025).
"""
from datetime import date
from decimal import Decimal

from flask import Blueprint, current_app, flash, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from helpers import (
    _safe_internal_next,
    commit_or_rollback,
    establish_authenticated_session,
    generate_rsvp_token,
    get_color_scheme_pref,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    is_google_oauth_configured,
    json_err,
    json_ok,
    limiter,
    login_required,
    oauth,
    req_data,
    serialize_couple_workspace,
    to_usd,
    verify_csrf,
    wants_json,
)
from models import User, Wedding, db
from validators import VALID_WEDDING_REGIONS, clean_iso_date, clean_text, validate_login, validate_signup

auth_bp = Blueprint("auth", __name__)

GENERIC_LOGIN_ERROR = "Email or password is incorrect."


def _auth_fail(msg, status=400, mode="login", **extra):
    if wants_json():
        return json_err(msg, status, **extra)
    flash(msg)
    return redirect(url_for("auth.auth_page", mode=mode))


@auth_bp.route("/auth")
def auth_page():
    user = get_current_user()
    curr, rate = get_currency_prefs()
    couple_data = serialize_couple_workspace(user)
    mode = "register" if request.args.get("mode", "login") == "register" else "login"
    next_url = _safe_internal_next(request.args.get("next", ""), default="/dashboard")

    bootstrap = {
        "signedIn": bool(couple_data),
        "authMode": mode,
        "nextUrl": next_url,
        "googleConfigured": is_google_oauth_configured(),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "couple": (
            {k: couple_data[k] for k in ("couple", "email", "date", "city", "budgetUsd", "googleLinked")}
            if couple_data
            else None
        ),
    }
    template = "signup_steps.html" if (mode == "register" and not couple_data) else "auth.html"
    return render_template(template, page_bootstrap=bootstrap)


@auth_bp.route("/register")
def register_page():
    return redirect(url_for("auth.auth_page", mode="register", next=request.args.get("next", "")))


@auth_bp.route("/onboarding")
@login_required
def onboarding_page():
    user = get_current_user()
    curr, rate = get_currency_prefs()
    name_parts = (user.name or "").strip().split(None, 1)
    bootstrap = {
        "signedIn": True,
        "onboardingMode": True,
        "prefillFirst": name_parts[0] if name_parts else "",
        "prefillLast": name_parts[1] if len(name_parts) > 1 else "",
        "nextUrl": _safe_internal_next(request.args.get("next", ""), default="/dashboard"),
        "googleConfigured": is_google_oauth_configured(),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "couple": serialize_couple_workspace(user),
    }
    return render_template("signup_steps.html", page_bootstrap=bootstrap)


@auth_bp.route("/profile")
@login_required
def profile_page():
    user = get_current_user()
    curr, rate = get_currency_prefs()
    bootstrap = {
        "signedIn": True,
        "googleConfigured": is_google_oauth_configured(),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "couple": serialize_couple_workspace(user),
    }
    return render_template("profile.html", page_bootstrap=bootstrap)


@auth_bp.route("/profile/password", methods=["POST"])
@login_required
@limiter.limit("10 per minute")
def update_password():
    verify_csrf()
    user, data = get_current_user(), req_data()
    current_pw = str(data.get("current_password", ""))
    new_pw = str(data.get("new_password", ""))

    if user.password_hash and (not current_pw or not check_password_hash(user.password_hash, current_pw)):
        current_app.logger.warning("SECURITY 400 failed password update user_id=%s ip=%s", user.id, request.remote_addr)
        return json_err("Current password is incorrect.", 400)
    if not (8 <= len(new_pw) <= 128):
        return json_err("New password must be between 8 and 128 characters.", 400)

    user.password_hash = generate_password_hash(new_pw)
    if not commit_or_rollback():
        return json_err("Could not update password. Please try again.", 500)
    return json_ok(couple=serialize_couple_workspace(user))


@auth_bp.route("/signup", methods=["GET", "POST"])
@limiter.limit("10 per minute", methods=["POST"])
def signup():
    if request.method == "GET":
        return redirect(url_for("auth.auth_page", mode="register", next=request.args.get("next", "")))

    verify_csrf()
    payload = req_data()
    errors, email, couple_names = validate_signup(payload)
    if User.query.filter_by(email=email).first():
        errors["email"] = "Unable to create account with those details. Please sign in or check your email."
    if errors:
        return _auth_fail(next(iter(errors.values())), 400, mode="register", errors=errors)

    city = clean_text(payload.get("city"), 100, "All of Lebanon")
    city = city if city in VALID_WEDDING_REGIONS else "All of Lebanon"
    w_date = clean_iso_date(payload.get("wedding_date"), "TBD")
    curr_choice = clean_text(payload.get("currency"), 8, "USD").upper()
    budget_usd = to_usd(payload.get("budget_total", "0"), curr_choice)
    account_name = clean_text(payload.get("account_name"), 120, couple_names)

    user = User(
        name=account_name,
        email=email,
        password_hash=generate_password_hash(str(payload.get("password", ""))),
        is_active=True,
        is_admin=False,
        chat_count_today=0,
        chat_quota_date=date.today(),
    )
    db.session.add(user)
    db.session.flush()

    wedding = Wedding(
        user_id=user.id,
        couple_names=couple_names,
        wedding_date=w_date,
        city=city,
        budget_total_usd=budget_usd,
        rsvp_token=generate_rsvp_token(),
        rsvp_open=True,
    )
    db.session.add(wedding)
    if not commit_or_rollback():
        return _auth_fail("Could not create your account right now. Please try again.", 500, mode="register")

    establish_authenticated_session(user, currency=curr_choice)
    flash(f"Welcome, {wedding.couple_names}! Let's start planning.", "welcome")
    dest = _safe_internal_next(payload.get("next", ""), default="/dashboard")
    if wants_json():
        return json_ok(redirectUrl=dest, csrfToken=get_csrf_token(), couple=serialize_couple_workspace(user))
    return redirect(dest)


@auth_bp.route("/login", methods=["GET", "POST"])
@limiter.limit("10 per minute", methods=["POST"])
def login():
    if request.method == "GET":
        return redirect(url_for("auth.auth_page", mode="login", next=request.args.get("next", "")))

    verify_csrf()
    payload = req_data()
    errors, email = validate_login(payload)
    if errors:
        return _auth_fail(GENERIC_LOGIN_ERROR, 400, mode="login")

    user = User.query.filter_by(email=email).first()
    password = str(payload.get("password", ""))
    if not user or not user.is_active or not user.password_hash or not check_password_hash(user.password_hash, password):
        current_app.logger.warning("SECURITY 401 failed login ip=%s", request.remote_addr)
        return _auth_fail(GENERIC_LOGIN_ERROR, 401, mode="login")

    establish_authenticated_session(user)
    if user.wedding:
        flash(f"Welcome back, {user.wedding.couple_names}!", "welcome")
    dest = _safe_internal_next(payload.get("next", ""), default="/dashboard")
    if wants_json():
        return json_ok(redirectUrl=dest, csrfToken=get_csrf_token(), couple=serialize_couple_workspace(user))
    return redirect(dest)


@auth_bp.route("/auth/google")
@limiter.limit("20 per minute")
def google_login():
    next_dest = _safe_internal_next(request.args.get("next", ""), default="/dashboard")
    session["oauth_next"] = next_dest

    pre_couple = clean_text(request.args.get("couple_names"), 180)
    if pre_couple:
        pre_city = clean_text(request.args.get("city"), 100, "All of Lebanon")
        session["oauth_onboarding"] = {
            "couple_names": pre_couple,
            "wedding_date": clean_iso_date(request.args.get("wedding_date"), "TBD"),
            "city": pre_city if pre_city in VALID_WEDDING_REGIONS else "All of Lebanon",
            "budget_usd": str(to_usd(request.args.get("budget_total", "0"), "USD")),
            "stage": clean_text(request.args.get("stage"), 24),
        }
    else:
        session.pop("oauth_onboarding", None)

    if not is_google_oauth_configured():
        flash("Google Sign-In is temporarily unavailable until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set in .env.")
        return redirect(url_for("auth.auth_page", next=next_dest))

    return oauth.google.authorize_redirect(url_for("auth.google_callback", _external=True))


@auth_bp.route("/auth/google/callback")
@limiter.limit("20 per minute")
def google_callback():
    next_dest = _safe_internal_next(session.pop("oauth_next", ""), default="/dashboard")
    pre_onboard = session.pop("oauth_onboarding", None)

    if not is_google_oauth_configured():
        return redirect(url_for("auth.auth_page", next=next_dest))

    try:
        token = oauth.google.authorize_access_token()
        userinfo = token.get("userinfo") or oauth.google.userinfo()
        sub = clean_text((userinfo or {}).get("sub"), 255)
        email = clean_text((userinfo or {}).get("email"), 255).lower()
        email_verified = (userinfo or {}).get("email_verified", True)
        raw_name = clean_text((userinfo or {}).get("name"), 160)

        if not sub or not email or not email_verified:
            current_app.logger.warning("SECURITY 401 unverified Google OAuth callback ip=%s", request.remote_addr)
            flash("Google Sign-In did not return a verified email address.")
            return redirect(url_for("auth.auth_page", next=next_dest))

        display_name = raw_name or email.split("@")[0].title() or "New Couple"
        active_user = get_current_user()
        if active_user:
            if User.query.filter(User.google_id == sub, User.id != active_user.id).first():
                flash("That Google account is already linked to another 3a2belkon profile.")
                return redirect(url_for("auth.profile_page"))
            active_user.google_id = sub
            commit_or_rollback()
            return redirect(next_dest)

        user = User.query.filter_by(google_id=sub).first()
        if not user:
            user = User.query.filter_by(email=email).first()
            if user:
                user.google_id = sub

        if user and not user.is_active:
            current_app.logger.warning("SECURITY 403 deactivated Google login blocked user_id=%s", user.id)
            flash("This account has been deactivated.")
            return redirect(url_for("auth.auth_page"))

        is_first_time = user is None or user.wedding is None
        if not user:
            user = User(
                name=display_name,
                email=email,
                google_id=sub,
                password_hash=None,
                is_active=True,
                is_admin=False,
                chat_count_today=0,
                chat_quota_date=date.today(),
            )
            db.session.add(user)
            db.session.flush()

        has_pre_onboard = isinstance(pre_onboard, dict) and bool(pre_onboard.get("couple_names"))
        if not user.wedding:
            if has_pre_onboard:
                c_names = clean_text(pre_onboard["couple_names"], 180, display_name)
                w_date = clean_iso_date(pre_onboard.get("wedding_date"), "TBD")
                w_city = pre_onboard.get("city") if pre_onboard.get("city") in VALID_WEDDING_REGIONS else "All of Lebanon"
                w_budget = to_usd(pre_onboard.get("budget_usd", "0"), "USD")
            else:
                c_names, w_date, w_city, w_budget = display_name[:180], "TBD", "All of Lebanon", Decimal("0.00")

            db.session.add(
                Wedding(
                    user_id=user.id,
                    couple_names=c_names,
                    wedding_date=w_date,
                    city=w_city,
                    budget_total_usd=w_budget,
                    rsvp_token=generate_rsvp_token(),
                    rsvp_open=True,
                )
            )

        db.session.commit()
        establish_authenticated_session(user)

        if is_first_time and not has_pre_onboard:
            return redirect(url_for("auth.onboarding_page", next=next_dest))
        if has_pre_onboard and pre_onboard.get("stage") == "venue" and next_dest == "/dashboard":
            next_dest = "/map"

        flash(f"Welcome, {user.wedding.couple_names}! Let's start planning.", "welcome")
        return redirect(next_dest)
    except Exception as exc:
        db.session.rollback()
        current_app.logger.warning("SECURITY OAuth callback failed (%s) ip=%s", type(exc).__name__, request.remote_addr)
        flash("Google Sign-In could not be completed. Verify your Google OAuth Client ID, Secret, and Authorized Redirect URI.")
        return redirect(url_for("auth.auth_page", next=next_dest))


@auth_bp.route("/logout", methods=["POST"])
def logout():
    verify_csrf()
    curr, rate = get_currency_prefs()
    scheme = get_color_scheme_pref()
    guest_id = str(session.get("guest_ai_id") or "").strip()
    dest = _safe_internal_next(req_data().get("next", ""), default="/")
    session.clear()
    session["currency"] = curr
    session["lbp_rate"] = rate
    if scheme in ("light", "dark"):
        session["color_scheme"] = scheme
    if len(guest_id) == 32:
        session["guest_ai_id"] = guest_id
    if wants_json():
        return json_ok(redirectUrl=dest, csrfToken=get_csrf_token())
    return redirect(dest)


@auth_bp.route("/preferences/theme", methods=["POST"])
def update_theme_preference():
    verify_csrf()
    raw = clean_text(req_data().get("scheme"), 16).lower()
    if raw in ("light", "dark"):
        session["color_scheme"] = raw
    else:
        session.pop("color_scheme", None)
    return json_ok(colorScheme=get_color_scheme_pref())


@auth_bp.route("/preferences/currency", methods=["POST"])
def update_currency():
    verify_csrf()
    data = req_data()
    curr = clean_text(data.get("currency", session.get("currency", "USD")), 8).upper()
    if curr in ("USD", "LBP"):
        session["currency"] = curr
    if "lbp_rate" in data:
        try:
            rate = int(float(data.get("lbp_rate", 89500)))
            if rate >= 1000:
                session["lbp_rate"] = rate
        except (TypeError, ValueError):
            pass
    c_out, r_out = get_currency_prefs()
    return json_ok(currency=c_out, lbpRate=r_out)
