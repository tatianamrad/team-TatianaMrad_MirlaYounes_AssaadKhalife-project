"""
Automated pytest suite for 3a2belkon (GIN446 — Web Programming, USEK).

Verifies:
  1. Public pages, mandatory GIN446/USEK footer disclaimer, single <main>, meta CSRF, and CSP headers.
  2. Sign-up, login, session fixation rotation, generic auth error (anti-enumeration), user.is_active, CSRF, and rate limiting.
  3. OWASP A01 row-ownership (403 IDOR) across shortlist, guests, budget, and bookings, plus 403 admin-only endpoints.
  4. Venue date double-booking lock (409), isolated guest /rsvp/<token>, and /chat AI concierge + phone PII guard + quota.
  5. Static AGENTS.md compliance across templates, CSS, and JavaScript (0 <style>, 0 style="", 0 inline <script>, 0 inline on*=, 0 innerHTML, 0 var, all scripts deferred).
"""
import glob
import os
import re
import sys

import pytest

REPO_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_DIR not in sys.path:
    sys.path.insert(0, REPO_DIR)

os.environ["SKIP_STARTUP_SEED"] = "1"
os.environ["APP_TESTING_IMPORT"] = "1"

from app import create_app  # noqa: E402
from helpers import limiter  # noqa: E402
from models import BudgetItem, Guest, GuestAiUsage, SavedVenue, ServiceBooking, User, VenueCatalog, db  # noqa: E402
from seed_data import seed_database  # noqa: E402

MANDATORY_DISCLAIMER = (
    "This website is created for educational purposes only, as part of the "
    "GIN446 — Web Programming course, School of Engineering, USEK."
)


@pytest.fixture()
def app_instance(tmp_path, monkeypatch):
    monkeypatch.setattr("api_client.geocode_lebanon", lambda *_a, **_kw: {
        "lat": 34.123,
        "lon": 35.651,
        "place_id": "test_place",
        "formatted": "Byblos, Lebanon",
        "city": "Byblos",
        "provider": "Test Stub",
    })
    db_file = tmp_path / "test_3a2belkon.db"
    test_app = create_app({
        "TESTING": True,
        "SECRET_KEY": "pytest-secret-key-3a2belkon",
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_file}",
        "RATELIMIT_ENABLED": True,
    })
    with test_app.app_context():
        limiter.reset()
        db.create_all()
        seed_database()
        yield test_app
        db.session.remove()
        db.drop_all()


@pytest.fixture()
def client(app_instance):
    return app_instance.test_client()


def _extract_csrf(client, path="/auth"):
    resp = client.get(path)
    html = resp.get_data(as_text=True)
    match = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
    assert match, f"Missing <meta name='csrf-token'> on {path}"
    return match.group(1)


def _signup_and_get_csrf(client, email, couple="Layla & Karim", password="Password123!"):
    csrf = _extract_csrf(client, "/auth")
    resp = client.post(
        "/signup",
        json={
            "email": email,
            "password": password,
            "couple_names": couple,
            "wedding_date": "2027-08-28",
            "city": "Byblos",
            "budget_total": 35000,
            "currency": "USD",
        },
        headers={"X-CSRFToken": csrf, "Accept": "application/json"},
    )
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["ok"] is True
    return body["csrfToken"]


# ---------- 1. Public Pages, Landmarks, Disclaimer & Headers ----------

@pytest.mark.parametrize("path", ["/", "/map", "/venues", "/services", "/auth", "/auth?mode=register"])
def test_public_pages_include_disclaimer_single_main_and_csp(client, path):
    resp = client.get(path)
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert MANDATORY_DISCLAIMER in html
    assert "<footer" in html
    assert len(re.findall(r"<main\b", html)) == 1
    assert 'name="csrf-token"' in html
    assert "&#128274;" not in html
    assert "🔒" not in html
    assert "Sign up to use" not in html
    assert "free account" not in html.lower()
    if path != "/auth?mode=register":
        assert 'id="lxThemeToggle"' in html
    if path.startswith("/auth") or path == "/":
        assert 'class="currency-switch"' not in html
    csp = resp.headers.get("Content-Security-Policy", "")
    assert "script-src 'self'" in csp
    assert resp.headers.get("X-Content-Type-Options") == "nosniff"


def test_custom_404_handler_hides_stack_traces(client):
    resp = client.get("/nonexistent-route-xyz")
    assert resp.status_code == 404
    html = resp.get_data(as_text=True)
    assert "Page Not Found" in html
    assert "Traceback" not in html
    assert MANDATORY_DISCLAIMER in html

    json_resp = client.get("/nonexistent-route-xyz", headers={"Accept": "application/json"})
    assert json_resp.status_code == 404
    assert json_resp.get_json()["ok"] is False


# ---------- 2. Authentication, Session Fixation, CSRF, is_active & Rate Limit ----------

def test_csrf_required_on_state_changing_post(client):
    resp = client.post("/login", json={"email": "a@b.com", "password": "Password123!"})
    assert resp.status_code == 400


