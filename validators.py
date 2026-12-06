"""Server-side validation, control-character sanitization, and input normalization for 3a2belkon."""
import re

EMAIL_RE = re.compile(r"^[\w.+-]+@[\w-]+\.[\w.-]+$")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

VALID_REGIONS = {"Keserwan", "Byblos", "Batroun", "Beirut", "Mount Lebanon"}
VALID_WEDDING_REGIONS = VALID_REGIONS | {"All of Lebanon"}
VALID_RSVP_STATUSES = {"pending", "attending", "declined"}
VALID_BUDGET_STAGES = {"Raaboun Paid", "Settled", "Planned"}
VALID_BOOKING_STATUSES = {"requested", "contacted", "confirmed", "cancelled"}
VALID_SHORTLIST_STATUSES = {"shortlisted", "visited", "top_choice", "ruled_out"}


def clean_text(value, max_len=255, default=""):
    """Strip ASCII control characters and surrounding whitespace, bounded to max_len."""
    cleaned = CONTROL_CHARS_RE.sub("", str(value if value is not None else "")).strip()[:max_len]
    return cleaned if cleaned else default


def normalize_lebanese_phone(raw):
    """Normalize Lebanese mobile/landline input ('03 712 490' / '+961 70 222 333') to '+961...' or None."""
    digits = re.sub(r"\D", "", str(raw or ""))
    if digits.startswith("00961"):
        digits = digits[5:]
    elif digits.startswith("961"):
        digits = digits[3:]
    digits = digits.lstrip("0")
    return f"+961{digits}" if len(digits) in (7, 8) else None


def validate_signup(form):
    errors = {}
    email = clean_text(form.get("email"), 260).lower()
    raw_couple = CONTROL_CHARS_RE.sub("", str(form.get("couple_names", ""))).strip()
    password = str(form.get("password", ""))
    confirm = str(form.get("confirm", ""))

    if not email:
        errors["email"] = "Email is required."
    elif len(email) > 255 or not EMAIL_RE.match(email):
        errors["email"] = "Enter a valid email address."

    if not raw_couple:
        couple_names = "New Couple"
    elif len(raw_couple) > 180:
        couple_names = raw_couple[:180]
        errors["couple_names"] = "Couple names must be under 180 characters."
    else:
        couple_names = raw_couple

    if not password:
        errors["password"] = "Password is required."
    elif len(password) < 8 or len(password) > 128:
        errors["password"] = "Password must be between 8 and 128 characters."

    if confirm and confirm != password:
        errors["confirm"] = "Passwords do not match."

    return errors, email, couple_names


def validate_login(form):
    errors = {}
    email = clean_text(form.get("email"), 255).lower()
    password = str(form.get("password", ""))
    if not email:
        errors["email"] = "Email is required."
    if not password:
        errors["password"] = "Password is required."
    return errors, email


def clean_iso_date(value, fallback="TBD"):
    val = clean_text(value, 20)
    if val.upper() == "TBD":
        return "TBD"
    return val if ISO_DATE_RE.match(val) else fallback


def clean_shortlist_rating(value):
    if value is None or str(value).strip() == "":
        return None
    try:
        r = int(value)
    except (TypeError, ValueError):
        return None
    return r if 1 <= r <= 5 else None
