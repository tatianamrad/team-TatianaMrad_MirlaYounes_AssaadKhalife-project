"""blueprints/public.py -- Home, venue map/list and vendor directory (no login needed)."""
from flask import Blueprint, render_template

from helpers import (
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    parse_service_filters_from_url,
    parse_venue_filters_from_url,
    query_filtered_providers_sql,
    query_filtered_venues_sql,
    serialize_couple_workspace,
    serialize_public_catalog,
)

public_bp = Blueprint("public", __name__)


def _bootstrap(**extra):
    """Data that static/utils.js turns into the global `app` object."""
    curr, rate = get_currency_prefs()
    providers, venues = serialize_public_catalog()
    user = get_current_user()
    couple = serialize_couple_workspace(user) if user else None
    return {
        "signedIn": bool(couple),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "providers": providers,
        "venues": venues,
        "couple": couple,
        **extra,
    }


@public_bp.route("/")
def home():
    return render_template("index.html", page_bootstrap=_bootstrap())


@public_bp.route("/map")
def venues_map():
    return render_template("map.html", page_bootstrap=_bootstrap(filters=parse_venue_filters_from_url()))


@public_bp.route("/venues")
def venues_directory():
    filters = parse_venue_filters_from_url()
    return render_template(
        "venues.html",
        page_bootstrap=_bootstrap(filters=filters, filteredVenues=query_filtered_venues_sql(filters)),
    )


@public_bp.route("/services")
def services_directory():
    sfilters = parse_service_filters_from_url()
    return render_template(
        "services.html",
        page_bootstrap=_bootstrap(filters=sfilters, filteredProviders=query_filtered_providers_sql(sfilters)),
    )
