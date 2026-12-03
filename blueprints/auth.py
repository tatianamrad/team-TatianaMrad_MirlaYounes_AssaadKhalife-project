"""
blueprints/auth.py -- Couple Sign In, Registration, Google OAuth 2.0 (Authlib),
Account Profile & Currency Preferences (hardened for OWASP Top 10:2025).
"""
from datetime import date
from decimal import Decimal, InvalidOperation

from flask import Blueprint, current_app, flash, jsonify, redirect, render_template, request, session, url_for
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
    limiter,
    login_required,
    oauth,
    serialize_couple_workspace,
    verify_csrf,
    wants_json,
)
from models import User, Wedding, db
from validators import VALID_WEDDING_REGIONS, clean_iso_date, validate_login, validate_signup

auth_bp = Blueprint("auth", __name__)

GENERIC_LOGIN_ERROR = "Email or password is incorrect."


@auth_bp.route("/auth")
def auth_page():
    """Sign In / Create Account Page (renders 3-step wizard when registering signed out)."""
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
            {
                "couple": couple_data["couple"],
                "email": couple_data["email"],
                "date": couple_data["date"],
                "city": couple_data["city"],
                "budgetUsd": couple_data["budgetUsd"],
                "googleLinked": couple_data["googleLinked"],
            }
            if couple_data
            else None
        ),
    }
    if mode == "register" and not couple_data:
        return render_template("signup_steps.html", page_bootstrap=bootstrap)
    return render_template("auth.html", page_bootstrap=bootstrap)


@auth_bp.route("/register")
def register_page():
    return redirect(url_for("auth.auth_page", mode="register", next=request.args.get("next", "")))


@auth_bp.route("/onboarding")
@login_required
def onboarding_page():
    """First-time couple onboarding wizard (for brand-new Google OAuth sign-ins)."""
    user = get_current_user()
    curr, rate = get_currency_prefs()
    couple_data = serialize_couple_workspace(user)
    next_url = _safe_internal_next(request.args.get("next", ""), default="/dashboard")
    name_parts = (user.name or "").strip().split(None, 1)
    first_guess = name_parts[0] if name_parts else ""
    last_guess = name_parts[1] if len(name_parts) > 1 else ""

    bootstrap = {
        "signedIn": True,
        "onboardingMode": True,
        "prefillFirst": first_guess,
        "prefillLast": last_guess,
        "nextUrl": next_url,
        "googleConfigured": is_google_oauth_configured(),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "couple": couple_data,
    }
    return render_template("signup_steps.html", page_bootstrap=bootstrap)


@auth_bp.route("/profile")
@login_required
def profile_page():
    """Authenticated Couple Profile & Account Settings Page."""
    user = get_current_user()
    curr, rate = get_currency_prefs()
    couple_data = serialize_couple_workspace(user)

    bootstrap = {
        "signedIn": True,
        "googleConfigured": is_google_oauth_configured(),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "couple": couple_data,
    }
    return render_template("profile.html", page_bootstrap=bootstrap)


@auth_bp.route("/profile/password", methods=["POST"])
@login_required
@limiter.limit("10 per minute")
def update_password():
    """Set or update the couple's account password."""
    verify_csrf()
    user = get_current_user()
    data = request.get_json(silent=True) or request.form
    current_pw = str(data.get("current_password", ""))
    new_pw = str(data.get("new_password", ""))

    if user.password_hash:
        if not current_pw or not check_password_hash(user.password_hash, current_pw):
            current_app.logger.warning(
                "SECURITY 400 failed password update user_id=%s ip=%s",
                user.id,
                request.remote_addr,
            )
            return jsonify({"ok": False, "error": "Current password is incorrect."}), 400

    if len(new_pw) < 8 or len(new_pw) > 128:
        return jsonify({"ok": False, "error": "New password must be between 8 and 128 characters."}), 400

    user.password_hash = generate_password_hash(new_pw)
    if not commit_or_rollback():
        return jsonify({"ok": False, "error": "Could not update password. Please try again."}), 500
    return jsonify({"ok": True, "couple": serialize_couple_workspace(user)})


