"""
blueprints/public.py -- Public Venue Discovery, Slippy Map, Chained Domain Search & Geoapify APIs.
"""
import os
import time

from flask import Blueprint, Response, current_app, jsonify, redirect, render_template, request, url_for

import api_client
import domain_search
from helpers import (
    commit_or_rollback,
    get_csrf_token,
    get_currency_prefs,
    get_current_user,
    get_stored_geoapify_key,
    json_err,
    json_ok,
    login_required,
    parse_service_filters_from_url,
    parse_venue_filters_from_url,
    req_data,
    serialize_couple_workspace,
    serialize_provider_row,
    serialize_public_catalog,
    serialize_venue_row,
    verify_csrf,
    wants_json,
)
from models import AppSetting, VenueCatalog, db
from seed_data import hydrate_missing_coordinates_via_geoapify
from validators import clean_text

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
    if not user or not user.is_active:
        return False
    if bool(user.is_admin):
        return True
    allowed = {e.strip().lower() for e in os.environ.get("ADMIN_EMAILS", "").split(",") if e.strip()}
    return bool(user.email and user.email.strip().lower() in allowed)


def _admin_only_response():
    user = get_current_user()
    current_app.logger.warning("SECURITY 403 admin_only endpoint denied user_id=%s path=%s", user.id if user else None, request.path)
    return json_err("Only a site admin can perform this action.", 403)


def _geo_status_response(api_key, updated_count, user):
    live_key = api_client.has_geoapify_key(api_key)
    _, venues_data = serialize_public_catalog()
    couple_data = serialize_couple_workspace(user)
    return json_ok(
        liveKeyConfigured=live_key,
        dbGeoKeySaved=bool(api_key),
        geocodingProvider="Geoapify API v1" if live_key else "OpenStreetMap Live API",
        updatedCount=updated_count,
        venues=venues_data,
        customVenues=couple_data["customVenues"] if couple_data else [],
    )


@public_bp.route("/")
def home():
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
            {k: couple_data[k] for k in ("couple", "email", "date", "city", "budgetUsd", "rsvpToken")}
            if couple_data
            else None
        ),
    }
    return render_template("index.html", page_bootstrap=bootstrap)


def _render_map_or_list_page(default_view="map", default_dir_mode="venues", path_domain_q=""):
    stored_key = get_stored_geoapify_key()
    _hydrate_coords_throttled(stored_key)
    user = get_current_user()
    curr, rate = get_currency_prefs()

    raw_q = clean_text(request.args.get("q") or path_domain_q, 240)
    legacy_v = parse_venue_filters_from_url()
    legacy_s = parse_service_filters_from_url()
    providers_data, venues_data = serialize_public_catalog()

    if raw_q or any(legacy_v.values()):
        filtered_venues, venue_tokens, norm_venue_q = domain_search.execute_venue_domain_search(
            raw_q=raw_q, legacy_args=legacy_v, lbp_rate=rate, serialize_fn=serialize_venue_row
        )
    else:
        filtered_venues, venue_tokens, norm_venue_q = venues_data, [], ""

    if raw_q or any(legacy_s.values()):
        filtered_providers, provider_tokens, norm_prov_q = domain_search.execute_provider_domain_search(
            raw_q=raw_q, legacy_args=legacy_s, lbp_rate=rate, serialize_fn=serialize_provider_row
        )
    else:
        filtered_providers, provider_tokens, norm_prov_q = providers_data, [], ""

    couple_data = serialize_couple_workspace(user)
    geo_configured = api_client.has_geoapify_key(stored_key)
    geocoding_provider = "Geoapify API v1" if geo_configured else "OpenStreetMap Live API"

    req_view = request.args.get("view", "").strip().lower()
    initial_view = "list" if req_view in ("list", "venues", "vendors") else default_view
    dir_mode = "vendors" if req_view == "vendors" else default_dir_mode
    active_q = norm_prov_q if dir_mode == "vendors" else norm_venue_q
    active_tokens = provider_tokens if dir_mode == "vendors" else venue_tokens

    if wants_json():
        return json_ok(
            initialView=initial_view,
            dirMode=dir_mode,
            domainQuery=active_q,
            parsedDomainTokens=active_tokens,
            filteredVenues=filtered_venues,
            filteredProviders=filtered_providers,
            geocodingProvider=geocoding_provider,
        )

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
                k: couple_data[k]
                for k in (
                    "couple", "email", "date", "city", "budgetUsd",
                    "savedVenues", "savedVenueDetails", "customVenues", "providerMessages",
                )
            }
            if couple_data
            else None
        ),
    }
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


