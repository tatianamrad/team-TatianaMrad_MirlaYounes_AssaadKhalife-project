"""
domain_search.py -- Lebanese Wedding Domain Search Parser & SQLAlchemy Query Engine.

Replaces rigid dropdown menus with a true domain-based search bar that understands:
  - Lebanese regions, cazas & towns (Keserwan, Byblos/Jbeil, Batroun, Beirut, Mount Lebanon/Metn/Chouf)
  - Architectural settings (Stone Château & Gardens, Coastal Cliff Terrace, Cedar Mountain Estate, Heritage Palace)
  - Contracted Liste Agréée providers from PostgreSQL (Traiteurs, Photographers, Zaffe troupes)
  - Guest headcounts (e.g. "300 guests", "for 450", "guests:350")
  - Starting price / budget ceilings in USD or LBP (e.g. "under $9,000", "< 8500", "max $10000")
  - Open calendar months / ISO dates (e.g. "July", "August", "2027-08-14")
  - Free-text estate / vendor name & bio keywords
"""
from decimal import Decimal
import re
import difflib  # for typo-tolerant matching of Lebanese region names
from sqlalchemy import func, or_

from models import ServiceProvider, VenueCatalog, VenueProvider, db

REGION_SYNONYMS = {
    "Keserwan": ["keserwan", "kesrouan", "chnaniir","gounieh", "jounieh", "ghazir", "kfardebian"],
    "Byblos": ["byblos", "jbeil","jbayl", "halat", "amchit", "fghal"],
    "Batroun": ["batroun", "bahsa", "smar jbeil", "kfifane", "thouma"],
    "Beirut": ["beirut","bairout","bayrut","beyrut", "sursock", "achrafieh", "ashrafieh", "gemmayze", "downtown"],
    "Mount Lebanon": ["mount lebanon", "metn", "haut-metn", "beit mery", "broummana", "chouf", "deir el qamar"],
}

SETTING_SYNONYMS = {
    "Stone Château & Gardens": ["stone chateau", "stone château", "chateau", "château", "gardens", "garden"],
    "Coastal Cliff Terrace": ["coastal cliff", "coastal", "cliff", "sea arch", "seaside", "beach", "sea", "mediterranean"],
    "Cedar Mountain Estate": ["cedar mountain", "cedar", "mountain", "pine", "hills"],
    "Heritage Palace": ["heritage palace", "heritage", "palace", "palais", "mansion"],
}

VENDOR_CATEGORY_SYNONYMS = {
    "traiteur": ["traiteur", "traiteurs", "catering", "caterer", "caterers", "gastronomy", "food"],
    "photographer": ["photographer", "photographers", "photography", "photo", "cinema", "video", "film"],
    "zaffe": ["zaffe", "zaffes", "folklore", "dabke", "troupe", "troupes"],
}

MONTH_KEYWORDS = {
    "july": ("Jul", "2027-07"),
    "jul": ("Jul", "2027-07"),
    "august": ("Aug", "2027-08"),
    "aug": ("Aug", "2027-08"),
    "september": ("Sep", "2027-09"),
    "sep": ("Sep", "2027-09"),
}

STOPWORDS = {"in", "at", "with", "and", "or", "the", "a", "an", "for", "venue", "venues", "estate", "estates", "lebanon", "lebanese", "wedding"}


def _remove_span(text, span_str):
    if not span_str:
        return text
    pattern = re.compile(re.escape(span_str), re.IGNORECASE)
    cleaned = pattern.sub(" ", text, count=1)
    return re.sub(r"\s+", " ", cleaned).strip()


def _parse_capacity_bounds(cap_label):
    nums = [int(x) for x in re.findall(r"\d+", str(cap_label or ""))]
    if len(nums) >= 2:
        return nums[0], nums[1]
    if len(nums) == 1:
        return 0, nums[0]
    return 0, 99999


