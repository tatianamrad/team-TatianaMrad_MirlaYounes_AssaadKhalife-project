# 3a2belkon (عقبالكن) — Lebanese Wedding Discovery & Planning Atelier

Full-stack web application built for **GIN446 — Web Programming** (School of Engineering, USEK).

**3a2belkon** helps Lebanese couples discover wedding estates across Lebanon on an interactive map, filter venues by their approved contracted vendor list (*Liste Agréée*: Traiteurs, Photographers, Zaffe & Dabke troupes), check open Saturday dates, message venues and providers inside 3a2belkon, manage private guest RSVPs (`/rsvp/<token>`), track USD (`$`) and LBP (`ل.ل.`) *Raaboun* deposits, and consult a privacy-guarded Gemini AI Wedding Concierge.

## Architecture & Tech Stack

- **Backend:** Python 3, Flask 3 (`create_app()` + 5 modular Blueprints: `public`, `auth`, `planning`, `bookings`, `chat`), Gunicorn (`gunicorn app:app` on Render).
- **Database:** SQLAlchemy ORM — PostgreSQL on Render (`DATABASE_URL`) with automatic local SQLite fallback (`app.db`).
- **Authentication & Security (OWASP Top 10:2025):**
  - Salted password hashing (`werkzeug.security`) + Google OAuth 2.0 / OpenID Connect (`Authlib`).
  - Session fixation prevention (`session.clear()` on login), `HttpOnly` / `SameSite=Lax` / `Secure` cookies, bounded `PERMANENT_SESSION_LIFETIME`, per-request `user.is_active` enforcement, CSRF tokens on all state-changing forms & `fetch()` requests, `Flask-Limiter` rate limiting, `403` row-ownership (IDOR) & admin checks, and `Content-Security-Policy` (`script-src 'self'`) + `HSTS` headers.
- **Frontend:** Semantic HTML5, external CSS (`static/css/` with CSS custom properties, LVHA cascade, reduced-motion, and `prefers-color-scheme: dark`), and deferred vanilla ES6 JavaScript (`static/js/` using `addEventListener` and safe `createElement`/`textContent` DOM builders with zero `innerHTML`).
- **External APIs:** Geoapify Geocoding & Places API (with keyless live OpenStreetMap Nominatim fallback) and Google Gemini API (`gemini_client.py` with server-side Lebanese phone PII guard).

## Local Setup

1. Create and activate a virtual environment inside `git/`:
   ```powershell
   python -m venv venv
   .\venv\Scripts\activate
   ```
2. Install pinned dependencies:
   ```powershell
   pip install -r requirements.txt
   ```
3. Copy `.env.example` to `.env` and fill in `SECRET_KEY` (and optional `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GEOAPIFY_KEY`, `GEMINI_API_KEY`).
4. Initialize and seed the local SQLite database:
   ```powershell
   python reset_db.py
   ```
5. Start the development server:
   ```powershell
   flask run
   ```
   Open `http://127.0.0.1:5000`.

## Running Automated Tests & Dependency Audit

```powershell
pytest tests -v
pip-audit -r requirements.txt
```

## Responsible AI Documentation

See [docs/AI_USAGE.md](docs/AI_USAGE.md) for the team's AI assistance log (tools, contributions, verification steps, and rejected outputs).