def _public_url(endpoint):
    """Absolute URL for robots/sitemap; https everywhere except local runs."""
    url = url_for(endpoint, _external=True)
    if not request.host.startswith(("localhost", "127.0.0.1")):
        url = url.replace("http://", "https://", 1)
    return url


@public_bp.route("/robots.txt")
def robots_txt():
    lines = [
        "User-agent: *",
        "Disallow: /api/",
        "Disallow: /dashboard",
        "Disallow: /profile",
        "Disallow: /onboarding",
        "Disallow: /rsvp/",
        "",
        f"Sitemap: {_public_url('public.sitemap_xml')}",
    ]
    return Response("\n".join(lines) + "\n", mimetype="text/plain")


@public_bp.route("/sitemap.xml")
def sitemap_xml():
    pages = ["public.home", "public.venues_map", "public.venues_directory", "public.services_directory"]
    urls = "".join(f"  <url><loc>{_public_url(page)}</loc></url>\n" for page in pages)
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{urls}</urlset>\n"
    )
    return Response(body, mimetype="application/xml")


@public_bp.route("/api/venues/gather-coords", methods=["POST"])
def api_gather_coords():
    verify_csrf()
    data = request.get_json(silent=True) or {}
    stored_key = get_stored_geoapify_key()
    user = get_current_user()
    if data.get("force"):
        if not _is_site_admin(user):
            return _admin_only_response()
        for v in VenueCatalog.query.all():
            v.lat = v.lon = None
        if not commit_or_rollback():
            return json_err("Could not reset coordinates.", 500)

    updated_count = _hydrate_coords_throttled(stored_key, force=bool(data.get("force")))
    return _geo_status_response(stored_key, updated_count, user)


@public_bp.route("/api/config/geoapify", methods=["POST"])
@login_required
def api_configure_geoapify():
    verify_csrf()
    user = get_current_user()
    if not _is_site_admin(user):
        return _admin_only_response()

    raw_key = clean_text(req_data().get("geoapify_key"), 200)
    if raw_key and not api_client.verify_geoapify_key(raw_key):
        return json_err(
            "Geoapify rejected that API key. Check the key or leave blank to use built-in live OpenStreetMap geocoding.",
            400,
        )

    current_app.logger.info("ADMIN %s updated geoapify configuration", user.id)
    setting = db.session.get(AppSetting, "geoapify_key")
    if setting:
        setting.value = raw_key
    else:
        db.session.add(AppSetting(key="geoapify_key", value=raw_key))

    for v in VenueCatalog.query.all():
        v.lat = v.lon = None
    if not commit_or_rollback():
        return json_err("Could not update configuration.", 500)

    updated_count = _hydrate_coords_throttled(raw_key, force=True)
    return _geo_status_response(raw_key, updated_count, user)


@public_bp.route("/api/geoapify/places")
def api_geoapify_places():
    if request.args.get("source") == "osm":
        # The map's "Found online" pins: hotels from OpenStreetMap (they match our hotel photos).
        result = api_client.search_hotels_osm(
            city_query=clean_text(request.args.get("city"), 80, "Byblos"),
            name_query=clean_text(request.args.get("q"), 120),
        )
        return jsonify(result), (200 if result.get("ok") else 503)
    result = api_client.search_places_lebanon(
        city_query=clean_text(request.args.get("city"), 80, "Byblos"),
        venue_type=clean_text(request.args.get("type"), 32, "all"),
        name_query=clean_text(request.args.get("q"), 120),
        custom_api_key=get_stored_geoapify_key(),
    )
    return jsonify(result), (200 if result.get("ok") else 503)