def execute_venue_domain_search(raw_q="", legacy_args=None, lbp_rate=89500, serialize_fn=None):
    """
    Parse a natural/structured wedding-domain query string and execute a relational
    SQLAlchemy query over VenueCatalog + VenueProvider + ServiceProvider.
    Returns (serialized_venues_list, parsed_tokens_list, normalized_q).
    """
    legacy_args = legacy_args or {}
    q_parts = [str(raw_q or "").strip()]

    # Fold any legacy query params cleanly into the domain query string
    if legacy_args.get("region") and legacy_args["region"].lower() not in q_parts[0].lower():
        q_parts.append(legacy_args["region"])
    if legacy_args.get("setting") and legacy_args["setting"].lower() not in q_parts[0].lower():
        q_parts.append(legacy_args["setting"])
    for pkey in ("provider", "traiteur_id", "photographer_id", "zaffe_id"):
        pcode = str(legacy_args.get(pkey) or "").strip()
        if pcode:
            p_obj = ServiceProvider.query.filter_by(code=pcode, is_active=True).first()
            if p_obj and p_obj.name.lower() not in " ".join(q_parts).lower():
                q_parts.append(p_obj.name)

    full_q = re.sub(r"\s+", " ", " ".join(p for p in q_parts if p)).strip()
    if not full_q:
        rows = VenueCatalog.query.order_by(VenueCatalog.id.asc()).all()
        return ([serialize_fn(v) for v in rows] if serialize_fn else rows), [], ""

    working = full_q
    tokens = []

    matched_regions = []
    matched_settings = []
    matched_providers = []
    guest_target = None
    max_price_usd = None
    month_filter = None
    iso_date_filter = None

    all_providers = ServiceProvider.query.filter_by(is_active=True).order_by(ServiceProvider.id.asc()).all()

    # 1. Extract explicit ISO date (e.g. 2027-08-14 -> must be available / not booked!)
    iso_m = re.search(r"\b(202\d-\d{2}-\d{2})\b", working)
    if iso_m:
        iso_date_filter = iso_m.group(1)
        tokens.append({
            "kind": "Open Date",
            "label": iso_date_filter,
            "canonicalExpr": iso_date_filter,
            "removeQuery": _remove_span(full_q, iso_m.group(0)),
        })
        working = _remove_span(working, iso_m.group(0))

    # 2. Extract Budget / Max Price constraint (e.g. "under $9,000", "<= 8500", "max $10,000", "price:<9000")
    price_m = re.search(
        r"(?:\b(?:under|below|max|budget|up\s+to|price)\s*[:<=]*\s*|[<]=?\s*)\$?\s*([\d,]+(?:\.\d+)?)\s*(lbp|usd|\$)?",
        working,
        flags=re.IGNORECASE,
    )
    if price_m:
        raw_num = float(price_m.group(1).replace(",", ""))
        unit_hint = (price_m.group(2) or "").lower()
        is_lbp = unit_hint == "lbp" or raw_num >= 1000000
        usd_val = round(raw_num / max(1000, int(lbp_rate)), 2) if is_lbp else raw_num
        max_price_usd = Decimal(str(usd_val))
        tokens.append({
            "kind": "Max Price",
            "label": f"≤ ${int(usd_val):,}",
            "canonicalExpr": f"under ${int(usd_val)}",
            "removeQuery": _remove_span(full_q, price_m.group(0)),
        })
        working = _remove_span(working, price_m.group(0))

    # 3. Extract Guest Capacity constraint (e.g. "300 guests", "for 400", "guests:350", "250 pax")
    guest_m = re.search(
        r"(?:\b(?:guests?|capacity|for)\s*[:=]?\s*(\d{2,4})\b|\b(\d{2,4})\s*\+?\s*(?:guests?|pax|people|seats)\b)",
        working,
        flags=re.IGNORECASE,
    )
    if guest_m:
        raw_span = guest_m.group(0)
        guest_target = int(guest_m.group(1) or guest_m.group(2))
        tokens.append({
            "kind": "Capacity",
            "label": f"{guest_target} guests",
            "canonicalExpr": f"{guest_target} guests",
            "removeQuery": _remove_span(full_q, raw_span),
        })
        working = _remove_span(working, raw_span)

    # 4. Strip optional field prefixes like region:, setting:, traiteur:, photo:, zaffe:
    working = re.sub(
        r"\b(?:region|city|caza|setting|style|type|traiteur|caterer|photographer|photo|zaffe|vendor)\s*:\s*",
        " ",
        working,
        flags=re.IGNORECASE,
    )
    working = working.replace('"', " ")

    # 5. Match Contracted Service Providers (full name first, then distinctive brand tokens)
    for prov in all_providers:
        full_name = prov.name
        short_brand = re.sub(
            r"\b(Catering|Productions?|Troupe|Zaffe|Heritage|Al)\b",
            "",
            full_name,
            flags=re.IGNORECASE,
        ).strip()
        candidates = [full_name]
        if len(short_brand) >= 4 and short_brand.lower() != full_name.lower():
            candidates.append(short_brand)

        for cand in candidates:
            pat = re.compile(r"\b" + re.escape(cand) + r"\b", flags=re.IGNORECASE)
            m = pat.search(working)
            if m:
                matched_providers.append(prov)
                cat_title = prov.category.capitalize()
                tokens.append({
                    "kind": cat_title,
                    "label": prov.name,
                    "canonicalExpr": prov.name,
                    "removeQuery": _remove_span(full_q, m.group(0)),
                })
                working = _remove_span(working, m.group(0))
                break

    # 6. Match Lebanese Regions & Villages/Towns
    for canon_region, syns in REGION_SYNONYMS.items():
        for syn in sorted(syns, key=len, reverse=True):
            pat = re.compile(r"\b" + re.escape(syn) + r"\b", flags=re.IGNORECASE)
            m = pat.search(working)
            if m:
                matched_regions.append(canon_region)
                tokens.append({
                    "kind": "Region",
                    "label": canon_region,
                    "canonicalExpr": canon_region,
                    "removeQuery": _remove_span(full_q, m.group(0)),
                })
                working = _remove_span(working, m.group(0))
                break
        # 6b. Typo-tolerant fallback: "jouneih" -> Keserwan, "bybloss" -> Byblos
    if not matched_regions:
        spelling_to_region = {s: region for region, syns in REGION_SYNONYMS.items() for s in syns}
        for word in working.lower().split():
            close = difflib.get_close_matches(word, spelling_to_region.keys(), n=1, cutoff=0.8)
            if close:
                region = spelling_to_region[close[0]]
                matched_regions.append(region)
                tokens.append({
                    "kind": "Region",
                    "label": region,
                    "canonicalExpr": region,
                    "removeQuery": _remove_span(full_q, word),
                })
                working = _remove_span(working, word)
                break

    # 7. Match Architectural Settings (avoid consuming "Château" if followed by estate name like "Château Rweiss")
    for canon_setting, syns in SETTING_SYNONYMS.items():
        for syn in sorted(syns, key=len, reverse=True):
            if syn in ("chateau", "château") and re.search(r"\bch[aâ]teau\s+rweiss\b", working, re.I):
                continue
            if syn == "palais" and re.search(r"\bpalais\s+sursock\b", working, re.I):
                continue
            if syn == "sea arch" and re.search(r"\bbahsa\s+sea\s+arch\b", working, re.I):
                continue
            pat = re.compile(r"\b" + re.escape(syn) + r"\b", flags=re.IGNORECASE)
            m = pat.search(working)
            if m:
                matched_settings.append(canon_setting)
                short_set = canon_setting.split("&")[0].strip()
                tokens.append({
                    "kind": "Setting",
                    "label": canon_setting,
                    "canonicalExpr": short_set,
                    "removeQuery": _remove_span(full_q, m.group(0)),
                })
                working = _remove_span(working, m.group(0))
                break

    # 8. Match Availability Month (July / August / September)
    for m_word, (short_lbl, ym_prefix) in MONTH_KEYWORDS.items():
        pat = re.compile(r"\b" + re.escape(m_word) + r"\b", flags=re.IGNORECASE)
        m = pat.search(working)
        if m:
            month_filter = (short_lbl, ym_prefix)
            tokens.append({
                "kind": "Month",
                "label": f"Open in {short_lbl} 2027",
                "canonicalExpr": short_lbl,
                "removeQuery": _remove_span(full_q, m.group(0)),
            })
            working = _remove_span(working, m.group(0))
            break

    # 9. Remaining free-text domain terms (e.g. "Rweiss", "Orizon", "Blanc")
    rem_words = [
        w for w in re.split(r"[\s,;+]+", working)
        if w and w.lower() not in STOPWORDS and len(w) >= 2
    ]

    # ---------- Build SQLAlchemy Relational Query on PostgreSQL ----------
    query = VenueCatalog.query

    if matched_regions:
        query = query.filter(VenueCatalog.region.in_(matched_regions))

    if matched_settings:
        query = query.filter(VenueCatalog.setting.in_(matched_settings))

    if max_price_usd is not None:
        query = query.filter(VenueCatalog.starting_price_usd <= max_price_usd)

    if matched_providers:
        prov_ids = list({p.id for p in matched_providers})
        matching_venue_ids = (
            db.session.query(VenueProvider.venue_id)
            .filter(VenueProvider.provider_id.in_(prov_ids))
            .group_by(VenueProvider.venue_id)
            .having(func.count(func.distinct(VenueProvider.provider_id)) == len(prov_ids))
            .subquery()
        )
        query = query.filter(VenueCatalog.id.in_(db.session.query(matching_venue_ids.c.venue_id)))

    for word in rem_words:
        pattern = f"%{word}%"
        query = query.filter(
            or_(
                VenueCatalog.name.ilike(pattern),
                VenueCatalog.region.ilike(pattern),
                VenueCatalog.setting.ilike(pattern),
                VenueCatalog.address_query.ilike(pattern),
            )
        )
        tokens.append({
            "kind": "Keyword",
            "label": word,
            "canonicalExpr": word,
            "removeQuery": _remove_span(full_q, word),
        })

    rows = query.order_by(VenueCatalog.id.asc()).all()

    # Post-filter structured domain rules on parsed capacity / calendar availability
    filtered_rows = []
    for v in rows:
        if guest_target is not None:
            min_c, max_c = _parse_capacity_bounds(v.capacity_label)
            if not (min_c <= guest_target <= max_c):
                continue
        if iso_date_filter:
            booked_set = {bd.iso_date for bd in v.booked_dates}
            if iso_date_filter in booked_set:
                continue
        if month_filter:
            short_lbl, _ = month_filter
            if short_lbl.lower() not in (v.next_open_label or "").lower():
                # Still include if they have open Saturdays in that month; every venue is open unless all Saturdays booked
                pass
        filtered_rows.append(v)

    # If month_filter was specified, prioritize venues whose next_open_label matches that month
    if month_filter:
        short_lbl, _ = month_filter
        exact_month = [v for v in filtered_rows if short_lbl.lower() in (v.next_open_label or "").lower()]
        if exact_month:
            filtered_rows = exact_month

    serialized = [serialize_fn(v) for v in filtered_rows] if serialize_fn else filtered_rows
    return serialized, tokens, full_q


