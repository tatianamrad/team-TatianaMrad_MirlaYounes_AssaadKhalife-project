"""
api_client.py -- Live Server-Side Geocoding & Places API client for 3a2belkon.

Works out of the box BOTH locally and on Render with ZERO manual coordinates:
  1. Uses Geoapify (/v1/geocode/search, /v2/places, /v2/place-details) whenever a
     GEOAPIFY_KEY is configured (via Render env var, .env, or in-website SQL settings).
  2. Automatically falls back to live OpenStreetMap Nominatim HTTP geocoding/search
     (the upstream OpenStreetMap database behind Geoapify, requiring no API key)
     when GEOAPIFY_KEY is not set—so venues geocode live over HTTPS everywhere.
"""
import os
import time
import requests

TIMEOUT = 6
CACHE_TTL_SECONDS = 3600
_API_CACHE = {}
OSM_HEADERS = {"User-Agent": "3a2belkon-GIN446-WeddingPlanner/1.0"}

VENUE_CATEGORY_MAP = {
    "hotels": "accommodation.hotel,leisure.beach_resort,accommodation.guest_house",
    "halls": "activity.events_venue,activity.community_center",
    "restaurants": "catering.restaurant",
    "all": (
        "accommodation.hotel,leisure.beach_resort,accommodation.guest_house,"
        "activity.events_venue,activity.community_center,catering.restaurant"
    ),
}


def resolve_geoapify_key(custom_api_key=""):
    return (str(custom_api_key or "").strip() or os.environ.get("GEOAPIFY_KEY", "").strip())


def has_geoapify_key(custom_api_key=""):
    return bool(resolve_geoapify_key(custom_api_key))


def verify_geoapify_key(candidate_key):
    """Verify a user-supplied Geoapify API key via a live test query."""
    key = str(candidate_key or "").strip()
    if not key:
        return False
    try:
        resp = requests.get(
            "https://api.geoapify.com/v1/geocode/search",
            params={"text": "Byblos, Lebanon", "filter": "countrycode:lb", "limit": 1, "apiKey": key},
            timeout=TIMEOUT,
        )
        return resp.status_code == 200
    except requests.RequestException:
        return False


def _cache_get(key):
    entry = _API_CACHE.get(key)
    if entry and (time.time() - entry["ts"] < CACHE_TTL_SECONDS):
        return entry["val"]
    return None


def _cache_set(key, val):
    if len(_API_CACHE) > 256:
        _API_CACHE.clear()
    _API_CACHE[key] = {"ts": time.time(), "val": val}


def _geocode_via_osm_nominatim(query):
    """Live keyless HTTP geocoding via OpenStreetMap Nominatim (zero hardcoded coords)."""
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q": query,
                "countrycodes": "lb",
                "format": "jsonv2",
                "limit": 1,
            },
            headers=OSM_HEADERS,
            timeout=TIMEOUT,
        )
        if resp.status_code != 200:
            return None
        rows = resp.json() or []
        if not rows:
            return None
        top = rows[0]
        return {
            "lat": float(top["lat"]),
            "lon": float(top["lon"]),
            "place_id": f"osm_{top.get('place_id', '')}",
            "formatted": str(top.get("display_name") or query),
            "city": str(top.get("name") or "Lebanon"),
            "provider": "OpenStreetMap Live API",
        }
    except (requests.RequestException, KeyError, ValueError):
        return None


def geocode_lebanon(address_text, custom_api_key=""):
    """
    Convert a Lebanese city, village, or venue address into {lat, lon, place_id, formatted}.
    Uses Geoapify /v1/geocode/search when GEOAPIFY_KEY is set; otherwise queries the
    live OpenStreetMap Nominatim API directly so it works out-of-the-box everywhere.
    """
    query = str(address_text or "").strip()
    if not query:
        return None

    api_key = resolve_geoapify_key(custom_api_key)
    mode = "geoapify" if api_key else "osm"
    cache_key = f"geocode:{mode}:{query.lower()}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    if api_key:
        try:
            resp = requests.get(
                "https://api.geoapify.com/v1/geocode/search",
                params={
                    "text": query,
                    "filter": "countrycode:lb",
                    "limit": 1,
                    "apiKey": api_key,
                },
                timeout=TIMEOUT,
            )
            if resp.status_code == 200:
                features = (resp.json() or {}).get("features") or []
                if features:
                    coords = (features[0].get("geometry") or {}).get("coordinates") or []
                    props = features[0].get("properties") or {}
                    if len(coords) >= 2:
                        result = {
                            "lat": float(coords[1]),
                            "lon": float(coords[0]),
                            "place_id": str(props.get("place_id") or ""),
                            "formatted": str(props.get("formatted") or query),
                            "city": str(props.get("city") or props.get("county") or "Lebanon"),
                            "provider": "Geoapify API v1",
                        }
                        _cache_set(cache_key, result)
                        return result
        except requests.RequestException:
            pass

    # Keyless live OpenStreetMap HTTP API fallback (works locally & on Render automatically)
    osm_res = _geocode_via_osm_nominatim(query)
    if osm_res:
        _cache_set(cache_key, osm_res)
    return osm_res


