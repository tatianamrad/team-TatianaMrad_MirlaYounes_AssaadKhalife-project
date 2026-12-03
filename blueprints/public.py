"""
blueprints/public.py -- Public Venue Discovery, Slippy Map, Chained Domain Search & Geoapify APIs.
"""
import os
import time

from flask import Blueprint, current_app, jsonify, redirect, render_template, request, url_for

import api_client
import domain_search
from helpers import (
    commit_or_rollback,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    get_stored_geoapify_key,
    login_required,
    parse_service_filters_from_url,
    parse_venue_filters_from_url,
    serialize_couple_workspace,
    serialize_provider_row,
    serialize_public_catalog,
    serialize_venue_row,
    verify_csrf,
    wants_json,
)
from models import AppSetting, VenueCatalog, db
from seed_data import hydrate_missing_coordinates_via_geoapify

public_bp = Blueprint("public", __name__)

_HYDRATE_INTERVAL_SECONDS = 600
_last_hydrate_at = 0.0


def _hydrate_coords_throttled(stored_key, force=False):
    global _last_hydrate_at
    now = time.time()
    if not force and now - _last_hydrate_at < _HYDRATE_INTERVAL_SECONDS:
        return 0
    _last_hydrate_at = now
    return hydrate_missing_coordinates_via_geoapify(custom_api_key=stored_key)


def _is_site_admin(user):
    """Allow users flagged user.is_admin or listed in ADMIN_EMAILS env var."""
    if not user or not user.is_active:
        return False
    if bool(user.is_admin):
        return True
    allowed = {
        e.strip().lower()
        for e in os.environ.get("ADMIN_EMAILS", "").split(",")
        if e.strip()
    }
    return bool(user.email and user.email.strip().lower() in allowed)


def _admin_only_response():
    user = get_current_user()
    current_app.logger.warning(
        "SECURITY 403 admin_only endpoint denied user_id=%s path=%s",
        user.id if user else None,
        request.path,
    )
    return jsonify({"ok": False, "error": "Only a site admin can perform this action."}), 403


@public_bp.route("/")
def home():
    """Page 0: About What We Do & Features Landing Page."""
    stored_key = get_stored_geoapify_key()
    _hydrate_coords_throttled(stored_key)
    user = get_current_user()
    curr, rate = get_currency_prefs()
    providers_data, venues_data = serialize_public_catalog()
    couple_data = serialize_couple_workspace(user)

    bootstrap = {
        "signedIn": bool(couple_data),
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "providers": providers_data,
        "venueCount": len(venues_data),
        "providerCount": len(providers_data),
        "couple": (
            {
                "couple": couple_data["couple"],
                "email": couple_data["email"],
                "date": couple_data["date"],
                "city": couple_data["city"],
                "budgetUsd": couple_data["budgetUsd"],
                "rsvpToken": couple_data["rsvpToken"],
            }
            if couple_data
            else None
        ),
    }
    return render_template("index.html", page_bootstrap=bootstrap)


def _render_map_or_list_page(default_view="map", default_dir_mode="venues", path_domain_q=""):
    """Page 1: Full-View Venues Map + Right Click-Tab + Top Domain Search + Pull-Up List."""
    stored_key = get_stored_geoapify_key()
    _hydrate_coords_throttled(stored_key)
    user = get_current_user()
    curr, rate = get_currency_prefs()

    raw_q = request.args.get("q", "").strip() or str(path_domain_q or "").strip()
    legacy_v = parse_venue_filters_from_url()
    legacy_s = parse_service_filters_from_url()

    providers_data, venues_data = serialize_public_catalog()
    filtered_venues, venue_tokens, norm_venue_q = domain_search.execute_venue_domain_search(
        raw_q=raw_q,
        legacy_args=legacy_v,
        lbp_rate=rate,
        serialize_fn=serialize_venue_row,
    )
    filtered_providers, provider_tokens, norm_prov_q = domain_search.execute_provider_domain_search(
        raw_q=raw_q,
        legacy_args=legacy_s,
        lbp_rate=rate,
        serialize_fn=serialize_provider_row,
    )
    couple_data = serialize_couple_workspace(user)

    geo_configured = api_client.has_geoapify_key(stored_key)
    geocoding_provider = "Geoapify API v1" if geo_configured else "OpenStreetMap Live API"

    req_view = request.args.get("view", "").strip().lower()
    initial_view = "list" if req_view in ("list", "venues", "vendors") else default_view
    dir_mode = "vendors" if req_view == "vendors" else default_dir_mode
    active_q = norm_prov_q if dir_mode == "vendors" else norm_venue_q
    active_tokens = provider_tokens if dir_mode == "vendors" else venue_tokens

    bootstrap = {
        "signedIn": bool(couple_data),
        "initialView": initial_view,
        "dirMode": dir_mode,
        "domainQuery": active_q,
        "parsedDomainTokens": active_tokens,
        "geoapifyConfigured": geo_configured,
        "dbGeoKeySaved": bool(stored_key),
        "geocodingProvider": geocoding_provider,
        "currency": curr,
        "lbpRate": rate,
        "csrfToken": get_csrf_token(),
        "venueFilters": legacy_v,
        "serviceFilters": legacy_s,
        "filteredVenues": filtered_venues,
        "filteredProviders": filtered_providers,
        "providers": providers_data,
        "venues": venues_data,
        "couple": (
            {
                "couple": couple_data["couple"],
                "email": couple_data["email"],
                "date": couple_data["date"],
                "city": couple_data["city"],
                "budgetUsd": couple_data["budgetUsd"],
                "savedVenues": couple_data["savedVenues"],
                "savedVenueDetails": couple_data["savedVenueDetails"],
                "customVenues": couple_data["customVenues"],
                "providerMessages": couple_data["providerMessages"],
            }
            if couple_data
            else None
        ),
    }
    if wants_json():
        return jsonify({
            "ok": True,
            "initialView": initial_view,
            "dirMode": dir_mode,
            "domainQuery": active_q,
            "parsedDomainTokens": active_tokens,
            "filteredVenues": filtered_venues,
            "filteredProviders": filtered_providers,
            "geocodingProvider": geocoding_provider,
        })
    return render_template("map.html", page_bootstrap=bootstrap)