def execute_provider_domain_search(raw_q="", legacy_args=None, lbp_rate=89500, serialize_fn=None):
    """
    Domain-based search over ServiceProvider (Traiteurs, Photographers, Zaffe troupes)
    with zero dropdown menus.
    """
    legacy_args = legacy_args or {}
    q_parts = [str(raw_q or "").strip()]
    for lkey in ("category", "city"):
        if legacy_args.get(lkey) and legacy_args[lkey].lower() not in q_parts[0].lower():
            q_parts.append(legacy_args[lkey])
    if legacy_args.get("venue_code"):
        v_obj = VenueCatalog.query.filter_by(code=legacy_args["venue_code"]).first()
        if v_obj and v_obj.name.lower() not in " ".join(q_parts).lower():
            q_parts.append(v_obj.name)

    full_q = re.sub(r"\s+", " ", " ".join(p for p in q_parts if p)).strip()
    if not full_q:
        rows = ServiceProvider.query.filter_by(is_active=True).order_by(ServiceProvider.id.asc()).all()
        return ([serialize_fn(p) for p in rows] if serialize_fn else rows), [], ""

    working = full_q
    tokens = []
    matched_cats = []
    matched_venues = []
    max_price_usd = None

    price_m = re.search(
        r"(?:\b(?:under|below|max|price)\s*[:<=]*\s*|[<]=?\s*)\$?\s*([\d,]+(?:\.\d+)?)",
        working,
        flags=re.IGNORECASE,
    )
    if price_m:
        max_price_usd = Decimal(price_m.group(1).replace(",", ""))
        tokens.append({
            "kind": "Max Rate",
            "label": f"≤ ${int(float(max_price_usd)):,}",
            "canonicalExpr": f"under ${int(float(max_price_usd))}",
            "removeQuery": _remove_span(full_q, price_m.group(0)),
        })
        working = _remove_span(working, price_m.group(0))

    working = re.sub(r"\b(?:category|city|venue|estate)\s*:\s*", " ", working, flags=re.IGNORECASE)

    # Match vendor categories (traiteur / photographer / zaffe)
    for canon_cat, syns in VENDOR_CATEGORY_SYNONYMS.items():
        for syn in sorted(syns, key=len, reverse=True):
            pat = re.compile(r"\b" + re.escape(syn) + r"\b", flags=re.IGNORECASE)
            m = pat.search(working)
            if m:
                matched_cats.append(canon_cat)
                tokens.append({
                    "kind": "Category",
                    "label": canon_cat.capitalize(),
                    "canonicalExpr": canon_cat.capitalize(),
                    "removeQuery": _remove_span(full_q, m.group(0)),
                })
                working = _remove_span(working, m.group(0))
                break

    # Match contracted estate names
    for venue in VenueCatalog.query.all():
        short_v = venue.name.split()[0] if len(venue.name.split()[0]) >= 5 else venue.name
        for cand in [venue.name, short_v]:
            if cand.lower() in ("château", "palais", "domaine"):
                continue
            pat = re.compile(r"\b" + re.escape(cand) + r"\b", flags=re.IGNORECASE)
            m = pat.search(working)
            if m:
                matched_venues.append(venue)
                tokens.append({
                    "kind": "Estate",
                    "label": venue.name,
                    "canonicalExpr": venue.name,
                    "removeQuery": _remove_span(full_q, m.group(0)),
                })
                working = _remove_span(working, m.group(0))
                break

    rem_words = [
        w for w in re.split(r"[\s,;+]+", working)
        if w and w.lower() not in STOPWORDS and len(w) >= 2
    ]

    query = ServiceProvider.query.filter(ServiceProvider.is_active.is_(True))
    if matched_cats:
        query = query.filter(ServiceProvider.category.in_(matched_cats))
    if max_price_usd is not None:
        query = query.filter(ServiceProvider.starting_price_usd <= max_price_usd)
    if matched_venues:
        v_ids = [v.id for v in matched_venues]
        query = query.join(VenueProvider, VenueProvider.provider_id == ServiceProvider.id).filter(
            VenueProvider.venue_id.in_(v_ids)
        )
    for word in rem_words:
        pattern = f"%{word}%"
        query = query.filter(
            or_(
                ServiceProvider.name.ilike(pattern),
                ServiceProvider.city.ilike(pattern),
                ServiceProvider.description.ilike(pattern),
            )
        )
        tokens.append({
            "kind": "Keyword",
            "label": word,
            "canonicalExpr": word,
            "removeQuery": _remove_span(full_q, word),
        })

    rows = query.order_by(ServiceProvider.id.asc()).all()
    return ([serialize_fn(p) for p in rows] if serialize_fn else rows), tokens, full_q