def test_signup_login_session_rotation_and_logout(client, app_instance):
    pre_login_csrf = _extract_csrf(client, "/auth")
    with client.session_transaction() as sess:
        sess["stale_attacker_key"] = "must_be_cleared_on_login"

    new_csrf = _signup_and_get_csrf(client, "couple1@example.com")
    assert new_csrf != pre_login_csrf

    with client.session_transaction() as sess:
        assert "stale_attacker_key" not in sess
        assert sess.get("user_id") is not None

    # Profile & Dashboard accessible when signed in
    assert client.get("/dashboard").status_code == 200
    assert client.get("/profile").status_code == 200

    # Logout via POST clears session
    out = client.post("/logout", json={"next": "/"}, headers={"X-CSRFToken": new_csrf})
    assert out.status_code == 200
    assert client.get("/dashboard").status_code == 302


def test_generic_login_error_prevents_enumeration_including_oauth_users(client, app_instance):
    with app_instance.app_context():
        oauth_user = User(
            name="Google Couple",
            email="googleonly@example.com",
            google_id="google-sub-123",
            password_hash=None,
            is_active=True,
        )
        db.session.add(oauth_user)
        db.session.commit()

    csrf = _extract_csrf(client, "/auth")
    r_unknown = client.post(
        "/login",
        json={"email": "nobody@example.com", "password": "Password123!"},
        headers={"X-CSRFToken": csrf},
    )
    r_oauth = client.post(
        "/login",
        json={"email": "googleonly@example.com", "password": "Password123!"},
        headers={"X-CSRFToken": csrf},
    )
    assert r_unknown.status_code == 401
    assert r_oauth.status_code == 401
    assert r_unknown.get_json()["error"] == "Email or password is incorrect."
    assert r_oauth.get_json()["error"] == "Email or password is incorrect."


def test_deactivated_user_blocked_on_every_request(client, app_instance):
    csrf = _signup_and_get_csrf(client, "activecheck@example.com")
    with app_instance.app_context():
        u = User.query.filter_by(email="activecheck@example.com").first()
        u.is_active = False
        db.session.commit()

    resp = client.get("/dashboard", headers={"Accept": "application/json"})
    assert resp.status_code == 403
    assert "deactivated" in resp.get_json()["error"].lower()


def test_login_rate_limiting_enforced(client):
    csrf = _extract_csrf(client, "/auth")
    statuses = []
    for _ in range(12):
        r = client.post(
            "/login",
            json={"email": "ratelimit@example.com", "password": "WrongPassword123"},
            headers={"X-CSRFToken": csrf},
        )
        statuses.append(r.status_code)
    assert 429 in statuses


# ---------- 3. OWASP A01 Row Ownership (403 IDOR) & Admin Role Checks ----------

