# Responsible AI & Explainability Log — 3a2belkon (GIN446, USEK)

Maintained in accordance with **GIN446 — Web Programming** Responsible AI & Explainability guidelines (Weeks 1, 8, 11, and Week 15 Oral Defense).

## 1. Summary of AI Tools Used

| Tool | Scope / Purpose | Team Verification & Ownership |
| :--- | :--- | :--- |
| **Antigravity (Google DeepMind) & Claude** | Assisted with modularizing Flask Blueprints, auditing OWASP Top 10:2025 & W3C HTML5/CSS/JS course rules (`AGENTS.md`), refactoring inline DOM templates to safe `createElement`/`textContent` builders, and scaffolding `pytest` regression tests. | Every route, SQLAlchemy model, validator, CSS rule, and DOM helper was reviewed line by line, tested locally via `pytest` and live browser sessions, and organized into separate Git commits so each team member can explain all logic during the Week 15 oral defense. |

## 2. Accepted Contributions & How We Verified Them

1. **Modular Flask Blueprints & SQLAlchemy Schema (`app.py`, `models.py`, `blueprints/*`):**
   - Separated routes into 5 focused Blueprints (`public`, `auth`, `planning`, `bookings`, `chat`) with explicit foreign keys, `Numeric(12, 2)` USD currency storage, and `UniqueConstraint` double-booking locks on `venue_booked_dates`.
   - **Verification:** Tested `python reset_db.py` idempotency, SQLite/PostgreSQL schema creation, and `409 Conflict` double-booking prevention in `tests/test_app.py`.
2. **OWASP Top 10:2025 Hardening (`helpers.py`, `app.py`, `blueprints/auth.py`):**
   - Added `session.clear()` prior to setting `session["user_id"]` (session fixation defense), generic `"Email or password is incorrect."` responses (enumeration defense), `User.is_active` checks in `@app.before_request`, `403` row-ownership IDOR guards (`require_wedding_ownership`), `Flask-Limiter` rate limits, and `Content-Security-Policy` (`script-src 'self'`).
   - **Verification:** Automated `pytest` tests verify `400` on missing CSRF, `401` on generic failed login, `403` on cross-couple IDOR and deactivated users, `429` on rate-limit bursts, and `CSP` header presence.
3. **Strict HTML5, CSS & Safe DOM Refactor (`templates/*`, `static/css/*`, `static/js/*`):**
   - Removed all inline `<style>`, `style="..."`, inline `<script>`, `on*=` event attributes, `var` declarations, and `.innerHTML` calls in favor of external `defer` scripts, `addEventListener`, and `domEl()`/`svgEl()` safe DOM builders.
   - **Verification:** Static compliance tests in `tests/test_app.py` scan every `.html` and `.js` file to enforce zero regressions, alongside live browser verification in light and dark color schemes.
4. **Bundle Optimization & Multi-Layer Escaping Audit (`validators.py`, `domain_search.py`, `gemini_client.py`, `static/*`):**
   - Removed unused legacy `static/style.css` (and its render-blocking Google Fonts `@import`) and `static/js/home.js`, added SQLAlchemy `selectinload`/`joinedload` eager loading, re-optimized WebP assets, escaped SQL `ILIKE` `%`/`_` wildcards, stripped ASCII control characters on server inputs and redirects, escaped Markdown metacharacters in AI context strings, and restricted AI chat clickable links to verified internal paths.
   - **Verification:** Verified via `test_multi_layer_escaping_and_bundle_hygiene` in `tests/test_app.py` and live browser checks across desktop and `390×844` mobile viewports.

## 3. Rejected / Corrected AI Outputs

1. **Rejected In-Page Developer OAuth Setup Form on `/auth`:**
   - An early AI iteration rendered a developer-facing "Connect Google OAuth 2.0 Credentials" form (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` inputs) on `/auth` and stored OAuth secrets in the `app_settings` database table.
   - **Why Rejected:** Real production websites never expose developer credential forms to end users, and OWASP A02/A04 requires keeping OAuth secrets strictly in `.env` / environment variables—never in database tables. We deleted the UI card and `/auth/google/configure` endpoint completely.
2. **Rejected Quick Demo Login & Pre-Filled Credentials:**
   - Early scaffolding included a one-click `/login/demo` bypass and pre-filled email/password fields.
   - **Why Rejected:** Violates production authentication design (OWASP A06/A07). Removed completely in favor of standard email/password and Google OAuth 2.0 sign-in.
3. **Rejected Duplicate `/chat` Stub & Nested `<main>` Landmarks After Branch Merge:**
   - Merging feature branches left an unconnected placeholder `/chat` route in `planning.py`, starter `/favorites` routes without CSRF protection in `app.py`, and nested `<main id="mainContent">` tags across child templates.
   - **Why Rejected:** Caused the AI concierge to return stub text instead of calling `gemini_client.py` and broke W3C HTML5 landmark validity. Fixed by registering `chat_bp`, cleaning `app.py`, and standardizing a single `<main id="mainContent">` in `base.html`.