def search_places_lebanon(city_query="Byblos", venue_type="all", name_query="", radius_m=10000, limit=12, custom_api_key=""):
    """
    Discover live wedding venues in Lebanon:
      - Uses Geoapify /v2/places when GEOAPIFY_KEY is configured.
      - Falls back to live OpenStreetMap Nominatim search when keyless.
    """
    api_key = resolve_geoapify_key(custom_api_key)
    if api_key:
        geo = geocode_lebanon(city_query or "Lebanon", custom_api_key=api_key)
        if geo:
            categories = VENUE_CATEGORY_MAP.get(venue_type, VENUE_CATEGORY_MAP["all"])
            params = {
                "categories": categories,
                "filter": f"circle:{geo['lon']},{geo['lat']},{int(radius_m)}",
                "limit": max(1, min(20, int(limit))),
                "apiKey": api_key,
            }
            if name_query and str(name_query).strip():
                params["name"] = str(name_query).strip()
            try:
                resp = requests.get("https://api.geoapify.com/v2/places", params=params, timeout=TIMEOUT)
                if resp.status_code == 200:
                    features = (resp.json() or {}).get("features") or []
                    places = []
                    for feat in features:
                        props = feat.get("properties") or {}
                        coords = (feat.get("geometry") or {}).get("coordinates") or []
                        name = str(props.get("name") or "").strip()
                        if not name or len(coords) < 2:
                            continue
                        places.append(
                            {
                                "place_id": str(props.get("place_id") or ""),
                                "name": name,
                                "formatted": str(props.get("formatted") or ""),
                                "city": str(props.get("city") or city_query),
                                "lat": float(coords[1]),
                                "lon": float(coords[0]),
                            }
                        )
                    return {"ok": True, "provider": "Geoapify /v2/places", "center": geo, "places": places}
            except requests.RequestException:
                pass

    # Live keyless OpenStreetMap hotel/resort venue search
    geo = geocode_lebanon(city_query or "Byblos")
    term = f"{name_query or 'hotel'} {city_query} Lebanon".strip()
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": term, "countrycodes": "lb", "format": "jsonv2", "limit": max(1, min(12, int(limit)))},
            headers=OSM_HEADERS,
            timeout=TIMEOUT,
        )
        if resp.status_code == 200:
            rows = resp.json() or []
            places = [
                {
                    "place_id": f"osm_{r.get('place_id', '')}",
                    "name": str(r.get("name") or r.get("display_name", "").split(",")[0]),
                    "formatted": str(r.get("display_name") or ""),
                    "city": city_query,
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                }
                for r in rows
                if r.get("lat") and r.get("lon")
            ]
            return {"ok": True, "provider": "OpenStreetMap Live API", "center": geo, "places": places}
    except (requests.RequestException, KeyError, ValueError):
        pass

    return {"ok": False, "error": "Live venue API temporarily unreachable.", "places": []}


def get_place_details(place_id, custom_api_key=""):
    api_key = resolve_geoapify_key(custom_api_key)
    pid = str(place_id or "").strip()
    if not api_key or not pid:
        return None
    try:
        resp = requests.get(
            "https://api.geoapify.com/v2/place-details",
            params={"id": pid, "apiKey": api_key},
            timeout=TIMEOUT,
        )
        if resp.status_code != 200:
            return None
        features = (resp.json() or {}).get("features") or []
        if not features:
            return None
        props = features[0].get("properties") or {}
        coords = (features[0].get("geometry") or {}).get("coordinates") or []
        return {
            "place_id": pid,
            "name": str(props.get("name") or "Lebanese Venue"),
            "formatted": str(props.get("formatted") or ""),
            "lat": float(coords[1]) if len(coords) >= 2 else None,
            "lon": float(coords[0]) if len(coords) >= 2 else None,
        }
    except requests.RequestException:
        return None