@auth_bp.route("/signup", methods=["GET", "POST"])
@limiter.limit("10 per minute", methods=["POST"])
def signup():
    if request.method == "GET":
        return redirect(url_for("auth.auth_page", mode="register", next=request.args.get("next", "")))

    verify_csrf()
    payload = request.get_json(silent=True) if request.is_json else request.form
    errors, email, couple_names = validate_signup(payload)
    if User.query.filter_by(email=email).first():
        errors["email"] = "Unable to create account with those details. Please sign in or check your email."

    if errors:
        msg = next(iter(errors.values()))
        if wants_json():
            return jsonify({"ok": False, "error": msg, "errors": errors}), 400
        flash(msg)
        return redirect(url_for("auth.auth_page", mode="register"))

    city = str(payload.get("city", "All of Lebanon")).strip()
    if city not in VALID_WEDDING_REGIONS:
        city = "All of Lebanon"
    w_date = clean_iso_date(payload.get("wedding_date"), "TBD")
    curr_choice = str(payload.get("currency", "USD")).strip().upper()
    _, rate = get_currency_prefs()
    try:
        raw_budget = Decimal(str(payload.get("budget_total", "0")))
    except (InvalidOperation, ValueError):
        raw_budget = Decimal("0")
    budget_usd = (raw_budget / Decimal(str(rate))) if curr_choice == "LBP" else raw_budget
    budget_usd = max(Decimal("0.00"), budget_usd.quantize(Decimal("0.01")))

    account_name = str(payload.get("account_name", "")).strip()[:120] or couple_names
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
        msg = "Could not create your account right now. Please try again."
        if wants_json():
            return jsonify({"ok": False, "error": msg}), 500
        flash(msg)
        return redirect(url_for("auth.auth_page", mode="register"))

    establish_authenticated_session(user, currency=curr_choice)
    flash(f"Welcome, {wedding.couple_names}! Let's start planning.", "welcome")

    dest = _safe_internal_next(payload.get("next", ""), default="/dashboard")
    if wants_json():
        return jsonify({
            "ok": True,
            "redirectUrl": dest,
            "csrfToken": get_csrf_token(),
            "couple": serialize_couple_workspace(user),
        })
    return redirect(dest)


@auth_bp.route("/login", methods=["GET", "POST"])
@limiter.limit("10 per minute", methods=["POST"])
def login():
    if request.method == "GET":
        return redirect(url_for("auth.auth_page", mode="login", next=request.args.get("next", "")))

    verify_csrf()
    payload = request.get_json(silent=True) if request.is_json else request.form
    errors, email = validate_login(payload)
    if errors:
        if wants_json():
            return jsonify({"ok": False, "error": GENERIC_LOGIN_ERROR}), 400
        flash(GENERIC_LOGIN_ERROR)
        return redirect(url_for("auth.auth_page", mode="login"))

    user = User.query.filter_by(email=email).first()
    password = str(payload.get("password", ""))

    # Generic failure message prevents account enumeration (including OAuth-only accounts)
    if (
        not user
        or not user.is_active
        or not user.password_hash
        or not check_password_hash(user.password_hash, password)
    ):
        current_app.logger.warning("SECURITY 401 failed login ip=%s", request.remote_addr)
        if wants_json():
            return jsonify({"ok": False, "error": GENERIC_LOGIN_ERROR}), 401
        flash(GENERIC_LOGIN_ERROR)
        return redirect(url_for("auth.auth_page", mode="login"))

    establish_authenticated_session(user)
    if user.wedding:
        flash(f"Welcome back, {user.wedding.couple_names}!", "welcome")

    dest = _safe_internal_next(payload.get("next", ""), default="/dashboard")
    if wants_json():
        return jsonify({
            "ok": True,
            "redirectUrl": dest,
            "csrfToken": get_csrf_token(),
            "couple": serialize_couple_workspace(user),
        })
    return redirect(dest)


@auth_bp.route("/auth/google")
@limiter.limit("20 per minute")
def google_login():
    """Initiate Google OAuth 2.0 / OpenID Connect sign-in via Authlib."""
    next_dest = _safe_internal_next(request.args.get("next", ""), default="/dashboard")
    session["oauth_next"] = next_dest

    # Preserve wizard answers if the user clicked "Continue with Google" on Step 3 of signup_steps
    pre_couple = str(request.args.get("couple_names", "")).strip()[:180]
    if pre_couple:
        pre_city = str(request.args.get("city", "All of Lebanon")).strip()
        if pre_city not in VALID_WEDDING_REGIONS:
            pre_city = "All of Lebanon"
        try:
            pre_budget = max(Decimal("0.00"), Decimal(str(request.args.get("budget_total", "0"))).quantize(Decimal("0.01")))
        except (InvalidOperation, ValueError):
            pre_budget = Decimal("0.00")
        session["oauth_onboarding"] = {
            "couple_names": pre_couple,
            "wedding_date": clean_iso_date(request.args.get("wedding_date"), "TBD"),
            "city": pre_city,
            "budget_usd": str(pre_budget),
            "stage": str(request.args.get("stage", "")).strip()[:24],
        }
    else:
        session.pop("oauth_onboarding", None)

    if not is_google_oauth_configured():
        flash("Google Sign-In is temporarily unavailable until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set in .env.")
        return redirect(url_for("auth.auth_page", next=next_dest))

    redirect_uri = url_for("auth.google_callback", _external=True)
    return oauth.google.authorize_redirect(redirect_uri)