def test_idor_cross_couple_mutations_return_403_and_admin_endpoints_guarded(app_instance):
    client_a = app_instance.test_client()
    client_b = app_instance.test_client()

    csrf_a = _signup_and_get_csrf(client_a, "couple_a@example.com", "Alice & Amin")
    csrf_b = _signup_and_get_csrf(client_b, "couple_b@example.com", "Bissan & Bassam")

    # Couple A creates shortlist, guest, budget, and booking records
    assert client_a.post(
        "/shortlist/custom",
        json={"name": "Villa A", "town": "Byblos"},
        headers={"X-CSRFToken": csrf_a},
    ).status_code == 200
    assert client_a.post(
        "/guests/add",
        json={"name": "Guest A", "phone": "03 123 456", "status": "attending", "plus_ones": 1},
        headers={"X-CSRFToken": csrf_a},
    ).status_code == 200
    assert client_a.post(
        "/budget/add",
        json={"category": "Venue", "title": "Deposit A", "estimated": 5000, "actual": 2000, "currency": "USD"},
        headers={"X-CSRFToken": csrf_a},
    ).status_code == 200
    assert client_a.post(
        "/bookings/provider",
        json={"provider_code": "p1"},
        headers={"X-CSRFToken": csrf_a},
    ).status_code == 200

    with app_instance.app_context():
        u_a = User.query.filter_by(email="couple_a@example.com").first()
        sv_id = SavedVenue.query.filter_by(wedding_id=u_a.wedding.id).first().id
        g_id = Guest.query.filter_by(wedding_id=u_a.wedding.id).first().id
        b_id = BudgetItem.query.filter_by(wedding_id=u_a.wedding.id).first().id
        bk_id = ServiceBooking.query.filter_by(wedding_id=u_a.wedding.id).first().id

    # Couple B attempting to modify/delete Couple A's records MUST get 403 Forbidden
    assert client_b.post(f"/shortlist/{sv_id}/update", json={"notes": "hijack"}, headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/shortlist/{sv_id}/edit", json={"notes": "hijack"}, headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/shortlist/{sv_id}/delete", headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/guests/{g_id}/edit", json={"name": "Hijack"}, headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/guests/{g_id}/delete", headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/budget/{b_id}/edit", json={"title": "Hijack"}, headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/budget/{b_id}/cycle", headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/budget/{b_id}/delete", headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post(f"/bookings/{bk_id}/delete", headers={"X-CSRFToken": csrf_b}).status_code == 403

    # Non-admin Couple B attempting site-wide Geoapify config or forced coordinate wipe gets 403
    assert client_b.post("/api/config/geoapify", json={"geoapify_key": ""}, headers={"X-CSRFToken": csrf_b}).status_code == 403
    assert client_b.post("/api/venues/gather-coords", json={"force": True}, headers={"X-CSRFToken": csrf_b}).status_code == 403


# ---------- 4. Double-Booking Lock, Isolated Guest RSVP & AI Concierge ----------

def test_venue_date_double_booking_conflict_and_rsvp_isolation(app_instance):
    c1 = app_instance.test_client()
    c2 = app_instance.test_client()
    csrf1 = _signup_and_get_csrf(c1, "book1@example.com")
    csrf2 = _signup_and_get_csrf(c2, "book2@example.com")

    r1 = c1.post(
        "/bookings/venue-date",
        json={"venue_code": "v1", "iso_date": "2027-10-09"},
        headers={"X-CSRFToken": csrf1},
    )
    assert r1.status_code == 200
    token = r1.get_json()["couple"]["rsvpToken"]

    # Second couple attempting the same Saturday gets 409 Conflict
    r2 = c2.post(
        "/bookings/venue-date",
        json={"venue_code": "v1", "iso_date": "2027-10-09"},
        headers={"X-CSRFToken": csrf2},
    )
    assert r2.status_code == 409

    # Add a private guest to Couple 1 and verify Guest RSVP page never leaks existing guests
    c1.post(
        "/guests/add",
        json={"name": "Secret VIP Guest", "phone": "70 999 888", "status": "attending"},
        headers={"X-CSRFToken": csrf1},
    )
    guest_client = app_instance.test_client()
    rsvp_get = guest_client.get(f"/rsvp/{token}")
    assert rsvp_get.status_code == 200
    rsvp_html = rsvp_get.get_data(as_text=True)
    assert "Secret VIP Guest" not in rsvp_html
    assert "999888" not in rsvp_html
    assert MANDATORY_DISCLAIMER in rsvp_html


def test_ai_concierge_connected_and_blocks_phone_pii(client):
    csrf = _signup_and_get_csrf(client, "aiuser@example.com")

    # PII guard blocks Lebanese phone numbers before calling Gemini
    pii_resp = client.post(
        "/chat",
        json={"prompt": "Text Nadine on +961 70 222 333 about seating"},
        headers={"X-CSRFToken": csrf},
    )
    assert pii_resp.status_code == 400
    assert pii_resp.get_json()["piiBlocked"] is True

    # Normal wedding question returns real concierge answer (not placeholder stub)
    ok_resp = client.post(
        "/chat",
        json={"prompt": "How do Raaboun deposits work in Lebanon?"},
        headers={"X-CSRFToken": csrf},
    )
    assert ok_resp.status_code == 200
    data = ok_resp.get_json()
    assert data["ok"] is True
    assert "isn't connected yet" not in data["reply"]
    assert "Raaboun" in data["reply"]


def test_shortlist_notes_guest_edit_and_budget_edit(client):
    csrf = _signup_and_get_csrf(client, "editor@example.com")

    # 1. Shortlist notes + status + rating update (and /edit alias)
    s_add = client.post("/shortlist/toggle", json={"venue_code": "v1"}, headers={"X-CSRFToken": csrf})
    assert s_add.status_code == 200
    sv_id = s_add.get_json()["couple"]["savedVenueDetails"][0]["id"]

    s_upd = client.post(
        f"/shortlist/{sv_id}/update",
        json={"status": "top_choice", "rating": 5, "notes": "Sunset terrace + backup generator included"},
        headers={"X-CSRFToken": csrf},
    )
    assert s_upd.status_code == 200
    sv_detail = s_upd.get_json()["couple"]["savedVenueDetails"][0]
    assert sv_detail["status"] == "top_choice"
    assert sv_detail["rating"] == 5
    assert sv_detail["notes"] == "Sunset terrace + backup generator included"

    s_alias = client.post(
        f"/shortlist/{sv_id}/edit",
        json={"notes": "Confirmed exclusive traiteur list"},
        headers={"X-CSRFToken": csrf},
    )
    assert s_alias.status_code == 200
    assert s_alias.get_json()["couple"]["savedVenueDetails"][0]["notes"] == "Confirmed exclusive traiteur list"

    # 2. Guest edit by ID fixes mistyped phone in place without creating a duplicate row
    client.post("/guests/add", json={"name": "Rami Haddad", "phone": "03 111 222", "status": "pending", "plus_ones": 1}, headers={"X-CSRFToken": csrf})
    g2_resp = client.post("/guests/add", json={"name": "Nadine Khoury", "phone": "70 333 444", "status": "attending", "plus_ones": 2}, headers={"X-CSRFToken": csrf})
    guests = g2_resp.get_json()["couple"]["guests"]
    assert len(guests) == 2
    rami = next(g for g in guests if g["name"] == "Rami Haddad")

    g_edit = client.post(
        f"/guests/{rami['id']}/edit",
        json={"name": "Rami & Maya Haddad", "phone": "03 555 666", "status": "attending", "plus_ones": 1, "dietary_notes": "Vegetarian"},
        headers={"X-CSRFToken": csrf},
    )
    assert g_edit.status_code == 200
    updated_guests = g_edit.get_json()["couple"]["guests"]
    assert len(updated_guests) == 2
    rami_after = next(g for g in updated_guests if g["id"] == rami["id"])
    assert rami_after["name"] == "Rami & Maya Haddad"
    assert rami_after["phone"] == "+9613555666"
    assert rami_after["diet"] == "Vegetarian"

    # Changing Rami's phone to Nadine's existing phone on the same wedding is rejected with 409
    clash_resp = client.post(
        f"/guests/{rami['id']}/edit",
        json={"name": "Rami & Maya Haddad", "phone": "70 333 444", "status": "attending"},
        headers={"X-CSRFToken": csrf},
    )
    assert clash_resp.status_code == 409

    # 3. Budget item edit updates title, category, USD amounts, and stage
    b_add = client.post(
        "/budget/add",
        json={"category": "Venue", "title": "Initial Hall Quote", "estimated": 9000, "actual": 3000, "currency": "USD", "stage": "Raaboun Paid"},
        headers={"X-CSRFToken": csrf},
    )
    b_id = b_add.get_json()["couple"]["budget"][-1]["id"]
    b_edit = client.post(
        f"/budget/{b_id}/edit",
        json={"category": "Traiteur / Catering", "title": "Final Seated Dinner", "estimated": 11500, "actual": 11200, "currency": "USD", "stage": "Settled"},
        headers={"X-CSRFToken": csrf},
    )
    assert b_edit.status_code == 200
    b_row = next(item for item in b_edit.get_json()["couple"]["budget"] if item["id"] == b_id)
    assert b_row["cat"] == "Traiteur / Catering"
    assert b_row["item"] == "Final Seated Dinner"
    assert b_row["est"] == 11500.0
    assert b_row["act"] == 11200.0
    assert b_row["stage"] == "Settled"


def test_per_wedding_guest_cap_blocks_new_rsvp_but_allows_preadded_guest(app_instance):
    app_instance.config["MAX_GUESTS_PER_WEDDING"] = 2
    couple_client = app_instance.test_client()
    csrf = _signup_and_get_csrf(couple_client, "capcouple@example.com")

    assert couple_client.post("/guests/add", json={"name": "Invited One", "phone": "03 100 001", "status": "pending"}, headers={"X-CSRFToken": csrf}).status_code == 200
    g2 = couple_client.post("/guests/add", json={"name": "Invited Two", "phone": "03 100 002", "status": "pending"}, headers={"X-CSRFToken": csrf})
    assert g2.status_code == 200
    token = g2.get_json()["couple"]["rsvpToken"]

    # Couple cannot add a 3rd distinct guest row once at cap
    assert couple_client.post("/guests/add", json={"name": "Overflow Three", "phone": "03 100 003", "status": "pending"}, headers={"X-CSRFToken": csrf}).status_code == 400

    # Public RSVP from an uninvited 3rd phone is blocked with 403
    guest_client = app_instance.test_client()
    rsvp_csrf = _extract_csrf(guest_client, f"/rsvp/{token}")
    blocked = guest_client.post(
        f"/rsvp/{token}",
        json={"name": "Uninvited Stranger", "phone": "03 100 003", "status": "attending", "plus_ones": 1},
        headers={"X-CSRFToken": rsvp_csrf, "Accept": "application/json"},
    )
    assert blocked.status_code == 403
    assert blocked.get_json()["guestCapReached"] is True

    # Pre-added household ("03 100 001") CAN still RSVP even when wedding is at capacity
    allowed = guest_client.post(
        f"/rsvp/{token}",
        json={"name": "Invited One", "phone": "03 100 001", "status": "attending", "plus_ones": 2, "dietary_notes": "Halal"},
        headers={"X-CSRFToken": rsvp_csrf, "Accept": "application/json"},
    )
    assert allowed.status_code == 200
    assert allowed.get_json()["ok"] is True


def test_global_ai_daily_limit_and_visible_privacy_notice(app_instance):
    # seed_database() seeds demo_user with chat_count_today=2 for today, so cap=4 allows 2 more prompts globally
    app_instance.config["GLOBAL_DAILY_AI_LIMIT"] = 4
    c1 = app_instance.test_client()
    c2 = app_instance.test_client()
    csrf1 = _signup_and_get_csrf(c1, "global_ai1@example.com")
    csrf2 = _signup_and_get_csrf(c2, "global_ai2@example.com")

    dash_html = c1.get("/dashboard").get_data(as_text=True)
    assert "Do not enter guest names or phone numbers" in dash_html
    assert 'id="shortlistEditDialog"' in dash_html
    assert 'id="guestEditDialog"' in dash_html
    assert 'id="budgetEditDialog"' in dash_html

    assert c1.post("/chat", json={"prompt": "How do Raaboun deposits work?"}, headers={"X-CSRFToken": csrf1}).status_code == 200
    assert c2.post("/chat", json={"prompt": "Should we pay in USD or LBP?"}, headers={"X-CSRFToken": csrf2}).status_code == 200

    # 3rd prompt across the app hits GLOBAL_DAILY_AI_LIMIT (429) even though c2 only used 1/15 personal prompts
    capped = c2.post("/chat", json={"prompt": "Write a WhatsApp RSVP note"}, headers={"X-CSRFToken": csrf2})
    assert capped.status_code == 429
    body = capped.get_json()
    assert body["quotaExceeded"] is True
    assert body["globalQuotaExceeded"] is True


def test_xss_escaping_and_semantic_html_landmarks(app_instance):
    client = app_instance.test_client()
    xss_couple = '</script><script>alert("xss-couple")</script>'
    csrf = _signup_and_get_csrf(client, "xss@example.com", couple=xss_couple)

    # Inject XSS payloads into shortlist notes, guest fields, and budget title
    sv_resp = client.post(
        "/shortlist/custom",
        json={"name": '<img src=x onerror=alert("v")>', "town": "Byblos", "notes": '</script><svg onload=alert("n")>'},
        headers={"X-CSRFToken": csrf},
    )
    assert sv_resp.status_code == 200
    token = sv_resp.get_json()["couple"]["rsvpToken"]

    assert client.post(
        "/guests/add",
        json={"name": '<b>Guest</b><script>alert("g")</script>', "phone": "03 777 888", "dietary_notes": '"><iframe src="javascript:alert(1)">'},
        headers={"X-CSRFToken": csrf},
    ).status_code == 200

    assert client.post(
        "/budget/add",
        json={"category": "Venue", "title": '</script><img src=x onerror=alert("b")>', "estimated": 1000, "actual": 500, "currency": "USD"},
        headers={"X-CSRFToken": csrf},
    ).status_code == 200

    for page in ("/dashboard", "/profile", "/map"):
        resp = client.get(page)
        assert resp.status_code == 200
        html = resp.get_data(as_text=True)
        # Verify HTML5 doctype, lang, single <main>, and CSP object-src 'none'
        assert html.lstrip().startswith("<!DOCTYPE html>")
        assert '<html lang="en">' in html
        assert len(re.findall(r"<main\b", html)) == 1
        assert "object-src 'none'" in resp.headers.get("Content-Security-Policy", "")
        # Verify | tojson and Jinja auto-escaping neutralize every breakout payload
        assert '<script>alert("xss-couple")</script>' not in html
        assert '<img src=x onerror=alert("v")>' not in html
        assert '<svg onload=alert("n")>' not in html
        assert '<iframe src="javascript:alert(1)">' not in html
        assert "\\u003c/script\\u003e" in html

    # Verify server-rendered rsvp.html escapes couple_names and submitted guest_name
    guest_client = app_instance.test_client()
    rsvp_get_html = guest_client.get(f"/rsvp/{token}").get_data(as_text=True)
    assert '<script>alert("xss-couple")</script>' not in rsvp_get_html
    assert "&lt;/script&gt;&lt;script&gt;alert(&#34;xss-couple&#34;)&lt;/script&gt;" in rsvp_get_html

    rsvp_csrf = _extract_csrf(guest_client, f"/rsvp/{token}")
    rsvp_post = guest_client.post(
        f"/rsvp/{token}",
        data={"csrf_token": rsvp_csrf, "name": "<script>alert(9)</script>", "phone": "70 888 999", "status": "attending", "plus_ones": "0"},
    )
    assert rsvp_post.status_code == 200
    rsvp_post_html = rsvp_post.get_data(as_text=True)
    assert "<script>alert(9)</script>" not in rsvp_post_html
    assert "&lt;script&gt;alert(9)&lt;/script&gt;" in rsvp_post_html


def test_server_rendered_color_scheme_prevents_fouc_across_pages(client):
    csrf = _extract_csrf(client, "/")
    # Default before toggling is "light dark"
    assert '<meta name="color-scheme" content="light dark">' in client.get("/").get_data(as_text=True)

    # Pinning "light" persists in Flask session and renders directly in <head> before CSS/JS
    pin_resp = client.post("/preferences/theme", json={"scheme": "light"}, headers={"X-CSRFToken": csrf})
    assert pin_resp.status_code == 200
    assert pin_resp.get_json()["colorScheme"] == "light"

    for path in ("/", "/map", "/venues", "/auth"):
        html = client.get(path).get_data(as_text=True)
        assert '<meta name="color-scheme" content="light">' in html

    # Preserved across login and logout
    new_csrf = _signup_and_get_csrf(client, "lightmode@example.com")
    assert '<meta name="color-scheme" content="light">' in client.get("/dashboard").get_data(as_text=True)
    out = client.post("/logout", json={"next": "/"}, headers={"X-CSRFToken": new_csrf})
    assert out.status_code == 200
    assert '<meta name="color-scheme" content="light">' in client.get("/").get_data(as_text=True)

    # Clearing preference restores "light dark"
    reset_csrf = _extract_csrf(client, "/")
    assert client.post("/preferences/theme", json={"scheme": ""}, headers={"X-CSRFToken": reset_csrf}).status_code == 200
    assert '<meta name="color-scheme" content="light dark">' in client.get("/").get_data(as_text=True)


def test_gemini_interactions_api_upgrade_and_deprecated_model_remap(client, monkeypatch):
    captured = {}

    class FakeResp:
        status_code = 200

        @staticmethod
        def json():
            return {
                "id": "inter_123",
                "status": "completed",
                "steps": [
                    {"type": "thought", "signature": "sig"},
                    {
                        "type": "model_output",
                        "content": [{"type": "text", "text": "Book your Byblos seaside estate 12 months ahead with a 30% Raaboun."}],
                    },
                ],
            }

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = json
        captured["timeout"] = timeout
        return FakeResp()

    monkeypatch.setenv("GEMINI_API_KEY", '"test-gemini-key"')
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setattr("gemini_client.requests.post", fake_post)

    csrf = _signup_and_get_csrf(client, "livegemini@example.com")
    resp = client.post("/chat", json={"prompt": "When should we book Byblos?"}, headers={"X-CSRFToken": csrf})
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["ok"] is True
    assert "AI assistant unavailable" not in body["reply"]
    assert "30% Raaboun" in body["reply"]
    assert captured["url"] == "https://generativelanguage.googleapis.com/v1beta/interactions"
    assert captured["headers"]["x-goog-api-key"] == "test-gemini-key"
    assert captured["json"]["model"] == "gemini-4-hydrogen"
    assert captured["json"]["store"] is False
    assert captured["json"]["generation_config"]["thinking_level"] == "minimal"
    assert "[Venues Map](/map)" in captured["json"]["system_instruction"]
    assert "Never output raw http/https URLs" in captured["json"]["system_instruction"]


def test_offline_concierge_uses_clickable_markdown_words_without_raw_urls(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    csrf = _signup_and_get_csrf(client, "clickablewords@example.com")

    for prompt_text, expected_link in (
        ("Tell me about Byblos venues", "[/map?venue="),
        ("Recommend a wedding photographer", "[Vendor Messages](/dashboard?tab=messages)"),
        ("Write a WhatsApp RSVP message", "[Guest RSVP Page](/rsvp/"),
        ("Give me general planning ideas", "[Venues Map](/map)"),
    ):
        resp = client.post("/chat", json={"prompt": prompt_text}, headers={"X-CSRFToken": csrf})
        assert resp.status_code == 200
        reply = resp.get_json()["reply"]
        assert "http://" not in reply and "https://" not in reply
        if expected_link.startswith("[/"):
            assert "](/map?venue=" in reply
        else:
            assert expected_link in reply


def test_first_time_google_oauth_redirects_to_onboarding_without_fake_defaults(app_instance, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-google-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-google-client-secret")

    class FakeGoogleClient:
        @staticmethod
        def authorize_access_token():
            return {
                "userinfo": {
                    "sub": "google-sub-999",
                    "email": "newgoogleuser@example.com",
                    "email_verified": True,
                    "name": "gin446",
                }
            }

    monkeypatch.setattr("helpers.oauth.google", FakeGoogleClient, raising=False)
    c = app_instance.test_client()

    # 1. Brand-new Google user lands on /onboarding (NOT /dashboard with hardcoded Byblos / 2027-08-28 / 35000)
    cb = c.get("/auth/google/callback")
    assert cb.status_code == 302
    assert "/onboarding" in cb.headers["Location"]

    with app_instance.app_context():
        u = User.query.filter_by(email="newgoogleuser@example.com").first()
        assert u is not None
        assert u.wedding.wedding_date == "TBD"
        assert u.wedding.city == "All of Lebanon"
        assert float(u.wedding.budget_total_usd) == 0.0
        rsvp_tok = u.wedding.rsvp_token

    rsvp_tbd_html = app_instance.test_client().get(f"/rsvp/{rsvp_tok}").get_data(as_text=True)
    assert "All of Lebanon, Lebanon" not in rsvp_tbd_html
    assert "Region: <strong>All of Lebanon</strong>" in rsvp_tbd_html

    # 2. User completes /onboarding -> POST /wedding/update saves real choices
    onboard_resp = c.get("/onboarding")
    assert onboard_resp.status_code == 200
    csrf = _extract_csrf(c, "/onboarding")
    upd = c.post(
        "/wedding/update",
        json={
            "couple_names": "Tatiana & Rami",
            "wedding_date": "2027-09-18",
            "city": "Batroun",
            "budget_total": 45000,
            "currency": "USD",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert upd.status_code == 200
    couple = upd.get_json()["couple"]
    assert couple["couple"] == "Tatiana & Rami"
    assert couple["date"] == "2027-09-18"
    assert couple["city"] == "Batroun"
    assert couple["budgetUsd"] == 45000.0

    # 3. Returning Google sign-in skips /onboarding and goes directly to /dashboard
    c2 = app_instance.test_client()
    cb_returning = c2.get("/auth/google/callback")
    assert cb_returning.status_code == 302
    assert cb_returning.headers["Location"].endswith("/dashboard")


# ---------- 5. Static AGENTS.md HTML / CSS / JS Compliance ----------

def test_static_agents_md_frontend_compliance():
    html_files = sorted(glob.glob(os.path.join(REPO_DIR, "templates", "**", "*.html"), recursive=True))
    assert len(html_files) >= 8

    for path in html_files:
        name = os.path.basename(path)
        txt = open(path, encoding="utf-8").read()
        assert not re.search(r"<style\b", txt, re.I), f"<style> block found in {name}"
        assert not re.search(r'\bstyle="', txt, re.I), f"Inline style='' found in {name}"
        assert not re.search(r"<script(?![^>]*\bsrc=)(?![^>]*application/json)", txt, re.I), f"Inline JS <script> found in {name}"
        assert not re.search(r"\bon(?:click|submit|change|input|keydown|keyup|focus|blur)=", txt, re.I), f"Inline on*= event handler found in {name}"
        assert "| safe" not in txt and "|safe" not in txt, f"Unsafe | safe filter found in {name}"
        for tag in re.findall(r"<script\b[^>]*\bsrc=[^>]*>", txt, re.I):
            assert "defer" in tag.lower(), f"External script missing defer in {name}: {tag}"
        for btn in re.findall(r"<button\b[^>]*>", txt, re.I):
            assert "type=" in btn.lower(), f"<button> missing explicit type in {name}: {btn}"
        for opt in re.findall(r"<option\b[^>]*>(.*?)</option>", txt, re.I | re.S):
            assert "<" not in opt, f"Nested HTML tag inside <option> violates W3C content model in {name}: {opt}"
        for tbl in re.findall(r"<table\b.*?</table>", txt, re.I | re.S):
            assert "<caption" in tbl.lower(), f"<table> missing semantic <caption> in {name}"

    js_files = [
        os.path.join(REPO_DIR, "static", "utils.js"),
        *sorted(glob.glob(os.path.join(REPO_DIR, "static", "js", "*.js"))),
    ]
    for path in js_files:
        name = os.path.basename(path)
        txt = open(path, encoding="utf-8").read()
        assert not re.search(r"\bvar\s+", txt), f"Disallowed 'var' declaration in {name}"
        assert not re.search(r"\.innerHTML\b", txt), f"Disallowed .innerHTML usage in {name}"
        assert not re.search(r"\.on(?:click|submit|change|error|input|keydown)\s*=", txt), f"Disallowed .on* assignment in {name}"

    theme_css = open(os.path.join(REPO_DIR, "static", "css", "theme.css"), encoding="utf-8").read()
    assert "prefers-color-scheme: dark" in theme_css
    assert "prefers-reduced-motion: reduce" in theme_css
    assert "a:link" in theme_css and "a:visited" in theme_css and "a:hover" in theme_css and "a:active" in theme_css


def test_all_local_raster_images_use_webp_and_db_migrates_legacy_paths(app_instance, client):
    static_dir = os.path.join(REPO_DIR, "static")
    legacy_rasters = [
        os.path.relpath(p, static_dir)
        for p in glob.glob(os.path.join(static_dir, "**", "*.*"), recursive=True)
        if p.lower().endswith((".jpg", ".jpeg", ".png"))
    ]
    assert legacy_rasters == [], f"Unconverted JPEG/PNG raster assets found in static/: {legacy_rasters}"

    webp_assets = glob.glob(os.path.join(static_dir, "**", "*.webp"), recursive=True)
    assert len(webp_assets) >= 12

    home_html = client.get("/").get_data(as_text=True)
    assert 'href="/static/img/favicon.svg"' in home_html
    assert 'href="/static/lebanese_venue.webp"' in home_html
    assert 'fetchpriority="high"' in home_html

    with app_instance.app_context():
        v1 = VenueCatalog.query.filter_by(code="v1").first()
        assert v1 is not None and v1.sketch_path.endswith(".webp")
        # Simulate an older PostgreSQL row holding a .jpg path and verify serializer + startup migration
        v1.sketch_path = "/static/assets/hero_lebanese_estate.jpg"
        db.session.commit()

    map_html = client.get("/map").get_data(as_text=True)
    assert "/static/assets/hero_lebanese_estate.webp" in map_html
    assert "/static/assets/hero_lebanese_estate.jpg" not in map_html

    with app_instance.app_context():
        seed_database()
        v1_reseeded = VenueCatalog.query.filter_by(code="v1").first()
        # the startup migration now moves Château Rweiss onto its own photo
        assert v1_reseeded.sketch_path == "/static/assets/venues/chateau-rweiss.webp"


def test_site_wide_ai_concierge_and_tamper_resistant_guest_quota(app_instance):
    app_instance.config["GUEST_DAILY_AI_LIMIT"] = 2
    guest1 = app_instance.test_client()

    # Floating Ask AI button renders across public discovery pages, but stays off /auth
    for pub_path in ("/", "/map", "/venues", "/services"):
        html = guest1.get(pub_path).get_data(as_text=True)
        assert 'id="aiFab"' in html
        assert 'id="aiDrawer"' in html
        assert "Guest Quota: 0/2 prompts today" in html
    assert 'id="aiFab"' not in guest1.get("/auth").get_data(as_text=True)

    csrf1 = _extract_csrf(guest1, "/")
    r1 = guest1.post("/chat", json={"prompt": "How do Raaboun deposits work?"}, headers={"X-CSRFToken": csrf1})
    assert r1.status_code == 200
    b1 = r1.get_json()
    assert b1["ok"] is True
    assert b1["isGuest"] is True
    assert b1["chatCountToday"] == 1
    assert b1["dailyAiLimit"] == 2

    # Clearing cookies (fresh browser session from same IP) CANNOT reset the guest quota
    guest2_fresh_cookies = app_instance.test_client()
    assert "Guest Quota: 1/2 prompts today" in guest2_fresh_cookies.get("/").get_data(as_text=True)
    csrf2 = _extract_csrf(guest2_fresh_cookies, "/")
    r2 = guest2_fresh_cookies.post("/chat", json={"prompt": "Recommend Byblos venues"}, headers={"X-CSRFToken": csrf2})
    assert r2.status_code == 200
    assert r2.get_json()["chatCountToday"] == 2

    # 3rd guest prompt hits 429 and invites visitor to sign in / create an account via clickable words
    r3 = guest2_fresh_cookies.post("/chat", json={"prompt": "USD vs LBP?"}, headers={"X-CSRFToken": csrf2})
    assert r3.status_code == 429
    b3 = r3.get_json()
    assert b3["quotaExceeded"] is True
    assert b3["isGuest"] is True
    assert "[Create an Account](/auth?mode=register)" in b3["error"]

    # Raw IP address is never stored in GuestAiUsage (HMAC-SHA256 digests only)
    with app_instance.app_context():
        rows = GuestAiUsage.query.all()
        assert len(rows) >= 2
        for row in rows:
            assert "127.0.0.1" not in row.visitor_key
            assert row.visitor_key.startswith(("ip:", "sess:"))

    # Signing up upgrades the visitor to the 15/day couple quota and renders AI on /dashboard + /profile
    couple_csrf = _signup_and_get_csrf(guest2_fresh_cookies, "upgradedguest@example.com")
    assert 'id="aiFab"' in guest2_fresh_cookies.get("/dashboard").get_data(as_text=True)
    assert 'id="aiFab"' in guest2_fresh_cookies.get("/profile").get_data(as_text=True)
    rc = guest2_fresh_cookies.post("/chat", json={"prompt": "USD vs LBP?"}, headers={"X-CSRFToken": couple_csrf})
    assert rc.status_code == 200
    bc = rc.get_json()
    assert bc["isGuest"] is False
    assert bc["dailyAiLimit"] == 15
    assert bc["chatCountToday"] == 1


def test_multi_layer_escaping_and_bundle_hygiene(client, monkeypatch):
    from app import database_uri
    from helpers import _safe_internal_next
    from validators import clean_text

    # 0. External Render PostgreSQL URI enforces sslmode=require; missing DATABASE_URL raises (no app.db fallback)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@dpg-demo.oregon-postgres.render.com/dbname")
    assert database_uri() == "postgresql+psycopg2://u:p@dpg-demo.oregon-postgres.render.com/dbname?sslmode=require"
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(RuntimeError):
        database_uri()

    # 1. Control-character stripping & open-redirect CRLF/null-byte defense
    assert clean_text("  Maya\x00 & \x07Rami\x1f\x7f  ", 60) == "Maya & Rami"
    assert _safe_internal_next("/dashboard?tab=budget") == "/dashboard?tab=budget"
    for bad_next in ("//evil.example", "https://evil.example", "/\\evil", "/dashboard\r\nX:1", "/dashboard\x00"):
        assert _safe_internal_next(bad_next) == "/dashboard"

    # 2. SQL ILIKE wildcard escaping (% and _ must not act as wildcards)
    wildcard_json = client.get("/venues?q=%25_%25", headers={"Accept": "application/json"}).get_json()
    assert wildcard_json["ok"] is True
    assert wildcard_json["filteredVenues"] == []
    assert wildcard_json["filteredProviders"] == []

    # 3. HTML <script type="application/json"> |tojson escaping + AI Markdown metacharacter escaping
    monkeypatch.setenv("GEMINI_API_KEY", "")
    csrf = _signup_and_get_csrf(client, "escapingcheck@example.com")
    upd = client.post(
        "/wedding/update",
        json={
            "couple_names": "</script>[Phish](https://evil.example) *bold*",
            "wedding_date": "2027-09-18",
            "city": "Byblos",
            "budget_total": 30000,
            "currency": "USD",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert upd.status_code == 200

    dash_resp = client.get("/dashboard")
    assert dash_resp.headers.get("Permissions-Policy") == "camera=(), geolocation=(), microphone=()"
    dash_html = dash_resp.get_data(as_text=True)
    assert "</script>[Phish]" not in dash_html
    assert "\\u003c/script\\u003e" in dash_html or "&lt;/script&gt;" in dash_html

    chat_resp = client.post(
        "/chat",
        json={"prompt": "Write a WhatsApp RSVP message"},
        headers={"X-CSRFToken": csrf},
    )
    assert chat_resp.status_code == 200
    reply = chat_resp.get_json()["reply"]
    assert "[Phish](https://evil.example)" not in reply
    assert "<script>" not in reply and "</script>" not in reply

    # 4. Removed legacy render-blocking CSS/JS files, @import rules, and invalid Geoapify v2 categories
    import api_client

    for cat_str in api_client.VENUE_CATEGORY_MAP.values():
        assert "leisure.beach_resort" not in cat_str
    assert "beach.beach_resort" in api_client.VENUE_CATEGORY_MAP["hotels"]
    assert "beach.beach_resort" in api_client.VENUE_CATEGORY_MAP["all"]
    assert not os.path.exists(os.path.join(REPO_DIR, "static", "style.css"))
    assert not os.path.exists(os.path.join(REPO_DIR, "static", "js", "home.js"))
    for css_path in glob.glob(os.path.join(REPO_DIR, "static", "**", "*.css"), recursive=True):
        css_txt = open(css_path, encoding="utf-8").read()
        assert "@import" not in css_txt, f"Render-blocking @import found in {css_path}"



def test_map_online_pins_use_openstreetmap_hotels_only(client, monkeypatch):
    """The map's "Found online" pins come from OpenStreetMap hotels; streets named "Hôtel ..." are skipped."""
    fake_rows = [
        {"place_id": 1, "name": "Ahiram Hotel", "type": "hotel", "lat": "34.12", "lon": "35.64", "display_name": "Ahiram Hotel, Byblos"},
        {"place_id": 2, "name": "Rue Hôtel Dieu", "type": "tertiary", "lat": "33.88", "lon": "35.51", "display_name": "Rue Hôtel Dieu, Beirut"},
    ]
    monkeypatch.setattr("api_client._osm_query_rows", lambda *_a, **_kw: fake_rows)

    def no_geoapify(*_a, **_kw):
        raise AssertionError("source=osm must not call Geoapify places")

    monkeypatch.setattr("api_client.search_places_lebanon", no_geoapify)
    data = client.get("/api/geoapify/places?city=Byblos&source=osm").get_json()
    assert data["ok"] is True
    assert data["provider"] == "OpenStreetMap Live API"
    assert [p["name"] for p in data["places"]] == ["Ahiram Hotel"]