@public_bp.route("/map")
def venues_map():
    return _render_map_or_list_page(default_view="map", default_dir_mode="venues")


@public_bp.route("/map/<path:domain_slug>")
def venues_map_domain_path(domain_slug):
    cleaned = str(domain_slug or "").replace("/", " ").replace("-", " ")
    return _render_map_or_list_page(default_view="map", default_dir_mode="venues", path_domain_q=cleaned)


@public_bp.route("/venues")
def venues_directory():
    looking_for = request.args.get("looking_for", "").strip().lower()
    if looking_for in ("traiteur", "photographer", "zaffe"):
        region = request.args.get("region", "").strip()
        return redirect(url_for("public.services_directory", category=looking_for, city=region or None))
    return _render_map_or_list_page(default_view="list", default_dir_mode="venues")


@public_bp.route("/venues/<path:domain_slug>")
def venues_directory_domain_path(domain_slug):
    cleaned = str(domain_slug or "").replace("/", " ").replace("-", " ")
    return _render_map_or_list_page(default_view="list", default_dir_mode="venues", path_domain_q=cleaned)


@public_bp.route("/services")
def services_directory():
    return _render_map_or_list_page(default_view="list", default_dir_mode="vendors")


@public_bp.route("/api/venues/gather-coords", methods=["POST"])
def api_gather_coords():
    """Server-side geocoding endpoint (GEOAPIFY_KEY never exposed to client)."""
    verify_csrf()
    data = request.get_json(silent=True) or {}
    stored_key = get_stored_geoapify_key()
    if data.get("force"):
        if not _is_site_admin(get_current_user()):
            return _admin_only_response()
        for v in VenueCatalog.query.all():
            v.lat = None
            v.lon = None
        if not commit_or_rollback():
            return jsonify({"ok": False, "error": "Could not reset coordinates."}), 500

    updated_count = _hydrate_coords_throttled(stored_key, force=bool(data.get("force")))
    live_key_configured = api_client.has_geoapify_key(stored_key)
    geocoding_provider = "Geoapify API v1" if live_key_configured else "OpenStreetMap Live API"

    _, venues_data = serialize_public_catalog()
    user = get_current_user()
    couple_data = serialize_couple_workspace(user)
    return jsonify({
        "ok": True,
        "liveKeyConfigured": live_key_configured,
        "dbGeoKeySaved": bool(stored_key),
        "geocodingProvider": geocoding_provider,
        "updatedCount": updated_count,
        "venues": venues_data,
        "customVenues": couple_data["customVenues"] if couple_data else [],
    })


@public_bp.route("/api/config/geoapify", methods=["POST"])
@login_required
def api_configure_geoapify():
    """Admin-only Geoapify key verification & coordinate refresh."""
    verify_csrf()
    user = get_current_user()
    if not _is_site_admin(user):
        return _admin_only_response()

    data = request.get_json(silent=True) or request.form
    raw_key = str(data.get("geoapify_key", "")).strip()[:200]

    if raw_key and not api_client.verify_geoapify_key(raw_key):
        return jsonify({
            "ok": False,
            "error": "Geoapify rejected that API key. Check the key or leave blank to use built-in live OpenStreetMap geocoding.",
        }), 400

    current_app.logger.info("ADMIN %s updated geoapify configuration", user.id)
    setting = db.session.get(AppSetting, "geoapify_key")
    if setting:
        setting.value = raw_key
    else:
        db.session.add(AppSetting(key="geoapify_key", value=raw_key))

    for v in VenueCatalog.query.all():
        v.lat = None
        v.lon = None
    if not commit_or_rollback():
        return jsonify({"ok": False, "error": "Could not update configuration."}), 500

    updated_count = _hydrate_coords_throttled(raw_key, force=True)
    live_key_configured = api_client.has_geoapify_key(raw_key)
    geocoding_provider = "Geoapify API v1" if live_key_configured else "OpenStreetMap Live API"

    _, venues_data = serialize_public_catalog()
    couple_data = serialize_couple_workspace(user)
    return jsonify({
        "ok": True,
        "dbGeoKeySaved": bool(raw_key),
        "liveKeyConfigured": live_key_configured,
        "geocodingProvider": geocoding_provider,
        "updatedCount": updated_count,
        "venues": venues_data,
        "customVenues": couple_data["customVenues"] if couple_data else [],
    })


@public_bp.route("/api/geoapify/places")
def api_geoapify_places():
    """Live Lebanese venue discovery via Geoapify /v2/places (with live OSM fallback)."""
    city = request.args.get("city", "Byblos").strip() or "Byblos"
    vtype = request.args.get("type", "all").strip() or "all"
    q = request.args.get("q", "").strip()
    stored_key = get_stored_geoapify_key()
    result = api_client.search_places_lebanon(
        city_query=city,
        venue_type=vtype,
        name_query=q,
        custom_api_key=stored_key,
    )
    status = 200 if result.get("ok") else 503
    return jsonify(result), status