@auth_bp.route("/auth/google/callback")
@limiter.limit("20 per minute")
def google_callback():
    """Verify Google OIDC callback, link or provision Couple + Wedding, and establish session."""
    next_dest = _safe_internal_next(session.pop("oauth_next", ""), default="/dashboard")
    pre_onboard = session.pop("oauth_onboarding", None)

    if not is_google_oauth_configured():
        return redirect(url_for("auth.auth_page", next=next_dest))

    try:
        token = oauth.google.authorize_access_token()
        userinfo = token.get("userinfo")
        if not userinfo:
            userinfo = oauth.google.userinfo()

        sub = str((userinfo or {}).get("sub") or "").strip()
        email = str((userinfo or {}).get("email") or "").strip().lower()
        email_verified = (userinfo or {}).get("email_verified", True)
        raw_name = str((userinfo or {}).get("name") or "").strip()

        if not sub or not email or not email_verified:
            current_app.logger.warning("SECURITY 401 unverified Google OAuth callback ip=%s", request.remote_addr)
            flash("Google Sign-In did not return a verified email address.")
            return redirect(url_for("auth.auth_page", next=next_dest))

        display_name = (raw_name[:160] if raw_name else email.split("@")[0].title()) or "New Couple"

        active_user = get_current_user()
        if active_user:
            conflict = User.query.filter(User.google_id == sub, User.id != active_user.id).first()
            if conflict:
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

        if not user.wedding:
            if isinstance(pre_onboard, dict) and pre_onboard.get("couple_names"):
                c_names = str(pre_onboard["couple_names"])[:180]
                w_date = clean_iso_date(pre_onboard.get("wedding_date"), "TBD")
                w_city = pre_onboard.get("city") if pre_onboard.get("city") in VALID_WEDDING_REGIONS else "All of Lebanon"
                try:
                    w_budget = max(Decimal("0.00"), Decimal(str(pre_onboard.get("budget_usd", "0"))))
                except (InvalidOperation, ValueError):
                    w_budget = Decimal("0.00")
            else:
                c_names = display_name[:180]
                w_date = "TBD"
                w_city = "All of Lebanon"
                w_budget = Decimal("0.00")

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

        # If this is a brand-new Google user who hasn't filled out wedding details yet, send them to /onboarding
        if is_first_time and not (isinstance(pre_onboard, dict) and pre_onboard.get("couple_names")):
            return redirect(url_for("auth.onboarding_page", next=next_dest))

        if isinstance(pre_onboard, dict) and pre_onboard.get("stage") == "venue" and next_dest == "/dashboard":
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
    payload = request.get_json(silent=True) if request.is_json else request.form
    dest = _safe_internal_next((payload or {}).get("next", ""), default="/")
    session.clear()
    session["currency"] = curr
    session["lbp_rate"] = rate
    if scheme in ("light", "dark"):
        session["color_scheme"] = scheme
    if len(guest_id) == 32:
        session["guest_ai_id"] = guest_id
    if wants_json():
        return jsonify({"ok": True, "redirectUrl": dest, "csrfToken": get_csrf_token()})
    return redirect(dest)


@auth_bp.route("/preferences/theme", methods=["POST"])
def update_theme_preference():
    verify_csrf()
    data = request.get_json(silent=True) or request.form
    raw = str(data.get("scheme", "")).strip().lower()
    if raw in ("light", "dark"):
        session["color_scheme"] = raw
    else:
        session.pop("color_scheme", None)
    return jsonify({"ok": True, "colorScheme": get_color_scheme_pref()})


@auth_bp.route("/preferences/currency", methods=["POST"])
def update_currency():
    verify_csrf()
    data = request.get_json(silent=True) or request.form
    curr = str(data.get("currency", session.get("currency", "USD"))).strip().upper()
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
    return jsonify({"ok": True, "currency": c_out, "lbpRate": r_out})
