/*
 * static/js/map.js -- Interactive Lebanon slippy map, chained domain filter bar,
 * venue calendar, pull-up directory list, and in-page auth/messaging modals
 * (strict ES6, addEventListener, zero innerHTML).
 */
(() => {
  const byId = id => document.getElementById(id);
  const mapView = {
    centerLat: 34.0550,
    centerLon: 35.6100,
    zoom: 10,
    mapType: "m",
    selectedVenueId: null,
    listOpen: app.initialView === "list",
    dirMode: app.dirMode || "venues",
    livePlaces: [],
    calMonthIdx: 1,
    pickedIso: null
  };
  const filterState = { activeKey: null };

  // =========================================================================
  // 1. DROPDOWN FILTER BAR & CHIPS
  // =========================================================================
  const activeDomainBasePath = () =>
    mapView.listOpen ? (mapView.dirMode === "vendors" ? "/services" : "/venues") : "/map";

  function getFilterGroups() {
    const byCat = cat => app.providers.filter(p => p.cat === cat).map(p => ({ label: p.name, expr: p.name }));
    return [
      { key: "region", title: "Region / District", kind: "Region", values: ["Keserwan", "Byblos", "Batroun", "Beirut", "Mount Lebanon"].map(r => ({ label: r, expr: r })) },
      { key: "capacity", title: "Guest Capacity", kind: "Capacity", values: ["200 guests", "300 guests", "400 guests", "500 guests"].map(g => ({ label: g, expr: g })) },
      {
        key: "price",
        title: "Max Venue Price",
        kind: "Max Price",
        values: [8000, 9000, 10000, 12000].map(n => ({ label: `≤ $${n.toLocaleString("en-US")}`, expr: `under $${n}` }))
      },
      {
        key: "month",
        title: "Open Month (2027)",
        kind: "Open Date",
        values: ["July", "August", "September"].map(m => ({ label: `Open in ${m} 2027`, expr: m }))
      },
      { key: "traiteur", title: "Contracted Traiteur", kind: "Traiteur", values: byCat("traiteur") },
      { key: "photographer", title: "Contracted Photographer", kind: "Photographer", values: byCat("photographer") },
      { key: "zaffe", title: "Contracted Zaffe", kind: "Zaffe", values: byCat("zaffe") }
    ];
  }

  function compiledQueryFromActiveTokens(extraText) {
    const parts = (app.parsedDomainTokens || []).map(t => t.canonicalExpr || t.label);
    if (extraText && String(extraText).trim()) {
      parts.push(String(extraText).trim());
    }
    return parts.join(" ").trim();
  }

  function syncFilterButtonStates() {
    const activeKinds = new Set((app.parsedDomainTokens || []).map(t => t.kind));
    const groupByKey = Object.fromEntries(getFilterGroups().map(g => [g.key, g]));
    document.querySelectorAll(".filter-pill-btn[data-filter-key]").forEach(btn => {
      const key = btn.dataset.filterKey;
      const grp = groupByKey[key];
      btn.setAttribute("aria-expanded", String(filterState.activeKey === key));
      btn.classList.toggle("has-selection", Boolean(grp && activeKinds.has(grp.kind)));
    });
  }

  function renderInlineDomainChipsAndSummary() {
    const inp = byId("domainSearchInput");
    const tokens = app.parsedDomainTokens || [];
    const typed = inp ? inp.value.trim() : "";

    byId("inlineDomainChips").replaceChildren(
      ...tokens.map((t, idx) =>
        domEl(
          "span",
          { className: "filter-chip" },
          domEl("span", null, `${t.kind}: ${t.label}`),
          domEl("button", { type: "button", className: "chip-remove-btn", dataset: { action: "remove-domain-chip", idx }, "aria-label": `Remove ${t.label} filter` }, "✕")
        )
      )
    );

    byId("activeFiltersBar").classList.toggle("has-items", tokens.length > 0 || Boolean(typed));
    byId("compiledDomainQueryInput").value = app.domainQuery || "";
    byId("domainSearchForm").setAttribute("action", activeDomainBasePath());
    syncFilterButtonStates();

    const summaryEl = byId("domainMatchSummary");
    if (mapView.dirMode === "vendors") {
      const cnt = (app.filteredProviders || []).length;
      summaryEl.textContent = `${cnt} ${cnt === 1 ? "vendor" : "vendors"}`;
    } else {
      const cnt = getAvailablePublicAndLiveVenues().length;
      summaryEl.textContent = `${cnt} ${cnt === 1 ? "venue" : "venues"}`;
    }
  }

  function openFilterDropdown(key, btnEl) {
    if (filterState.activeKey === key) {
      closeDomainSuggestions();
      return;
    }
    filterState.activeKey = key;
    renderDomainSuggestions();
    const menu = byId("domainSuggestPopover");
    const anchor = byId("filterBarAnchor");
    menu.classList.add("open");
    if (btnEl && anchor) {
      const leftOffset = Math.max(0, btnEl.getBoundingClientRect().left - anchor.getBoundingClientRect().left);
      menu.style.setProperty("--pop-left", `${leftOffset}px`);
    }
    syncFilterButtonStates();
  }

  function closeDomainSuggestions() {
    filterState.activeKey = null;
    byId("domainSuggestPopover").classList.remove("open");
    syncFilterButtonStates();
  }

  let typeSearchTimer = null;
  function onDomainInputType() {
    closeDomainSuggestions();
    renderInlineDomainChipsAndSummary();
    clearTimeout(typeSearchTimer);
    typeSearchTimer = setTimeout(() => {
      const typed = byId("domainSearchInput").value.trim();
      applyDomainQueryLive(compiledQueryFromActiveTokens(typed), false, true);
    }, 180);
  }

  function renderDomainSuggestions() {
    const box = byId("domainSuggestPopover");
    const group = filterState.activeKey ? getFilterGroups().find(g => g.key === filterState.activeKey) : null;
    if (!group) {
      box.replaceChildren();
      return;
    }
    const selectedSet = new Set(
      (app.parsedDomainTokens || []).flatMap(t => [String(t.canonicalExpr || "").toLowerCase(), String(t.label || "").toLowerCase()])
    );
    const available = group.values.filter(v => !selectedSet.has(v.expr.toLowerCase()) && !selectedSet.has(v.label.toLowerCase()));
    const optionsList = available.length > 0
      ? available.map(v => domEl("button", { type: "button", className: "filter-option-btn", dataset: { action: "add-domain-value", expr: v.expr, label: v.label } }, v.label))
      : [domEl("span", { className: "map-s32" }, "All options selected.")];

    box.replaceChildren(
      domEl(
        "div",
        { className: "filter-menu-header" },
        domEl("span", null, group.title),
        domEl("button", { type: "button", className: "filter-menu-close", dataset: { action: "close-domain-popover" } }, "Close")
      ),
      domEl("div", { className: "filter-options-list" }, ...optionsList)
    );
  }

  async function applyDomainQueryLive(nextQ, keepSuggestionsOpen, preserveInputText) {
    const cleanQ = String(nextQ || "").trim();
    const targetUrl = buildCleanFilterUrl(activeDomainBasePath(), cleanQ ? { q: cleanQ } : {}, "");
    try {
      const resp = await fetch(targetUrl, { headers: { Accept: "application/json" } });
      if (!resp.ok) {
        throw new Error(`Filter request failed (${resp.status})`);
      }
      const data = await resp.json();
      if (!data || !data.ok) {
        return;
      }
      app.domainQuery = data.domainQuery || "";
      app.parsedDomainTokens = Array.isArray(data.parsedDomainTokens) ? data.parsedDomainTokens : [];
      app.filteredVenues = Array.isArray(data.filteredVenues) ? data.filteredVenues : app.filteredVenues;
      app.filteredProviders = Array.isArray(data.filteredProviders) ? data.filteredProviders : app.filteredProviders;

      if (!preserveInputText && cleanQ === "") {
        byId("domainSearchInput").value = "";
      }
      if (window.history && window.history.pushState) {
        window.history.pushState(null, "", targetUrl);
      }

      if (!mapView.listOpen && app.filteredVenues.length > 0 && app.filteredVenues.length < app.venues.length) {
        const firstHit = app.filteredVenues.find(hasCoords);
        if (firstHit) {
          mapView.centerLat = Number(firstHit.lat);
          mapView.centerLon = Number(firstHit.lon);
          mapView.zoom = Math.max(mapView.zoom, 11);
        }
      } else if (!cleanQ && !mapView.listOpen) {
        mapView.centerLat = 34.0550;
        mapView.centerLon = 35.6100;
        mapView.zoom = 10;
      }

      renderInlineDomainChipsAndSummary();
      renderMapViewport();
      renderPullUpListCards();
      renderVenueRightTab();
      autoLoadAvailableVenues();

      if (keepSuggestionsOpen && filterState.activeKey) {
        renderDomainSuggestions();
        byId("domainSuggestPopover").classList.add("open");
      }
    } catch (_err) {
      toast("Could not refresh venue filters. Please check your connection.");
    }
  }

  async function removeDomainChipAtIndex(idx) {
    const tokens = app.parsedDomainTokens || [];
    if (idx < 0 || idx >= tokens.length) {
      return;
    }
    const extra = byId("domainSearchInput").value.trim();
    const remaining = tokens.filter((_, i) => i !== idx).map(t => t.canonicalExpr || t.label);
    if (extra) {
      remaining.push(extra);
    }
    await applyDomainQueryLive(remaining.join(" "), false, Boolean(extra));
  }

  async function clearAllDomainRules() {
    clearTimeout(typeSearchTimer);
    byId("domainSearchInput").value = "";
    closeDomainSuggestions();
    await applyDomainQueryLive("", false, false);
  }

  // =========================================================================
  // 2. SLIPPY TILE MAP
  // =========================================================================
  const tileDomCache = new Map();
  const clampZoom = z => Math.max(8, Math.min(17, Math.round(z)));

  function projectWebMercator(lat, lon, zoom) {
    const worldSize = 256 * Math.pow(2, zoom);
    const x = ((lon + 180) / 360) * worldSize;
    const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
    const sinLat = Math.sin((clampedLat * Math.PI) / 180);
    const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
    return { x, y };
  }

  function unprojectWebMercator(px, py, zoom) {
    const worldSize = 256 * Math.pow(2, zoom);
    const lon = (px / worldSize) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * py) / worldSize;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { lat, lon };
  }

  const clampLebanonBounds = (lat, lon) => ({
    lat: Math.max(32.85, Math.min(35.05, lat)),
    lon: Math.max(34.55, Math.min(37.05, lon))
  });

  function renderSlippyTiles() {
    const layer = byId("slippyTilesLayer");
    const stage = document.querySelector(".fullmap-stage");
    const w = stage.clientWidth || window.innerWidth || 1280;
    const h = stage.clientHeight || 700;
    const z = clampZoom(mapView.zoom);
    const maxTile = Math.pow(2, z);
    const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
    const topLeftX = centerPx.x - w / 2;
    const topLeftY = centerPx.y - h / 2;

    const minTx = Math.floor(topLeftX / 256) - 1;
    const maxTx = Math.floor((topLeftX + w) / 256) + 1;
    const minTy = Math.max(0, Math.floor(topLeftY / 256) - 1);
    const maxTy = Math.min(maxTile - 1, Math.floor((topLeftY + h) / 256) + 1);
    const neededKeys = new Set();

    for (let ty = minTy; ty <= maxTy; ty += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        const key = `${mapView.mapType}:${z}:${tx}:${ty}`;
        neededKeys.add(key);
        let img = tileDomCache.get(key);
        if (!img) {
          const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
          const arcgisImagery = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`;
          img = domEl("img", {
            className: "slippy-tile",
            alt: "",
            width: "256",
            height: "256",
            decoding: "async",
            draggable: "false",
            referrerpolicy: "strict-origin-when-cross-origin",
            src: mapView.mapType === "k" ? arcgisImagery : `https://tile.openstreetmap.org/${z}/${wrappedX}/${ty}.png`
          });
          img.addEventListener("error", () => {
            if (!img.dataset.fallback) {
              img.dataset.fallback = "1";
              img.src = mapView.mapType === "k"
                ? arcgisImagery
                : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${ty}/${wrappedX}`;
            }
          });
          layer.appendChild(img);
          tileDomCache.set(key, img);
        }
        img.style.setProperty("--tx", `${Math.round(tx * 256 - topLeftX)}px`);
        img.style.setProperty("--ty", `${Math.round(ty * 256 - topLeftY)}px`);
      }
    }

    for (const [key, img] of tileDomCache.entries()) {
      if (!neededKeys.has(key)) {
        img.remove();
        tileDomCache.delete(key);
      }
    }
  }

  function zoomAroundPoint(clientX, clientY, newZ, anchorAtCursor) {
    const oldZ = clampZoom(mapView.zoom);
    const clampedZ = clampZoom(newZ);
    if (clampedZ === oldZ) {
      return;
    }
    const rect = document.querySelector(".fullmap-stage").getBoundingClientRect();
    const offsetX = clientX - rect.left - rect.width / 2;
    const offsetY = clientY - rect.top - rect.height / 2;
    const oldCenterPx = projectWebMercator(mapView.centerLat, mapView.centerLon, oldZ);
    const targetGeo = unprojectWebMercator(oldCenterPx.x + offsetX, oldCenterPx.y + offsetY, oldZ);
    let nextGeo = targetGeo;
    if (anchorAtCursor) {
      const newCursorPx = projectWebMercator(targetGeo.lat, targetGeo.lon, clampedZ);
      nextGeo = unprojectWebMercator(newCursorPx.x - offsetX, newCursorPx.y - offsetY, clampedZ);
    }
    const clamped = clampLebanonBounds(nextGeo.lat, nextGeo.lon);
    mapView.zoom = clampedZ;
    mapView.centerLat = clamped.lat;
    mapView.centerLon = clamped.lon;
    renderMapViewport();
  }

  function initSlippyMapInteractions() {
    const surf = byId("slippyInteractSurface");
    let dragState = null;
    let wheelCooldown = 0;

    surf.addEventListener("pointerdown", e => {
      if (e.button !== 0 && e.pointerType === "mouse") {
        return;
      }
      const z = clampZoom(mapView.zoom);
      surf.setPointerCapture(e.pointerId);
      surf.classList.add("dragging");
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        z,
        startCenterPx: projectWebMercator(mapView.centerLat, mapView.centerLon, z),
        moved: false
      };
    });

    surf.addEventListener("pointermove", e => {
      if (!dragState || e.pointerId !== dragState.pointerId) {
        return;
      }
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragState.moved = true;
      }
      const rawGeo = unprojectWebMercator(dragState.startCenterPx.x - dx, dragState.startCenterPx.y - dy, dragState.z);
      const clamped = clampLebanonBounds(rawGeo.lat, rawGeo.lon);
      mapView.centerLat = clamped.lat;
      mapView.centerLon = clamped.lon;
      renderMapViewport();
    });

    const endDrag = e => {
      if (!dragState || e.pointerId !== dragState.pointerId) {
        return;
      }
      const wasClick = !dragState.moved;
      surf.classList.remove("dragging");
      dragState = null;
      if (wasClick) {
        closeDomainSuggestions();
        closeVenueRightTab();
      }
    };
    surf.addEventListener("pointerup", endDrag);
    surf.addEventListener("pointercancel", endDrag);

    surf.addEventListener("wheel", e => {
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey) {
        const step = e.deltaMode === 1 ? 16 : 1;
        const z = clampZoom(mapView.zoom);
        const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
        const moved = unprojectWebMercator(centerPx.x + e.deltaX * step, centerPx.y + e.deltaY * step, z);
        const clamped = clampLebanonBounds(moved.lat, moved.lon);
        mapView.centerLat = clamped.lat;
        mapView.centerLon = clamped.lon;
        renderMapViewport();
        return;
      }
      const now = performance.now();
      if (now - wheelCooldown < 90) {
        return;
      }
      wheelCooldown = now;
      zoomAroundPoint(e.clientX, e.clientY, clampZoom(mapView.zoom) + (e.deltaY < 0 ? 1 : -1), true);
    }, { passive: false });

    surf.addEventListener("dblclick", e => {
      zoomAroundPoint(e.clientX, e.clientY, clampZoom(mapView.zoom) + 1, false);
    });
  }

  function renderMapViewport() {
    renderSlippyTiles();
    renderMapPins();
  }

  // =========================================================================
  // 3. PINS, RIGHT RELATED-INFO TAB & PULL-UP LIST
  // =========================================================================
  function syncMapFilteredVenuesFromCatalog() {
    const byVenueId = new Map(app.venues.map(v => [v.id, v]));
    app.filteredVenues = (app.filteredVenues || []).map(fv => byVenueId.get(fv.id) || fv);
  }

  // Photos of places found online (static/assets/venues/). OpenStreetMap gives some names in
  // English and some in Arabic, so each photo lists the words that identify the place in both.
  const LIVE_PLACE_PHOTOS = [
    [["ahiram"], "ahiram-hotel-byblos"],
    [["aleph"], "aleph-hotel-byblos"],
    [["beach village"], "byblos-beach-village"],
    [["comfort"], "byblos-comfort-hotel"],
    [["byblos inn"], "byblos-inn"],
    [["byblos sud"], "byblos-sud-village"],
    [["sur mer"], "byblos-sur-mer"],
    [["canari", "كناري"], "canari-de-byblos"],
    [["douma", "دوما"], "douma-hotel"],
    [["grand gabriel"], "hotel-grand-gabriel"],
    [["jounieh suites"], "jounieh-suites"],
    [["phoenicia", "فينيسيا"], "phoenicia-hotel-beirut"],
    [["portemilio"], "portemilio-hotel"],
    [["president"], "president-hotel-jounieh"],
    [["saint george", "st george", "سان جورج"], "saint-george-hotel-beirut"]
  ];
  function photoForLivePlace(name) {
    const n = String(name || "").toLowerCase();
    const hit = LIVE_PLACE_PHOTOS.find(([words]) => words.some(w => n.includes(w)));
    return hit ? `/static/assets/venues/${hit[1]}.webp` : "/static/assets/hero_lebanese_estate.webp";
  }

  // OpenStreetMap sometimes lists the same place twice ("Grand Gabriel Hotel" and
  // "Hôtel Grand Gabriel"). This key ignores accents, capitals, the word hotel/hôtel/فندق
  // and word order, so both spellings give the same key and only the first is kept.
  function placeKey(name) {
    return String(name || "")
      .toLowerCase()
      .normalize("NFD").replace(/[̀-ͯ]/g, "")      // "hôtel" -> "hotel"
      .split(/[^a-z0-9؀-ۿ]+/)                       // split into words (Latin + Arabic)
      .filter(w => w && !["hotel", "the", "فندق"].includes(w))
      .sort()
      .join(" ");
  }

  function getFilteredLiveVenues() {
    const tokens = app.parsedDomainTokens || [];
    if (tokens.some(t => ["Traiteur", "Photographer", "Zaffe", "Capacity", "Max Price", "Open Date", "Setting"].includes(t.kind))) {
      return [];
    }
    const catalogNames = new Set((app.venues || []).map(v => String(v.name || "").trim().toLowerCase()));
    const inp = byId("domainSearchInput");
    const typedText = inp ? inp.value.trim().toLowerCase() : "";
    const regTokens = tokens.filter(t => t.kind === "Region").map(t => t.label.toLowerCase());
    const kwTokens = tokens.filter(t => t.kind === "Keyword").map(t => t.label.toLowerCase());

    return (mapView.livePlaces || [])
      .filter(p => p && p.name && !catalogNames.has(String(p.name).trim().toLowerCase()))
      .filter((p, i, all) => all.findIndex(q => placeKey(q.name) === placeKey(p.name)) === i)   // drop duplicates
      .map((p, idx) => ({
        id: `gp_${safeId(String(p.name || "").toLowerCase()).slice(0, 22) || idx}_${idx}`,
        name: p.name,
        region: p.city || "Lebanon",
        addressQuery: p.formatted || p.name,
        setting: "Lebanese Wedding Venue",
        cap: "Not listed",
        usd: 0,
        nextOpen: "Not on 3a2belkon yet",
        lat: p.lat,
        lon: p.lon,
        sketch: photoForLivePlace(p.name),
        providers: [],
        booked: [],
        isPrivateCustom: false,
        isLivePlace: true
      }))
      .filter(item => {
        const hay = `${item.name} ${item.region} ${item.addressQuery}`.toLowerCase();
        return (
          (!regTokens.length || regTokens.some(r => hay.includes(r))) &&
          (!kwTokens.length || kwTokens.every(k => hay.includes(k))) &&
          (!typedText || hay.includes(typedText))
        );
      });
  }

  function getAvailablePublicAndLiveVenues() {
    const inp = byId("domainSearchInput");
    const typedText = inp ? inp.value.trim().toLowerCase() : "";
    const publicList = (app.filteredVenues || [])
      .filter(v => !typedText || `${v.name || ""} ${v.region || ""} ${v.setting || ""} ${v.addressQuery || ""}`.toLowerCase().includes(typedText))
      .map(v => ({ ...v, isPrivateCustom: false, isLivePlace: false }));
    return [...publicList, ...getFilteredLiveVenues()];
  }

  function getMapPointsForRole() {
    const baseList = getAvailablePublicAndLiveVenues();
    const w = currentWedding();
    if (!w) {
      return baseList;
    }
    const inp = byId("domainSearchInput");
    const q = (app.domainQuery || (inp ? inp.value.trim() : "") || "").toLowerCase();
    const customPins = (w.customVenues || [])
      .filter(cv => !q || cv.name.toLowerCase().includes(q) || cv.town.toLowerCase().includes(q))
      .map(cv => ({
        id: cv.id,
        dbId: cv.dbId,
        name: cv.name,
        region: cv.town,
        addressQuery: `${cv.name}, ${cv.town}, Lebanon`,
        setting: "Private Family Property",
        cap: cv.notes,
        usd: 0,
        nextOpen: "Private Family Property",
        lat: hasCoords(cv) ? Number(cv.lat) : null,
        lon: hasCoords(cv) ? Number(cv.lon) : null,
        sketch: "",
        providers: [],
        booked: [],
        isPrivateCustom: true,
        isLivePlace: false
      }));
    return [...baseList, ...customPins];
  }

  function selectVenueAndOpenRightTab(id, shouldZoom) {
    const target = getMapPointsForRole().find(v => v.id === id);
    if (!target) {
      return;
    }
    mapView.selectedVenueId = target.id;
    mapView.pickedIso = null;
    if (mapView.listOpen) {
      setPullUpListOpen(false);
    }
    if (shouldZoom && hasCoords(target)) {
      mapView.zoom = 13;
    }
    if (hasCoords(target)) {
      const stage = document.querySelector(".fullmap-stage");
      const panelWidth = stage.clientWidth >= 700 ? byId("venueRightTab").offsetWidth : 0;
      const z = clampZoom(mapView.zoom);
      const pin = projectWebMercator(Number(target.lat), Number(target.lon), z);
      const center = unprojectWebMercator(pin.x + panelWidth / 2, pin.y, z);
      const clamped = clampLebanonBounds(center.lat, center.lon);
      mapView.centerLat = clamped.lat;
      mapView.centerLon = clamped.lon;
    }
    renderMapViewport();
    renderVenueRightTab();
  }

  function closeVenueRightTab() {
    mapView.selectedVenueId = null;
    mapView.pickedIso = null;
    byId("venueRightTab").classList.remove("open");
    renderMapPins();
  }

  const createPinSvg = fillCol =>
    svgEl(
      "svg",
      { width: "26", height: "34", viewBox: "0 0 28 36", "aria-hidden": "true" },
      svgEl("path", { d: "M14 1C6.8 1 1 6.8 1 14C1 23.6 14 35 14 35C14 35 27 23.6 27 14C27 6.8 21.2 1 14 1Z", fill: fillCol, stroke: "#FFFFFF", "stroke-width": "2" }),
      svgEl("circle", { cx: "14", cy: "13.5", r: "4.8", fill: "#FFFFFF" })
    );

  function renderMapPins() {
    const plottedList = getMapPointsForRole().filter(hasCoords).toSorted((a, b) => b.lat - a.lat);
    const stage = document.querySelector(".fullmap-stage");
    const w = stage.clientWidth || window.innerWidth || 1280;
    const h = stage.clientHeight || 700;
    const z = clampZoom(mapView.zoom);
    const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
    const placedPins = [];
    const pinNodes = [];

    for (const v of plottedList) {
      const pt = projectWebMercator(v.lat, v.lon, z);
      const rawX = w / 2 + (pt.x - centerPx.x);
      const rawY = h / 2 + (pt.y - centerPx.y);
      if (rawX < -80 || rawX > w + 80 || rawY < -40 || rawY > h + 50) {
        continue;
      }

      let labelShiftX = 0;
      if (z <= 11) {
        for (const prev of placedPins) {
          if (Math.abs(prev.x - rawX) < 88 && Math.abs(prev.y - rawY) < 44) {
            labelShiftX = prev.shiftX <= 0 ? 64 : -64;
          }
        }
      }
      placedPins.push({ x: rawX, y: rawY, shiftX: labelShiftX });

      const isSel = mapView.selectedVenueId === v.id;
      const fillCol = isSel ? "#8A4A52" : (v.isPrivateCustom ? "#D9A84E" : (v.isLivePlace ? "#86AE84" : "#D17F8C"));
      pinNodes.push(
        domEl(
          "button",
          {
            type: "button",
            className: `gmap-marker ${isSel ? "active" : ""}`.trim(),
            cssVars: { "--pin-x": `${rawX.toFixed(1)}px`, "--pin-y": `${rawY.toFixed(1)}px` },
            dataset: { action: "click-pin", id: safeId(v.id) },
            "aria-label": `Inspect ${v.name}`
          },
          domEl(
            "span",
            {
              className: labelShiftX ? "gmap-marker-label gmap-marker-label--shifted" : "gmap-marker-label",
              cssVars: labelShiftX ? { "--shift-x": `${labelShiftX}px` } : null
            },
            v.isPrivateCustom ? `Private: ${v.name}` : v.name
          ),
          createPinSvg(fillCol)
        )
      );
    }

    byId("gmapPinsLayer").replaceChildren(...pinNodes);
    const pullBtn = byId("pullUpBottomBtn");
    pullBtn.hidden = mapView.listOpen;
    pullBtn.textContent = `View Venues in List (${getAvailablePublicAndLiveVenues().length})`;
    pullBtn.setAttribute("aria-expanded", String(mapView.listOpen));
  }

  function renderVenueRightTab() {
    const tabEl = byId("venueRightTab");
    const v = !mapView.selectedVenueId || mapView.listOpen
      ? null
      : getMapPointsForRole().find(x => x.id === mapView.selectedVenueId);
    if (!v) {
      tabEl.classList.remove("open");
      return;
    }

    tabEl.classList.add("open");
    byId("rtRegionSetting").textContent = `${v.region} · ${v.setting}`;
    byId("rtVenueName").textContent = v.name;

    const w = currentWedding();
    const vid = safeId(v.id);
    const saved = Boolean(w && !v.isPrivateCustom && !v.isLivePlace && (w.savedVenues || []).includes(v.id));
    const sections = [];

    if (v.sketch) {
      sections.push(
        domEl(
          "figure",
          { className: "right-tab-sketch" },
          domEl("img", { src: v.sketch, alt: `${v.name} architectural illustration`, width: "640", height: "400", className: "ink-sketch" })
        )
      );
    }

    const priceText = v.isPrivateCustom ? "Custom Venue (Added by You)" : (v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`);
    const actionNodes = [domEl("button", { type: "button", className: "map-s58 btn-cedar", dataset: { action: "zoom-selected", id: vid } }, "Zoom In")];
    if (v.isPrivateCustom) {
      actionNodes.push(
        domEl("span", { className: "map-s49 pill pill-amber" }, "Custom property added by you · No platform messaging"),
        domEl("a", { href: "/dashboard?tab=shortlist", className: "map-s50 btn-cedar" }, "Manage in Dashboard")
      );
    } else if (v.isLivePlace) {
      actionNodes.push(
        domEl("button", { type: "button", className: "map-s51 btn-cedar", dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region } }, "Message Venue")
      );
    } else {
      actionNodes.push(
        domEl("button", { type: "button", className: "map-s52 btn-ghost", dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region } }, "Message Venue"),
        domEl("button", { type: "button", className: "map-s51 btn-ghost", dataset: { action: "toggle-save", id: vid } }, saved ? "Saved in Shortlist" : "Save to Shortlist")
      );
    }

    sections.push(
      domEl(
        "section",
        { className: "right-tab-box", "aria-label": "Estate summary" },
        domEl("div", { className: "map-s53" }, domEl("strong", { className: "map-s54" }, priceText), domEl("span", { className: "pill pill-green" }, v.nextOpen || "Available")),
        domEl("p", { className: "map-s55" }, domEl("strong", null, "Capacity: "), v.cap),
        domEl("p", { className: "map-s56" }, domEl("strong", null, "Location: "), v.addressQuery),
        v.isLivePlace
          ? domEl("p", { className: "map-online-note" }, "We found this place online. It isn't a 3a2belkon venue yet, so it has no availability calendar, vendor list or prices here.")
          : null,
        domEl("div", { className: "map-s57" }, ...actionNodes)
      )
    );

    if (!v.isPrivateCustom && !v.isLivePlace) {
      const rosterLis = (v.providers || [])
        .map(getProvider)
        .filter(Boolean)
        .map(p =>
          domEl(
            "li",
            { className: "map-s35" },
            domEl("div", null, domEl("strong", null, p.name), domEl("div", { className: "map-s36" }, `${p.cat} · ${formatMoney(p.price)} ${p.unit}`)),
            domEl(
              "div",
              { className: "map-s37" },
              domEl("button", { type: "button", className: "map-s38 preset-tag", dataset: { action: "add-domain-value", expr: p.name, label: p.name }, title: "Add this vendor as a filter" }, "+ Filter"),
              domEl("button", { type: "button", className: "map-s39 preset-tag", dataset: { action: "open-provider-chat", id: safeId(p.id) } }, "Message")
            )
          )
        );

      sections.push(
        domEl("section", { className: "right-tab-box", "aria-label": "Contracted vendors" }, domEl("h3", { className: "map-s40" }, "Contracted Vendors (Liste Agréée)"), domEl("ul", null, ...rosterLis))
      );

      const m = months[mapView.calMonthIdx];
      const cellNodes = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d => domEl("div", { className: "cal-dow" }, d));
      for (let i = 0; i < m.pad; i += 1) {
        cellNodes.push(domEl("div", { className: "cal-cell blank", "aria-hidden": "true" }));
      }
      for (let d = 1; d <= m.days; d += 1) {
        const iso = `${m.y}-${String(m.m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        if ((v.booked || []).includes(iso)) {
          cellNodes.push(domEl("div", { className: "cal-cell booked", title: "Booked" }, String(d)));
        } else {
          cellNodes.push(
            domEl(
              "button",
              { type: "button", className: `cal-cell open ${mapView.pickedIso === iso ? "picked" : ""}`.trim(), dataset: { action: "pick-cal-date", iso } },
              String(d)
            )
          );
        }
      }

      sections.push(
        domEl(
          "section",
          { className: "right-tab-box", "aria-label": "Public availability calendar" },
          domEl(
            "div",
            { className: "map-s41" },
            domEl("h3", { className: "map-s42" }, "Availability Calendar"),
            domEl(
              "div",
              { className: "map-s43" },
              domEl("button", { type: "button", className: "map-s44 preset-tag", dataset: { action: "step-cal", dir: "-1" }, "aria-label": "Previous month" }, "<"),
              domEl("strong", { className: "map-s45" }, m.name),
              domEl("button", { type: "button", className: "map-s44 preset-tag", dataset: { action: "step-cal", dir: "1" }, "aria-label": "Next month" }, ">")
            )
          ),
          domEl("div", { className: "cal-grid" }, ...cellNodes),
          domEl(
            "div",
            { className: "map-s46" },
            domEl("span", { className: "map-s47" }, mapView.pickedIso ? `Selected: ${mapView.pickedIso}` : "Click an open white date"),
            domEl("button", { type: "button", className: "map-s48 btn-cedar", dataset: { action: "reserve-date", id: vid } }, "Reserve Selected Date")
          )
        )
      );
    }

    byId("venueRightTabBody").replaceChildren(...sections);
  }

  function setPullUpListOpen(openState) {
    mapView.listOpen = Boolean(openState);
    if (!mapView.listOpen && mapView.dirMode === "vendors") {
      mapView.dirMode = "venues";
    }
    byId("pullUpListSheet").classList.toggle("open", mapView.listOpen);
    document.body.classList.toggle("list-open", mapView.listOpen);
    window.scrollTo(0, 0);
    if (mapView.listOpen) {
      byId("venueRightTab").classList.remove("open");
    }
    renderInlineDomainChipsAndSummary();
    renderMapViewport();
    renderPullUpListCards();
    renderVenueRightTab();

    const targetUrl = buildCleanFilterUrl(activeDomainBasePath(), app.domainQuery ? { q: app.domainQuery } : {}, "");
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, "", targetUrl);
    }
  }

  function renderPullUpListCards() {
    const isVenues = mapView.dirMode !== "vendors";
    byId("sheetVenuesTabBtn").classList.toggle("is-active-sheet-tab", isVenues);
    byId("sheetVendorsTabBtn").classList.toggle("is-active-sheet-tab", !isVenues);

    const allVenuesList = getAvailablePublicAndLiveVenues();
    byId("sheetVenueCount").textContent = String(allVenuesList.length);
    byId("sheetVendorCount").textContent = String((app.filteredProviders || []).length);

    const grid = byId("sheetCardsGrid");
    const w = currentWedding();

    if (isVenues) {
      if (!allVenuesList.length) {
        grid.replaceChildren(
          domEl(
            "article",
            { className: "map-s59" },
            domEl("h3", { className: "map-s60" }, `No venue matches "${app.domainQuery}"`),
            domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "clear-all-filters" } }, "Clear all")
          )
        );
        return;
      }

      grid.replaceChildren(
        ...allVenuesList.map((v, idx) => {
          const vid = safeId(v.id);
          const namesForCat = cat => (v.providers || []).map(getProvider).filter(p => p && p.cat === cat).map(p => p.name).join(", ");
          const saved = Boolean(w && !v.isLivePlace && (w.savedVenues || []).includes(v.id));
          const rosterNode = v.isLivePlace
            ? domEl("div", { className: "map-s61" }, v.addressQuery)
            : domEl(
                "div",
                { className: "map-s61" },
                domEl("div", null, domEl("strong", null, "Traiteur: "), namesForCat("traiteur")),
                domEl("div", null, domEl("strong", null, "Photo: "), namesForCat("photographer")),
                domEl("div", null, domEl("strong", null, "Zaffe: "), namesForCat("zaffe"))
              );

          return domEl(
            "article",
            { className: "venue-card" },
            domEl(
              "figure",
              { className: "venue-illustration-box" },
              domEl("div", { className: "map-s62" }, domEl("span", { className: "map-s63" }, v.region), domEl("span", { className: "pill pill-green" }, v.nextOpen)),
              domEl("img", { src: v.sketch, alt: `${v.name} illustration`, width: "640", height: "400", className: "ink-sketch", loading: idx < 6 ? "eager" : "lazy" })
            ),
            domEl(
              "div",
              { className: "venue-card-body" },
              domEl("div", { className: "map-s64" }, domEl("h3", { className: "map-s13" }, v.name), domEl("strong", { className: "map-s65" }, v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`)),
              domEl("p", { className: "map-s66" }, `${v.setting} · ${v.cap}`),
              rosterNode,
              domEl(
                "div",
                { className: "map-s67" },
                domEl("button", { type: "button", className: "map-s50 btn-cedar", dataset: { action: "inspect-on-map", id: vid } }, "Show on Map"),
                domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region } }, "Message"),
                v.isLivePlace ? null : domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "toggle-save", id: vid } }, saved ? "Saved" : "Save")
              )
            )
          );
        })
      );
      return;
    }

    const list = app.filteredProviders || [];
    const titles = { traiteur: "Traiteur & Gastronomy", photographer: "Photography & Cinema", zaffe: "Zaffe & Folklore" };
    if (!list.length) {
      grid.replaceChildren(
        domEl(
          "article",
          { className: "map-s59" },
          domEl("h3", { className: "map-s60" }, `No vendor matches "${app.domainQuery}"`),
          domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "clear-all-filters" } }, "Clear all")
        )
      );
      return;
    }

    grid.replaceChildren(
      ...list.map(p => {
        const pid = safeId(p.id);
        const estates = app.venues.filter(v => v.providers.includes(p.id)).map(v => v.name).join(", ");
        return domEl(
          "article",
          { className: "vendor-card" },
          domEl("div", { className: "map-s68" }, domEl("span", { className: "map-s69 spaced-caps" }, titles[p.cat] || p.cat), domEl("strong", { className: "map-s70" }, `${formatMoney(p.price)} ${p.unit}`)),
          domEl("h3", { className: "map-s10" }, p.name),
          domEl("p", { className: "map-s71" }, p.bio),
          domEl("p", { className: "map-s72" }, domEl("strong", null, "Contracted at: "), `${estates} · `, domEl("a", { href: buildCleanFilterUrl("/map", { q: p.name }, ""), className: "map-s73" }, "View on Map")),
          domEl(
            "div",
            { className: "map-s74" },
            domEl("button", { type: "button", className: "map-s50 btn-cedar", dataset: { action: "open-provider-chat", id: pid } }, "Message Provider"),
            domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "book-provider", id: pid } }, "Request Booking")
          )
        );
      })
    );
  }

  // =========================================================================
  // 4. IN-PAGE AUTH POPUP, MESSAGING, SHORTLIST, CALENDAR RESERVE & GEOCODING
  // =========================================================================
  let pendingAuthCallback = null;

  function switchAuthPopupMode(mode) {
    const isReg = mode === "register";
    byId("popLoginPanel").hidden = isReg;
    byId("popRegisterPanel").hidden = !isReg;

    const lBtn = byId("popTabLoginBtn");
    const rBtn = byId("popTabRegisterBtn");
    lBtn.setAttribute("aria-selected", String(!isReg));
    rBtn.setAttribute("aria-selected", String(isReg));
    lBtn.classList.toggle("is-active-pop-tab", !isReg);
    rBtn.classList.toggle("is-active-pop-tab", isReg);

    const errEl = byId("popAuthError");
    errEl.hidden = true;
    errEl.textContent = "";
  }

  function showPopupAuthError(msg) {
    const errEl = byId("popAuthError");
    errEl.textContent = msg || "Authentication failed. Please check your details.";
    errEl.hidden = false;
  }

  function openAuthPopupModal(onAuthenticatedCallback, initialMode = "login") {
    pendingAuthCallback = typeof onAuthenticatedCallback === "function" ? onAuthenticatedCallback : null;
    switchAuthPopupMode(initialMode === "register" ? "register" : "login");
    byId("authPopupModal").classList.add("open");
    setTimeout(() => {
      const inp = byId(initialMode === "register" ? "popRegEmail" : "popLoginEmail");
      if (inp) {
        inp.focus();
      }
    }, 20);
  }

  function closeAuthPopupModal(clearPending = true) {
    byId("authPopupModal").classList.remove("open");
    if (clearPending) {
      pendingAuthCallback = null;
    }
  }

  function finishPopupAuthSuccess(coupleData, welcomeMsg) {
    app.signedIn = true;
    app.couple = coupleData;
    const cb = pendingAuthCallback;
    pendingAuthCallback = null;
    closeAuthPopupModal(false);
    syncMapHeader();
    renderMapViewport();
    renderPullUpListCards();
    renderVenueRightTab();
    if (welcomeMsg) {
      toast(welcomeMsg);
    }
    if (typeof cb === "function") {
      cb();
    }
  }

  async function submitPopupAuth(e, btnId, path, payload, makeWelcome, fallbackErr) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = byId(btnId);
    btn.disabled = true;
    try {
      const { data } = await apiPost(path, payload);
      if (data.ok && data.couple) {
        finishPopupAuthSuccess(data.couple, makeWelcome(data.couple));
      } else {
        showPopupAuthError(data.error || fallbackErr);
      }
    } finally {
      btn.disabled = false;
    }
  }

  function syncMapHeader() {
    renderHeaderAccountSlot({
      signOutRedirect: "/map",
      onSignInClick: () => openAuthPopupModal(null, "login")
    });
    const vNav = byId("navBrowseVenuesLink");
    const sNav = byId("navVendorsLink");
    if (vNav && sNav) {
      const onVendors = mapView.listOpen && mapView.dirMode === "vendors";
      vNav.toggleAttribute("aria-current", !onVendors);
      sNav.toggleAttribute("aria-current", onVendors);
      if (!onVendors) {
        vNav.setAttribute("aria-current", "page");
      } else {
        sNav.setAttribute("aria-current", "page");
      }
    }
  }

  async function toggleSaveOnMap(venueId, ensureSavedOnly = false) {
    if (!currentWedding()) {
      openAuthPopupModal(() => toggleSaveOnMap(venueId, true), "login");
      return;
    }
    if (ensureSavedOnly && (currentWedding().savedVenues || []).includes(venueId)) {
      renderVenueRightTab();
      renderPullUpListCards();
      const vObj = app.venues.find(x => x.id === venueId);
      toast(`${vObj ? vObj.name : "Venue"} is in your Dashboard shortlist!`);
      return;
    }
    const { data } = await apiPost("/shortlist/toggle", { venue_code: venueId });
    if (data.ok && data.couple) {
      app.couple = data.couple;
      renderVenueRightTab();
      renderPullUpListCards();
      toast(data.action === "saved" ? `Saved ${data.venueName} to your Dashboard shortlist!` : `Removed ${data.venueName} from shortlist.`);
    }
  }

  async function reserveDateOnRightTab(venueId) {
    if (!currentWedding()) {
      openAuthPopupModal(() => reserveDateOnRightTab(venueId), "login");
      return;
    }
    if (!mapView.pickedIso) {
      toast("Click an open white date on the calendar first.");
      return;
    }
    const { data } = await apiPost("/bookings/venue-date", { venue_code: venueId, iso_date: mapView.pickedIso });
    if (data.ok) {
      app.venues = data.venues;
      syncMapFilteredVenuesFromCatalog();
      app.couple = data.couple;
      const doneIso = mapView.pickedIso;
      mapView.pickedIso = null;
      renderVenueRightTab();
      toast(`Reserved ${doneIso}! View it anytime on your Planning Dashboard.`);
    } else {
      toast(data.error || "Could not reserve date.");
    }
  }

  let activeChatTarget = { code: "", name: "", city: "" };

  function resolveChatTargetMeta(code, explicitName = "", explicitCity = "") {
    const p = getProvider(code);
    if (p) {
      return { code: p.id, name: p.name, city: p.city || "Lebanon" };
    }
    const v = app.venues.find(x => x.id === code) || getMapPointsForRole().find(x => x.id === code && !x.isPrivateCustom);
    if (v) {
      return { code: v.id, name: v.name, city: v.region || "Lebanon" };
    }
    if (explicitName && !String(code).startsWith("cv_")) {
      return { code, name: explicitName, city: explicitCity || "Lebanon" };
    }
    return null;
  }

  function openProviderChatOnMap(provCode, explicitName = "", explicitCity = "") {
    if (!currentWedding()) {
      openAuthPopupModal(() => openProviderChatOnMap(provCode, explicitName, explicitCity), "login");
      return;
    }
    const meta = resolveChatTargetMeta(provCode, explicitName, explicitCity);
    if (!meta) {
      return;
    }
    activeChatTarget = meta;
    byId("provChatTitle").textContent = `${meta.name} · 3a2belkon Thread`;
    renderProviderChatLogOnMap();
    byId("providerChatModal").classList.add("open");
    byId("providerChatInput").focus();
  }

  const closeProviderChatModal = () => byId("providerChatModal").classList.remove("open");

  function renderProviderChatLogOnMap() {
    const w = currentWedding();
    const logEl = byId("provChatLog");
    if (!w) {
      return;
    }
    const msgs = (w.providerMessages || []).filter(m => m.providerCode === activeChatTarget.code);
    if (!msgs.length) {
      logEl.replaceChildren(
        domEl("p", { className: "map-s75" }, "Start your private 3a2belkon conversation with ", domEl("strong", null, activeChatTarget.name), " below. All quotes & Raaboun terms stay inside 3a2belkon.")
      );
      return;
    }
    logEl.replaceChildren(
      ...msgs.map(m => {
        const isCouple = m.sender === "couple";
        return domEl(
          "div",
          { className: `map-chat-bubble ${isCouple ? "map-chat-bubble--me" : "map-chat-bubble--them"}` },
          domEl("div", null, m.body),
          domEl("div", { className: "map-s76" }, `${isCouple ? "You" : m.providerName} · ${m.sentAt}`)
        );
      })
    );
    logEl.scrollTop = logEl.scrollHeight;
  }

  async function submitProviderChatOnMap(e) {
    e.preventDefault();
    if (!currentWedding()) {
      openAuthPopupModal(() => submitProviderChatOnMap(e), "login");
      return;
    }
    const inp = byId("providerChatInput");
    const message = inp.value.trim();
    if (!message || !activeChatTarget.code) {
      return;
    }
    const btn = byId("sendProvMsgBtn");
    btn.disabled = true;
    try {
      const { data } = await apiPost("/messages/provider", {
        provider_code: activeChatTarget.code,
        target_name: activeChatTarget.name,
        target_city: activeChatTarget.city,
        message
      });
      if (data.ok && data.couple) {
        app.couple = data.couple;
        inp.value = "";
        renderProviderChatLogOnMap();
        toast(`Message sent to ${data.providerName} via 3a2belkon!`);
      } else {
        toast(data.error || "Could not send message.");
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function requestVendorFromList(provCode) {
    if (!currentWedding()) {
      openAuthPopupModal(() => requestVendorFromList(provCode), "login");
      return;
    }
    const { data } = await apiPost("/bookings/provider", { provider_code: provCode });
    if (data.ok && data.couple) {
      app.couple = data.couple;
      toast(`Logged booking request for ${data.providerName} on your Dashboard!`);
    }
  }

  let lastAutoLiveCity = null;
  async function autoLoadAvailableVenues() {
    const regToken = (app.parsedDomainTokens || []).find(t => t.kind === "Region");
    const targetCities = regToken ? [regToken.label] : ["Byblos", "Batroun", "Beirut", "Jounieh"];
    const cacheKey = targetCities.join("|");
    if (lastAutoLiveCity === cacheKey && mapView.livePlaces.length > 0) {
      return;
    }
    lastAutoLiveCity = cacheKey;

    try {
      const responses = await Promise.all(
        targetCities.map(async c => {
          try {
            const resp = await fetch(`/api/geoapify/places?city=${encodeParam(c)}&source=osm`, { headers: { Accept: "application/json" } });
            if (!resp.ok) {
              throw new Error(`HTTP ${resp.status}`);
            }
            return await resp.json();
          } catch (_e) {
            return null;
          }
        })
      );
      const seen = new Set();
      const merged = [];
      for (const data of responses) {
        if (data && data.ok && Array.isArray(data.places)) {
          for (const p of data.places) {
            const key = String(p.name || "").trim().toLowerCase();
            if (key && !seen.has(key)) {
              seen.add(key);
              merged.push(p);
            }
          }
        }
      }
      if (merged.length) {
        mapView.livePlaces = merged;
        renderInlineDomainChipsAndSummary();
        renderMapViewport();
        renderPullUpListCards();
      }
    } catch (_err) {
      // Catalog venues remain rendered if live places API is unreachable
    }
  }

  // ---------- Event Listeners (zero inline HTML event handlers) ----------
  byId("domainSearchForm").addEventListener("submit", e => {
    e.preventDefault();
    clearTimeout(typeSearchTimer);
    const typed = byId("domainSearchInput").value.trim();
    closeDomainSuggestions();
    applyDomainQueryLive(compiledQueryFromActiveTokens(typed), false, Boolean(typed));
  });
  byId("mapSearchBoxWrap").addEventListener("click", e => {
    if (!e.target.closest("button") && !e.target.closest(".filter-dropdown-menu")) {
      byId("domainSearchInput").focus();
    }
  });
  byId("domainSearchInput").addEventListener("input", onDomainInputType);
  byId("domainSearchInput").addEventListener("keydown", e => {
    const inp = byId("domainSearchInput");
    if (e.key === "Backspace" && !inp.value && (app.parsedDomainTokens || []).length > 0) {
      e.preventDefault();
      removeDomainChipAtIndex(app.parsedDomainTokens.length - 1);
    }
  });
  byId("clearAllFiltersBtn").addEventListener("click", clearAllDomainRules);

  byId("popupLoginForm").addEventListener("submit", e =>
    submitPopupAuth(
      e,
      "popLoginSubmitBtn",
      "/login",
      { email: byId("popLoginEmail").value.trim(), password: byId("popLoginPassword").value, next: "/map" },
      c => `Welcome back, ${c.couple}!`,
      "Email or password is incorrect."
    )
  );
  byId("popupRegisterForm").addEventListener("submit", e =>
    submitPopupAuth(
      e,
      "popRegSubmitBtn",
      "/signup",
      {
        email: byId("popRegEmail").value.trim(),
        password: byId("popRegPassword").value,
        couple_names: byId("popRegNames").value.trim(),
        wedding_date: byId("popRegDate").value,
        city: byId("popRegCity").value.trim(),
        budget_total: byId("popRegBudget").value,
        currency: "USD",
        next: "/map"
      },
      c => `Mabrouk ${c.couple}! Your account is ready.`,
      "Could not create account."
    )
  );
  byId("providerChatForm").addEventListener("submit", submitProviderChatOnMap);

  const authModal = byId("authPopupModal");
  const chatModal = byId("providerChatModal");
  authModal.addEventListener("click", e => {
    if (e.target === authModal) {
      closeAuthPopupModal();
    }
  });
  chatModal.addEventListener("click", e => {
    if (e.target === chatModal) {
      closeProviderChatModal();
    }
  });

  bindCurrencyButtons(curr => {
    syncMapHeader();
    renderVenueRightTab();
    renderPullUpListCards();
    toast(curr === "LBP" ? `Display currency set to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)` : "Display currency set to US Dollars ($ USD)");
  });

  document.addEventListener("click", e => {
    const pillBtn = e.target.closest(".filter-pill-btn[data-filter-key]");
    if (pillBtn) {
      e.stopPropagation();
      openFilterDropdown(pillBtn.dataset.filterKey, pillBtn);
      return;
    }
    if (!e.target.closest("#filterBarAnchor")) {
      closeDomainSuggestions();
    }

    const target = e.target.closest("[data-action]");
    if (!target) {
      return;
    }
    const { action, id = "" } = target.dataset;
    if (action === "add-domain-value") {
      byId("domainSearchInput").value = "";
      closeDomainSuggestions();
      applyDomainQueryLive(compiledQueryFromActiveTokens(target.dataset.expr || ""), false, false);
    } else if (action === "remove-domain-chip") {
      removeDomainChipAtIndex(Number(target.dataset.idx));
    } else if (action === "close-domain-popover") {
      closeDomainSuggestions();
    } else if (action === "clear-all-filters") {
      clearAllDomainRules();
    } else if (action === "toggle-map-type") {
      mapView.mapType = mapView.mapType === "m" ? "k" : "m";
      byId("gmapTypeBtn").textContent = mapView.mapType === "m" ? "Satellite" : "Roadmap";
      renderMapViewport();
    } else if (action === "reset-map-view") {
      mapView.centerLat = 34.0550;
      mapView.centerLon = 35.6100;
      mapView.zoom = 10;
      renderMapViewport();
    } else if (action === "step-map-zoom") {
      mapView.zoom = clampZoom(mapView.zoom + (Number(target.dataset.delta) || 0));
      renderMapViewport();
    } else if (action === "close-right-tab") {
      closeVenueRightTab();
    } else if (action === "open-pullup-list") {
      setPullUpListOpen(true);
    } else if (action === "close-pullup-list") {
      setPullUpListOpen(false);
    } else if (action === "switch-dir-mode") {
      mapView.dirMode = target.dataset.mode === "vendors" ? "vendors" : "venues";
      closeDomainSuggestions();
      applyDomainQueryLive(app.domainQuery, false, true);
    } else if (action === "close-auth-popup") {
      closeAuthPopupModal();
    } else if (action === "switch-popup-mode") {
      switchAuthPopupMode(target.dataset.mode || "login");
    } else if (action === "close-provider-chat") {
      closeProviderChatModal();
    } else if (action === "click-pin") {
      selectVenueAndOpenRightTab(id, false);
    } else if (action === "inspect-on-map" || action === "zoom-selected") {
      selectVenueAndOpenRightTab(id, true);
    } else if (action === "toggle-save") {
      toggleSaveOnMap(id);
    } else if (action === "step-cal") {
      mapView.calMonthIdx = Math.max(0, Math.min(months.length - 1, mapView.calMonthIdx + (Number(target.dataset.dir) || 0)));
      mapView.pickedIso = null;
      renderVenueRightTab();
    } else if (action === "pick-cal-date") {
      mapView.pickedIso = target.dataset.iso || null;
      renderVenueRightTab();
    } else if (action === "reserve-date") {
      reserveDateOnRightTab(id);
    } else if (action === "book-provider") {
      requestVendorFromList(id);
    } else if (action === "open-provider-chat") {
      openProviderChatOnMap(id, target.dataset.name || "", target.dataset.city || "");
    }
  });

  window.addEventListener("popstate", () => window.location.reload());
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      if (authModal.classList.contains("open")) {
        closeAuthPopupModal();
      } else if (chatModal.classList.contains("open")) {
        closeProviderChatModal();
      } else {
        closeDomainSuggestions();
        if (mapView.listOpen) {
          setPullUpListOpen(false);
        } else {
          closeVenueRightTab();
        }
      }
    }
  });
  window.addEventListener("resize", () => renderMapViewport());

  renderInlineDomainChipsAndSummary();
  syncMapHeader();
  initSlippyMapInteractions();

  const requestedVenue = new URLSearchParams(window.location.search).get("venue");
  if (requestedVenue) {
    const hit = getMapPointsForRole().find(v => v.id === requestedVenue);
    if (hit) {
      mapView.selectedVenueId = hit.id;
      if (hasCoords(hit)) {
        mapView.centerLat = Number(hit.lat);
        mapView.centerLon = Number(hit.lon);
        mapView.zoom = 13;
      }
    }
  } else if ((app.filteredVenues || []).length > 0 && (app.filteredVenues || []).length < app.venues.length) {
    const firstHit = app.filteredVenues.find(hasCoords);
    if (firstHit) {
      mapView.centerLat = Number(firstHit.lat);
      mapView.centerLon = Number(firstHit.lon);
      mapView.zoom = 11;
    }
  }

  byId("pullUpListSheet").classList.toggle("open", mapView.listOpen);
  document.body.classList.toggle("list-open", mapView.listOpen);
  renderMapViewport();
  renderPullUpListCards();
  renderVenueRightTab();
  autoLoadAvailableVenues();
})();
