"""
api_client.py -- Live Server-Side Geocoding & Places API client for 3a2belkon.

Uses Geoapify (/v1/geocode/search, /v2/places) when GEOAPIFY_KEY is configured,
and falls back to live OpenStreetMap Nominatim over HTTPS with zero hardcoded coordinates.
"""
import os
import time
import requests

TIMEOUT = 6
CACHE_TTL_SECONDS = 3600
_API_CACHE = {}
OSM_HEADERS = {"User-Agent": "3a2belkon-GIN446-WeddingPlanner/1.0"}
OSM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
OSM_STAY_TYPES = {"hotel", "guest_house", "resort", "motel", "hostel", "apartment"}

VENUE_CATEGORY_MAP = {
    "hotels": "accommodation.hotel,beach.beach_resort,accommodation.guest_house",
    "halls": "activity.events_venue,activity.community_center",
    "restaurants": "catering.restaurant",
    "all": (
        "accommodation.hotel,beach.beach_resort,accommodation.guest_house,"
        "activity.events_venue,activity.community_center,catering.restaurant"
    ),
}


def resolve_geoapify_key(custom_api_key=""):
    return str(custom_api_key or "").strip() or os.environ.get("GEOAPIFY_KEY", "").strip()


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
    return entry["val"] if entry and (time.time() - entry["ts"] < CACHE_TTL_SECONDS) else None


def _cache_set(key, val):
    if len(_API_CACHE) > 256:
        _API_CACHE.clear()
    _API_CACHE[key] = {"ts": time.time(), "val": val}


def _osm_query_rows(query, limit=1):
    try:
        resp = requests.get(
            OSM_SEARCH_URL,
            params={"q": query, "countrycodes": "lb", "format": "jsonv2", "limit": limit},
            headers=OSM_HEADERS,
            timeout=TIMEOUT,
        )
        return (resp.json() or []) if resp.status_code == 200 else []
    except (requests.RequestException, ValueError):
        return []


def geocode_lebanon(address_text, custom_api_key=""):
    """Convert a Lebanese city, village, or venue address into {lat, lon, place_id, formatted}."""
    query = str(address_text or "").strip()
    if not query:
        return None

    api_key = resolve_geoapify_key(custom_api_key)
    cache_key = f"geocode:{'geoapify' if api_key else 'osm'}:{query.lower()}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    if api_key:
        try:
            resp = requests.get(
                "https://api.geoapify.com/v1/geocode/search",
                params={"text": query, "filter": "countrycode:lb", "limit": 1, "apiKey": api_key},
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
        except (requests.RequestException, ValueError):
            pass

    rows = _osm_query_rows(query, limit=1)
    if not rows:
        return None
    try:
        top = rows[0]
        osm_res = {
            "lat": float(top["lat"]),
            "lon": float(top["lon"]),
            "place_id": f"osm_{top.get('place_id', '')}",
            "formatted": str(top.get("display_name") or query),
            "city": str(top.get("name") or "Lebanon"),
            "provider": "OpenStreetMap Live API",
        }
        _cache_set(cache_key, osm_res)
        return osm_res
    except (KeyError, TypeError, ValueError):
        return None


def search_places_lebanon(city_query="Byblos", venue_type="all", name_query="", radius_m=10000, limit=12, custom_api_key=""):
    """Discover live wedding venues in Lebanon via Geoapify /v2/places or OpenStreetMap fallback."""
    api_key = resolve_geoapify_key(custom_api_key)
    if api_key:
        geo = geocode_lebanon(city_query or "Lebanon", custom_api_key=api_key)
        if geo:
            params = {
                "categories": VENUE_CATEGORY_MAP.get(venue_type, VENUE_CATEGORY_MAP["all"]),
                "filter": f"circle:{geo['lon']},{geo['lat']},{int(radius_m)}",
                "limit": max(1, min(20, int(limit))),
                "apiKey": api_key,
            }
            if name_query and str(name_query).strip():
                params["name"] = str(name_query).strip()
            try:
                resp = requests.get("https://api.geoapify.com/v2/places", params=params, timeout=TIMEOUT)
                if resp.status_code == 200:
                    places = []
                    for feat in (resp.json() or {}).get("features") or []:
                        props = feat.get("properties") or {}
                        coords = (feat.get("geometry") or {}).get("coordinates") or []
                        name = str(props.get("name") or "").strip()
                        if name and len(coords) >= 2:
                            places.append({
                                "place_id": str(props.get("place_id") or ""),
                                "name": name,
                                "formatted": str(props.get("formatted") or ""),
                                "city": str(props.get("city") or city_query),
                                "lat": float(coords[1]),
                                "lon": float(coords[0]),
                            })
                    return {"ok": True, "provider": "Geoapify /v2/places", "center": geo, "places": places}
            except (requests.RequestException, ValueError):
                pass

    return search_hotels_osm(city_query=city_query, name_query=name_query, limit=limit)


def search_hotels_osm(city_query="Byblos", name_query="", limit=12):
    """Find hotels in a Lebanese city with OpenStreetMap search (the map's "Found online" pins)."""
    geo = geocode_lebanon(city_query or "Byblos")
    rows = _osm_query_rows(f"{name_query or 'hotel'} {city_query} Lebanon".strip(), limit=max(1, min(12, int(limit))))
    if rows:
        places = []
        for r in rows:
            if r.get("type") not in OSM_STAY_TYPES:
                continue  # skip streets and areas whose name only contains "hotel" (e.g. Rue Hôtel Dieu)
            if r.get("lat") and r.get("lon"):
                places.append({
                    "place_id": f"osm_{r.get('place_id', '')}",
                    "name": str(r.get("name") or r.get("display_name", "").split(",")[0]),
                    "formatted": str(r.get("display_name") or ""),
                    "city": city_query,
                    "lat": float(r["lat"]),
                    "lon": float(r["lon"]),
                })
        return {"ok": True, "provider": "OpenStreetMap Live API", "center": geo, "places": places}

    return {"ok": False, "error": "Live venue API temporarily unreachable.", "places": []}
