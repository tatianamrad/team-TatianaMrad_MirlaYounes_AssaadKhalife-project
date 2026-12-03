/*
 * static/js/map.js -- Interactive Lebanon slippy map, chained domain filter bar,
 * venue calendar, pull-up directory list, and in-page auth/messaging modals
 * (strict ES6, addEventListener, zero innerHTML).
 */
(() => {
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

  const filterState = {
    activeKey: null
  };

  // =========================================================================
  // 1. DROPDOWN FILTER BAR & CHIPS
  // =========================================================================
  function activeDomainBasePath() {
    if (mapView.listOpen) {
      return mapView.dirMode === "vendors" ? "/services" : "/venues";
    }
    return "/map";
  }

  function getFilterGroups() {
    return [
      {
        key: "region",
        label: "Region",
        title: "Region / District",
        kind: "Region",
        values: ["Keserwan", "Byblos", "Batroun", "Beirut", "Mount Lebanon"].map(r => ({ label: r, expr: r }))
      },
      {
        key: "capacity",
        label: "Guests",
        title: "Guest Capacity",
        kind: "Capacity",
        values: ["200 guests", "300 guests", "400 guests", "500 guests"].map(g => ({ label: g, expr: g }))
      },
      {
        key: "price",
        label: "Budget",
        title: "Max Venue Price",
        kind: "Max Price",
        values: [
          { label: "≤ $8,000", expr: "under $8000" },
          { label: "≤ $9,000", expr: "under $9000" },
          { label: "≤ $10,000", expr: "under $10000" },
          { label: "≤ $12,000", expr: "under $12000" }
        ]
      },
      {
        key: "month",
        label: "Date",
        title: "Open Month (2027)",
        kind: "Open Date",
        values: [
          { label: "Open in July 2027", expr: "July" },
          { label: "Open in August 2027", expr: "August" },
          { label: "Open in September 2027", expr: "September" }
        ]
      },
      {
        key: "traiteur",
        label: "Traiteur",
        title: "Contracted Traiteur",
        kind: "Traiteur",
        values: app.providers.filter(p => p.cat === "traiteur").map(p => ({ label: p.name, expr: p.name }))
      },
      {
        key: "photographer",
        label: "Photographer",
        title: "Contracted Photographer",
        kind: "Photographer",
        values: app.providers.filter(p => p.cat === "photographer").map(p => ({ label: p.name, expr: p.name }))
      },
      {
        key: "zaffe",
        label: "Zaffe",
        title: "Contracted Zaffe",
        kind: "Zaffe",
        values: app.providers.filter(p => p.cat === "zaffe").map(p => ({ label: p.name, expr: p.name }))
      }
    ];
  }

  function compiledQueryFromActiveTokens(extraText) {
    const parts = (app.parsedDomainTokens || []).map(t => t.canonicalExpr || t.label);
    if (extraText && String(extraText).trim()) {
      parts.push(String(extraText).trim());
    }
    return parts.join(" ").trim();
  }

  function focusDomainInput(e) {
    if (e.target.closest("button") || e.target.closest(".filter-dropdown-menu")) {
      return;
    }
    document.getElementById("domainSearchInput").focus();
  }

  function syncFilterButtonStates() {
    const tokens = app.parsedDomainTokens || [];
    const activeKinds = new Set(tokens.map(t => t.kind));
    const groupByKey = Object.fromEntries(getFilterGroups().map(g => [g.key, g]));

    document.querySelectorAll(".filter-pill-btn[data-filter-key]").forEach(btn => {
      const key = btn.getAttribute("data-filter-key");
      const grp = groupByKey[key];
      const isOpen = filterState.activeKey === key;
      const hasVal = grp && activeKinds.has(grp.kind);
      btn.setAttribute("aria-expanded", String(isOpen));
      btn.classList.toggle("has-selection", Boolean(hasVal));
    });
  }

  function renderInlineDomainChipsAndSummary() {
    const chipsEl = document.getElementById("inlineDomainChips");
    const barEl = document.getElementById("activeFiltersBar");
    const inp = document.getElementById("domainSearchInput");
    const tokens = app.parsedDomainTokens || [];
    const typed = inp ? inp.value.trim() : "";

    chipsEl.replaceChildren(
      ...tokens.map((t, idx) =>
        domEl(
          "span",
          { className: "filter-chip" },
          domEl("span", null, `${t.kind}: ${t.label}`),
          domEl(
            "button",
            {
              type: "button",
              className: "chip-remove-btn",
              dataset: { action: "remove-domain-chip", idx },
              "aria-label": `Remove ${t.label} filter`
            },
            "✕"
          )
        )
      )
    );

    barEl.classList.toggle("has-items", tokens.length > 0 || Boolean(typed));

    document.getElementById("compiledDomainQueryInput").value = app.domainQuery || "";
    document.getElementById("domainSearchForm").setAttribute("action", activeDomainBasePath());

    syncFilterButtonStates();

    const summaryEl = document.getElementById("domainMatchSummary");
    if (mapView.dirMode === "vendors") {
      const cnt = (app.filteredProviders || []).length;
      summaryEl.textContent = `${cnt} ${cnt === 1 ? "vendor" : "vendors"}`;
    } else {
      const cnt = getAvailablePublicAndLiveVenues().length;
      summaryEl.textContent = `${cnt} ${cnt === 1 ? "venue" : "venues"}`;
    }
  }

  function positionFilterDropdown(btnEl) {
    const menu = document.getElementById("domainSuggestPopover");
    const anchor = document.getElementById("filterBarAnchor");
    if (!btnEl || !anchor || !menu) {
      return;
    }
    const anchorRect = anchor.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const leftOffset = Math.max(0, btnRect.left - anchorRect.left);
    menu.style.setProperty("--pop-left", `${leftOffset}px`);
  }

  function openFilterDropdown(key, btnEl) {
    if (filterState.activeKey === key) {
      closeDomainSuggestions();
      return;
    }
    filterState.activeKey = key;
    renderDomainSuggestions();
    const menu = document.getElementById("domainSuggestPopover");
    menu.classList.add("open");
    positionFilterDropdown(btnEl);
    syncFilterButtonStates();
  }

  function closeDomainSuggestions() {
    filterState.activeKey = null;
    const menu = document.getElementById("domainSuggestPopover");
    if (menu) {
      menu.classList.remove("open");
    }
    syncFilterButtonStates();
  }

  let typeSearchTimer = null;

  function onDomainInputType() {
    filterState.activeKey = null;
    closeDomainSuggestions();
    renderInlineDomainChipsAndSummary();
    clearTimeout(typeSearchTimer);
    typeSearchTimer = setTimeout(() => {
      const typed = document.getElementById("domainSearchInput").value.trim();
      const nextQ = compiledQueryFromActiveTokens(typed);
      applyDomainQueryLive(nextQ, false, true);
    }, 180);
  }

  function onDomainInputKeydown(e) {
    const inp = document.getElementById("domainSearchInput");
    if (e.key === "Backspace" && !inp.value && (app.parsedDomainTokens || []).length > 0) {
      e.preventDefault();
      removeDomainChipAtIndex(app.parsedDomainTokens.length - 1);
    }
  }

  function isExprAlreadySelected(expr, label) {
    const lowerE = String(expr || "").toLowerCase();
    const lowerL = String(label || "").toLowerCase();
    return (app.parsedDomainTokens || []).some(
      t =>
        String(t.canonicalExpr || "").toLowerCase() === lowerE ||
        String(t.label || "").toLowerCase() === lowerL
    );
  }

  function renderDomainSuggestions() {
    const box = document.getElementById("domainSuggestPopover");
    if (!filterState.activeKey) {
      box.replaceChildren();
      return;
    }
    const group = getFilterGroups().find(g => g.key === filterState.activeKey);
    if (!group) {
      box.replaceChildren();
      return;
    }

    const available = group.values.filter(v => !isExprAlreadySelected(v.expr, v.label));
    const optionsList = available.length > 0
      ? available.map(v =>
          domEl(
            "button",
            {
              type: "button",
              className: "filter-option-btn",
              dataset: { action: "add-domain-value", expr: v.expr, label: v.label }
            },
            v.label
          )
        )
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
    const base = activeDomainBasePath();
    const targetUrl = buildCleanFilterUrl(base, cleanQ ? { q: cleanQ } : {}, "");

    try {
      const resp = await fetch(targetUrl, { headers: { Accept: "application/json" } });
      if (!resp.ok) {
        throw new Error(`Filter request failed (${resp.status})`);
      }
      const data = await resp.json();
      if (data && data.ok) {
        app.domainQuery = data.domainQuery || "";
        app.parsedDomainTokens = Array.isArray(data.parsedDomainTokens) ? data.parsedDomainTokens : [];
        app.filteredVenues = Array.isArray(data.filteredVenues) ? data.filteredVenues : app.filteredVenues;
        app.filteredProviders = Array.isArray(data.filteredProviders) ? data.filteredProviders : app.filteredProviders;

        if (!preserveInputText && Array.isArray(data.parsedDomainTokens)) {
          const inp = document.getElementById("domainSearchInput");
          if (inp && cleanQ === "") {
            inp.value = "";
          }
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
          document.getElementById("domainSuggestPopover").classList.add("open");
        }
      }
    } catch (_err) {
      toast("Could not refresh venue filters. Please check your connection.");
    }
  }

  async function addValueToDomainAndSuggestAgain(expr) {
    const inp = document.getElementById("domainSearchInput");
    if (inp) {
      inp.value = "";
    }
    closeDomainSuggestions();
    const nextQ = compiledQueryFromActiveTokens(expr);
    await applyDomainQueryLive(nextQ, false, false);
  }

  async function removeDomainChipAtIndex(idx) {
    const tokens = app.parsedDomainTokens || [];
    if (idx < 0 || idx >= tokens.length) {
      return;
    }
    const inp = document.getElementById("domainSearchInput");
    const extra = inp ? inp.value.trim() : "";
    const remaining = tokens.filter((_, i) => i !== idx).map(t => t.canonicalExpr || t.label);
    if (extra) {
      remaining.push(extra);
    }
    await applyDomainQueryLive(remaining.join(" "), false, Boolean(extra));
  }

  async function clearAllDomainRules() {
    clearTimeout(typeSearchTimer);
    const inp = document.getElementById("domainSearchInput");
    if (inp) {
      inp.value = "";
    }
    closeDomainSuggestions();
    await applyDomainQueryLive("", false, false);
  }

  async function submitDomainSearch(e) {
    if (e && e.preventDefault) {
      e.preventDefault();
    }
    clearTimeout(typeSearchTimer);
    const inp = document.getElementById("domainSearchInput");
    const typed = inp ? inp.value.trim() : "";
    closeDomainSuggestions();
    const nextQ = compiledQueryFromActiveTokens(typed);
    await applyDomainQueryLive(nextQ, false, Boolean(typed));
  }

  async function switchListDirectoryMode(newMode) {
    mapView.dirMode = newMode === "vendors" ? "vendors" : "venues";
    closeDomainSuggestions();
    await applyDomainQueryLive(app.domainQuery, false, true);
  }

  // =========================================================================
  // 2. SLIPPY TILE MAP
  // =========================================================================
  const tileDomCache = new Map();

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

  function clampLebanonBounds(lat, lon) {
    return {
      lat: Math.max(32.85, Math.min(35.05, lat)),
      lon: Math.max(34.55, Math.min(37.05, lon))
    };
  }

  function buildTileUrl(mapType, z, tx, ty) {
    const maxTile = Math.pow(2, z);
    const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
    if (mapType === "k") {
      return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`;
    }
    return `https://tile.openstreetmap.org/${z}/${wrappedX}/${ty}.png`;
  }

  function renderSlippyTiles() {
    const layer = document.getElementById("slippyTilesLayer");
    const stage = document.querySelector(".fullmap-stage");
    const w = stage.clientWidth || window.innerWidth || 1280;
    const h = stage.clientHeight || 700;
    const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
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
          img = document.createElement("img");
          img.className = "slippy-tile";
          img.alt = "";
          img.width = 256;
          img.height = 256;
          img.decoding = "async";
          img.draggable = false;
          img.referrerPolicy = "strict-origin-when-cross-origin";
          const primarySrc = buildTileUrl(mapView.mapType, z, tx, ty);
          const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
          img.addEventListener("error", () => {
            if (!img.dataset.fallback) {
              img.dataset.fallback = "1";
              img.src = mapView.mapType === "k"
                ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`
                : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${ty}/${wrappedX}`;
            }
          });
          img.src = primarySrc;
          layer.appendChild(img);
          tileDomCache.set(key, img);
        }
        const screenX = Math.round(tx * 256 - topLeftX);
        const screenY = Math.round(ty * 256 - topLeftY);
        img.style.setProperty("--tx", `${screenX}px`);
        img.style.setProperty("--ty", `${screenY}px`);
      }
    }

    for (const [key, img] of tileDomCache.entries()) {
      if (!neededKeys.has(key)) {
        img.remove();
        tileDomCache.delete(key);
      }
    }
  }

  function initSlippyMapInteractions() {
    const surf = document.getElementById("slippyInteractSurface");
    const stage = document.querySelector(".fullmap-stage");
    let dragState = null;
    let wheelCooldown = 0;

    surf.addEventListener("pointerdown", e => {
      if (e.button !== 0 && e.pointerType === "mouse") {
        return;
      }
      const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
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
      const rawGeo = unprojectWebMercator(
        dragState.startCenterPx.x - dx,
        dragState.startCenterPx.y - dy,
        dragState.z
      );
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
      if (!e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const step = e.deltaMode === 1 ? 16 : 1;
        const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
        const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
        const moved = unprojectWebMercator(centerPx.x + e.deltaX * step, centerPx.y + e.deltaY * step, z);
        const clamped = clampLebanonBounds(moved.lat, moved.lon);
        mapView.centerLat = clamped.lat;
        mapView.centerLon = clamped.lon;
        renderMapViewport();
        return;
      }
      e.preventDefault();
      const now = performance.now();
      if (now - wheelCooldown < 90) {
        return;
      }
      wheelCooldown = now;

      const oldZ = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
      const dir = e.deltaY < 0 ? 1 : -1;
      const newZ = Math.max(8, Math.min(17, oldZ + dir));
      if (newZ === oldZ) {
        return;
      }

      const rect = stage.getBoundingClientRect();
      const offsetX = e.clientX - rect.left - rect.width / 2;
      const offsetY = e.clientY - rect.top - rect.height / 2;

      const oldCenterPx = projectWebMercator(mapView.centerLat, mapView.centerLon, oldZ);
      const cursorGeo = unprojectWebMercator(oldCenterPx.x + offsetX, oldCenterPx.y + offsetY, oldZ);
      const newCursorPx = projectWebMercator(cursorGeo.lat, cursorGeo.lon, newZ);
      const nextCenter = unprojectWebMercator(newCursorPx.x - offsetX, newCursorPx.y - offsetY, newZ);
      const clamped = clampLebanonBounds(nextCenter.lat, nextCenter.lon);

      mapView.zoom = newZ;
      mapView.centerLat = clamped.lat;
      mapView.centerLon = clamped.lon;
      renderMapViewport();
    }, { passive: false });

    surf.addEventListener("dblclick", e => {
      const oldZ = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
      const newZ = Math.min(17, oldZ + 1);
      if (newZ === oldZ) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      const offsetX = e.clientX - rect.left - rect.width / 2;
      const offsetY = e.clientY - rect.top - rect.height / 2;
      const oldCenterPx = projectWebMercator(mapView.centerLat, mapView.centerLon, oldZ);
      const clickedGeo = unprojectWebMercator(oldCenterPx.x + offsetX, oldCenterPx.y + offsetY, oldZ);
      const clamped = clampLebanonBounds(clickedGeo.lat, clickedGeo.lon);
      mapView.zoom = newZ;
      mapView.centerLat = clamped.lat;
      mapView.centerLon = clamped.lon;
      renderMapViewport();
    });
  }

  function stepMapZoom(delta) {
    mapView.zoom = Math.max(8, Math.min(17, Math.round(mapView.zoom) + delta));
    renderMapViewport();
  }

  function resetLebanonOverview() {
    mapView.centerLat = 34.0550;
    mapView.centerLon = 35.6100;
    mapView.zoom = 10;
    renderMapViewport();
  }

  function toggleMapType() {
    mapView.mapType = mapView.mapType === "m" ? "k" : "m";
    document.getElementById("gmapTypeBtn").textContent = mapView.mapType === "m" ? "Satellite" : "Roadmap";
    renderMapViewport();
  }

  function renderMapViewport() {
    renderSlippyTiles();
    renderMapPins();
  }

  // =========================================================================
  // 3. PINS, RIGHT RELATED-INFO TAB & PULL-UP LIST
  // =========================================================================
  function syncMapFilteredVenuesFromCatalog() {
    const byId = new Map(app.venues.map(v => [v.id, v]));
    app.filteredVenues = (app.filteredVenues || []).map(fv => byId.get(fv.id) || fv);
  }

  function getFilteredLiveVenues() {
    const catalogNames = new Set((app.venues || []).map(v => String(v.name || "").trim().toLowerCase()));
    const tokens = app.parsedDomainTokens || [];
    const inp = document.getElementById("domainSearchInput");
    const typedText = inp ? inp.value.trim().toLowerCase() : "";

    const hasCatalogOnlyRule = tokens.some(t =>
      ["Traiteur", "Photographer", "Zaffe", "Capacity", "Max Price", "Open Date", "Setting"].includes(t.kind)
    );
    if (hasCatalogOnlyRule) {
      return [];
    }

    const regTokens = tokens.filter(t => t.kind === "Region").map(t => t.label.toLowerCase());
    const kwTokens = tokens.filter(t => t.kind === "Keyword").map(t => t.label.toLowerCase());

    return (mapView.livePlaces || [])
      .filter(p => p && p.name && !catalogNames.has(String(p.name).trim().toLowerCase()))
      .map((p, idx) => {
        const slug = safeId(String(p.name || "").toLowerCase()).slice(0, 22) || String(idx);
        return {
          id: `gp_${slug}_${idx}`,
          name: p.name,
          region: p.city || "Lebanon",
          addressQuery: p.formatted || p.name,
          setting: "Lebanese Wedding Venue",
          cap: "Not listed",
          usd: 0,
          nextOpen: "Not on 3a2belkon yet",
          lat: p.lat,
          lon: p.lon,
          sketch: "/static/assets/hero_lebanese_estate.webp",
          providers: [],
          booked: [],
          isPrivateCustom: false,
          isLivePlace: true
        };
      })
      .filter(item => {
        const hay = `${item.name} ${item.region} ${item.addressQuery}`.toLowerCase();
        if (regTokens.length && !regTokens.some(r => hay.includes(r))) {
          return false;
        }
        if (kwTokens.length && !kwTokens.every(k => hay.includes(k))) {
          return false;
        }
        if (typedText && !hay.includes(typedText)) {
          return false;
        }
        return true;
      });
  }

  function getAvailablePublicAndLiveVenues() {
    const inp = document.getElementById("domainSearchInput");
    const typedText = inp ? inp.value.trim().toLowerCase() : "";
    const publicList = (app.filteredVenues || [])
      .filter(v => {
        if (!typedText) {
          return true;
        }
        const hay = `${v.name || ""} ${v.region || ""} ${v.setting || ""} ${v.addressQuery || ""}`.toLowerCase();
        return hay.includes(typedText);
      })
      .map(v => ({ ...v, isPrivateCustom: false, isLivePlace: false }));
    return [...publicList, ...getFilteredLiveVenues()];
  }

  function getMapPointsForRole() {
    const baseList = getAvailablePublicAndLiveVenues();
    const w = currentWedding();
    if (!w) {
      return baseList;
    }

    const inp = document.getElementById("domainSearchInput");
    const typedText = inp ? inp.value.trim().toLowerCase() : "";
    const q = (app.domainQuery || typedText || "").toLowerCase();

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
    const pts = getMapPointsForRole();
    const target = pts.find(v => v.id === id);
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
    centerPinBesidePanel(target);
    renderMapViewport();
    renderVenueRightTab();
  }

  function centerPinBesidePanel(venue) {
    if (!hasCoords(venue)) {
      return;
    }
    const stage = document.querySelector(".fullmap-stage");
    const panel = document.getElementById("venueRightTab");
    const panelWidth = stage.clientWidth >= 700 ? panel.offsetWidth : 0;
    const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
    const pin = projectWebMercator(Number(venue.lat), Number(venue.lon), z);
    const center = unprojectWebMercator(pin.x + panelWidth / 2, pin.y, z);
    const clamped = clampLebanonBounds(center.lat, center.lon);
    mapView.centerLat = clamped.lat;
    mapView.centerLon = clamped.lon;
  }

  function closeVenueRightTab() {
    mapView.selectedVenueId = null;
    mapView.pickedIso = null;
    document.getElementById("venueRightTab").classList.remove("open");
    renderMapPins();
  }

  function createPinSvg(fillCol) {
    return svgEl(
      "svg",
      { width: "26", height: "34", viewBox: "0 0 28 36", "aria-hidden": "true" },
      svgEl("path", {
        d: "M14 1C6.8 1 1 6.8 1 14C1 23.6 14 35 14 35C14 35 27 23.6 27 14C27 6.8 21.2 1 14 1Z",
        fill: fillCol,
        stroke: "#FFFFFF",
        "stroke-width": "2"
      }),
      svgEl("circle", { cx: "14", cy: "13.5", r: "4.8", fill: "#FFFFFF" })
    );
  }

  function renderMapPins() {
    const list = getMapPointsForRole();
    const plottedList = list.filter(hasCoords);
    const stage = document.querySelector(".fullmap-stage");
    const w = stage.clientWidth || window.innerWidth || 1280;
    const h = stage.clientHeight || 700;
    const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));

    const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
    const placedPins = [];
    const sortedPlotted = [...plottedList].sort((a, b) => b.lat - a.lat);

    const pinNodes = [];
    for (const v of sortedPlotted) {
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
      const fillCol = isSel
        ? "#8A4A52"
        : (v.isPrivateCustom ? "#D9A84E" : (v.isLivePlace ? "#86AE84" : "#D17F8C"));
      const nameAbovePin = v.isPrivateCustom ? `Private: ${v.name}` : v.name;

      const labelNode = domEl(
        "span",
        {
          className: labelShiftX ? "gmap-marker-label gmap-marker-label--shifted" : "gmap-marker-label",
          cssVars: labelShiftX ? { "--shift-x": `${labelShiftX}px` } : null
        },
        nameAbovePin
      );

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
          labelNode,
          createPinSvg(fillCol)
        )
      );
    }

    document.getElementById("gmapPinsLayer").replaceChildren(...pinNodes);

    const pubCount = getAvailablePublicAndLiveVenues().length;
    const pullBtn = document.getElementById("pullUpBottomBtn");
    pullBtn.hidden = mapView.listOpen;
    pullBtn.textContent = `View Venues in List (${pubCount})`;
    pullBtn.setAttribute("aria-expanded", String(mapView.listOpen));
  }

  function renderVenueRightTab() {
    const tabEl = document.getElementById("venueRightTab");
    if (!mapView.selectedVenueId || mapView.listOpen) {
      tabEl.classList.remove("open");
      return;
    }
    const list = getMapPointsForRole();
    const v = list.find(x => x.id === mapView.selectedVenueId);
    if (!v) {
      tabEl.classList.remove("open");
      return;
    }

    tabEl.classList.add("open");
    document.getElementById("rtRegionSetting").textContent = `${v.region} · ${v.setting}`;
    document.getElementById("rtVenueName").textContent = v.name;

    const w = currentWedding();
    const vid = safeId(v.id);
    const saved = w && !v.isPrivateCustom && !v.isLivePlace ? (w.savedVenues || []).includes(v.id) : false;
    const saveLabel = saved ? "Saved in Shortlist" : "Save to Shortlist";

    const sections = [];

    if (v.sketch) {
      sections.push(
        domEl(
          "figure",
          { className: "right-tab-sketch" },
          domEl("img", {
            src: v.sketch,
            alt: `${v.name} architectural illustration`,
            width: "640",
            height: "400",
            className: "ink-sketch"
          })
        )
      );
    }

    const priceText = v.isPrivateCustom
      ? "Custom Venue (Added by You)"
      : (v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`);

    const actionNodes = [
      domEl("button", { type: "button", className: "map-s58 btn-cedar", dataset: { action: "zoom-selected", id: vid } }, "Zoom In")
    ];
    if (v.isPrivateCustom) {
      actionNodes.push(
        domEl("span", { className: "map-s49 pill pill-amber" }, "Custom property added by you · No platform messaging"),
        domEl("a", { href: "/dashboard?tab=shortlist", className: "map-s50 btn-cedar" }, "Manage in Dashboard")
      );
    } else if (v.isLivePlace) {
      actionNodes.push(
        domEl(
          "button",
          {
            type: "button",
            className: "map-s51 btn-cedar",
            dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region }
          },
          "Message Venue"
        )
      );
    } else {
      actionNodes.push(
        domEl(
          "button",
          {
            type: "button",
            className: "map-s52 btn-ghost",
            dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region }
          },
          "Message Venue"
        ),
        domEl(
          "button",
          {
            type: "button",
            className: "map-s51 btn-ghost",
            dataset: { action: "toggle-save", id: vid }
          },
          saveLabel
        )
      );
    }

    sections.push(
      domEl(
        "section",
        { className: "right-tab-box", "aria-label": "Estate summary" },
        domEl(
          "div",
          { className: "map-s53" },
          domEl("strong", { className: "map-s54" }, priceText),
          domEl("span", { className: "pill pill-green" }, v.nextOpen || "Available")
        ),
        domEl("p", { className: "map-s55" }, domEl("strong", null, "Capacity: "), v.cap),
        domEl("p", { className: "map-s56" }, domEl("strong", null, "Location: "), v.addressQuery),
        v.isLivePlace
          ? domEl(
              "p",
              { className: "map-online-note" },
              "We found this place online. It isn't a 3a2belkon venue yet, so it has no availability calendar, vendor list or prices here."
            )
          : null,
        domEl("div", { className: "map-s57" }, ...actionNodes)
      )
    );

    if (!v.isPrivateCustom && !v.isLivePlace) {
      const rosterLis = (v.providers || [])
        .map(pid => getProvider(pid))
        .filter(Boolean)
        .map(p =>
          domEl(
            "li",
            { className: "map-s35" },
            domEl(
              "div",
              null,
              domEl("strong", null, p.name),
              domEl("div", { className: "map-s36" }, `${p.cat} · ${formatMoney(p.price)} ${p.unit}`)
            ),
            domEl(
              "div",
              { className: "map-s37" },
              domEl(
                "button",
                {
                  type: "button",
                  className: "map-s38 preset-tag",
                  dataset: { action: "add-domain-value", expr: p.name, label: p.name },
                  title: "Add this vendor as a filter"
                },
                "+ Filter"
              ),
              domEl(
                "button",
                {
                  type: "button",
                  className: "map-s39 preset-tag",
                  dataset: { action: "open-provider-chat", id: safeId(p.id) }
                },
                "Message"
              )
            )
          )
        );

      sections.push(
        domEl(
          "section",
          { className: "right-tab-box", "aria-label": "Contracted vendors" },
          domEl("h3", { className: "map-s40" }, "Contracted Vendors (Liste Agréée)"),
          domEl("ul", null, ...rosterLis)
        )
      );

      const m = months[mapView.calMonthIdx];
      const cellNodes = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d =>
        domEl("div", { className: "cal-dow" }, d)
      );
      for (let i = 0; i < m.pad; i += 1) {
        cellNodes.push(domEl("div", { className: "cal-cell blank", "aria-hidden": "true" }));
      }
      for (let d = 1; d <= m.days; d += 1) {
        const iso = `${m.y}-${String(m.m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        if ((v.booked || []).includes(iso)) {
          cellNodes.push(domEl("div", { className: "cal-cell booked", title: "Booked" }, String(d)));
        } else {
          const picked = mapView.pickedIso === iso ? "picked" : "";
          cellNodes.push(
            domEl(
              "button",
              {
                type: "button",
                className: `cal-cell open ${picked}`.trim(),
                dataset: { action: "pick-cal-date", iso }
              },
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
            domEl(
              "button",
              { type: "button", className: "map-s48 btn-cedar", dataset: { action: "reserve-date", id: vid } },
              "Reserve Selected Date"
            )
          )
        )
      );
    }

    document.getElementById("venueRightTabBody").replaceChildren(...sections);
  }

  function setPullUpListOpen(openState) {
    mapView.listOpen = Boolean(openState);
    if (!mapView.listOpen && mapView.dirMode === "vendors") {
      mapView.dirMode = "venues";
    }
    document.getElementById("pullUpListSheet").classList.toggle("open", mapView.listOpen);
    document.body.classList.toggle("list-open", mapView.listOpen);
    window.scrollTo(0, 0);
    if (mapView.listOpen) {
      document.getElementById("venueRightTab").classList.remove("open");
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
    document.getElementById("sheetVenuesTabBtn").classList.toggle("is-active-sheet-tab", isVenues);
    document.getElementById("sheetVendorsTabBtn").classList.toggle("is-active-sheet-tab", !isVenues);

    const allVenuesList = getAvailablePublicAndLiveVenues();
    document.getElementById("sheetVenueCount").textContent = String(allVenuesList.length);
    document.getElementById("sheetVendorCount").textContent = String((app.filteredProviders || []).length);

    const grid = document.getElementById("sheetCardsGrid");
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
          const trs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "traiteur").map(p => p.name).join(", ");
          const phs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "photographer").map(p => p.name).join(", ");
          const zfs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "zaffe").map(p => p.name).join(", ");
          const saved = w && !v.isLivePlace ? (w.savedVenues || []).includes(v.id) : false;
          const saveLabel = saved ? "Saved" : "Save";
          const priceBadge = v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`;

          const rosterNode = v.isLivePlace
            ? domEl("div", { className: "map-s61" }, v.addressQuery)
            : domEl(
                "div",
                { className: "map-s61" },
                domEl("div", null, domEl("strong", null, "Traiteur: "), trs),
                domEl("div", null, domEl("strong", null, "Photo: "), phs),
                domEl("div", null, domEl("strong", null, "Zaffe: "), zfs)
              );

          return domEl(
            "article",
            { className: "venue-card" },
            domEl(
              "figure",
              { className: "venue-illustration-box" },
              domEl(
                "div",
                { className: "map-s62" },
                domEl("span", { className: "map-s63" }, v.region),
                domEl("span", { className: "pill pill-green" }, v.nextOpen)
              ),
              domEl("img", {
                src: v.sketch,
                alt: `${v.name} illustration`,
                width: "640",
                height: "400",
                className: "ink-sketch",
                loading: idx < 6 ? "eager" : "lazy"
              })
            ),
            domEl(
              "div",
              { className: "venue-card-body" },
              domEl(
                "div",
                { className: "map-s64" },
                domEl("h3", { className: "map-s13" }, v.name),
                domEl("strong", { className: "map-s65" }, priceBadge)
              ),
              domEl("p", { className: "map-s66" }, `${v.setting} · ${v.cap}`),
              rosterNode,
              domEl(
                "div",
                { className: "map-s67" },
                domEl("button", { type: "button", className: "map-s50 btn-cedar", dataset: { action: "inspect-on-map", id: vid } }, "Show on Map"),
                domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "open-provider-chat", id: vid, name: v.name, city: v.region } }, "Message"),
                v.isLivePlace
                  ? null
                  : domEl("button", { type: "button", className: "btn-ghost", dataset: { action: "toggle-save", id: vid } }, saveLabel)
              )
            )
          );
        })
      );
    } else {
      const list = app.filteredProviders || [];
      const titles = {
        traiteur: "Traiteur & Gastronomy",
        photographer: "Photography & Cinema",
        zaffe: "Zaffe & Folklore"
      };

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
          const mapFilterUrl = buildCleanFilterUrl("/map", { q: p.name }, "");
          return domEl(
            "article",
            { className: "vendor-card" },
            domEl(
              "div",
              { className: "map-s68" },
              domEl("span", { className: "map-s69 spaced-caps" }, titles[p.cat] || p.cat),
              domEl("strong", { className: "map-s70" }, `${formatMoney(p.price)} ${p.unit}`)
            ),
            domEl("h3", { className: "map-s10" }, p.name),
            domEl("p", { className: "map-s71" }, p.bio),
            domEl(
              "p",
              { className: "map-s72" },
              domEl("strong", null, "Contracted at: "),
              `${estates} · `,
              domEl("a", { href: mapFilterUrl, className: "map-s73" }, "View on Map")
            ),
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
  }

  // =========================================================================
  // 4. IN-PAGE AUTH POPUP, MESSAGING, SHORTLIST, CALENDAR RESERVE & GEOCODING
  // =========================================================================
  let pendingAuthCallback = null;

  function switchAuthPopupMode(mode) {
    const isReg = mode === "register";
    document.getElementById("popLoginPanel").hidden = isReg;
    document.getElementById("popRegisterPanel").hidden = !isReg;

    const lBtn = document.getElementById("popTabLoginBtn");
    const rBtn = document.getElementById("popTabRegisterBtn");
    lBtn.setAttribute("aria-selected", String(!isReg));
    rBtn.setAttribute("aria-selected", String(isReg));
    lBtn.classList.toggle("is-active-pop-tab", !isReg);
    rBtn.classList.toggle("is-active-pop-tab", isReg);

    const errEl = document.getElementById("popAuthError");
    errEl.hidden = true;
    errEl.textContent = "";
  }

  function showPopupAuthError(msg) {
    const errEl = document.getElementById("popAuthError");
    errEl.textContent = msg || "Authentication failed. Please check your details.";
    errEl.hidden = false;
  }

  function openAuthPopupModal(onAuthenticatedCallback, initialMode = "login") {
    pendingAuthCallback = typeof onAuthenticatedCallback === "function" ? onAuthenticatedCallback : null;
    switchAuthPopupMode(initialMode === "register" ? "register" : "login");
    document.getElementById("authPopupModal").classList.add("open");
    setTimeout(() => {
      const inp = document.getElementById(initialMode === "register" ? "popRegEmail" : "popLoginEmail");
      if (inp) {
        inp.focus();
      }
    }, 20);
  }

  function closeAuthPopupModal(clearPending = true) {
    document.getElementById("authPopupModal").classList.remove("open");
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

  async function submitPopupLogin(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = document.getElementById("popLoginSubmitBtn");
    btn.disabled = true;
    try {
      const { data } = await apiPost("/login", {
        email: document.getElementById("popLoginEmail").value.trim(),
        password: document.getElementById("popLoginPassword").value,
        next: "/map"
      });
      if (data.ok && data.couple) {
        finishPopupAuthSuccess(data.couple, `Welcome back, ${data.couple.couple}!`);
      } else {
        showPopupAuthError(data.error || "Email or password is incorrect.");
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function submitPopupRegister(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = document.getElementById("popRegSubmitBtn");
    btn.disabled = true;
    try {
      const { data } = await apiPost("/signup", {
        email: document.getElementById("popRegEmail").value.trim(),
        password: document.getElementById("popRegPassword").value,
        couple_names: document.getElementById("popRegNames").value.trim(),
        wedding_date: document.getElementById("popRegDate").value,
        city: document.getElementById("popRegCity").value.trim(),
        budget_total: document.getElementById("popRegBudget").value,
        currency: "USD",
        next: "/map"
      });
      if (data.ok && data.couple) {
        finishPopupAuthSuccess(data.couple, `Mabrouk ${data.couple.couple}! Your account is ready.`);
      } else {
        showPopupAuthError(data.error || "Could not create account.");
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
    const vNav = document.getElementById("navBrowseVenuesLink");
    const sNav = document.getElementById("navVendorsLink");
    if (vNav && sNav) {
      const onVendors = mapView.listOpen && mapView.dirMode === "vendors";
      if (onVendors) {
        vNav.removeAttribute("aria-current");
        sNav.setAttribute("aria-current", "page");
      } else {
        sNav.removeAttribute("aria-current");
        vNav.setAttribute("aria-current", "page");
      }
    }
  }

  async function setMapCurrency(curr) {
    const { data } = await apiPost("/preferences/currency", { currency: curr });
    if (data.ok) {
      app.currency = data.currency;
      syncMapHeader();
      renderVenueRightTab();
      renderPullUpListCards();
      toast(
        curr === "LBP"
          ? `Display currency set to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)`
          : "Display currency set to US Dollars ($ USD)"
      );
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
      toast(
        data.action === "saved"
          ? `Saved ${data.venueName} to your Dashboard shortlist!`
          : `Removed ${data.venueName} from shortlist.`
      );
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
    const { data } = await apiPost("/bookings/venue-date", {
      venue_code: venueId,
      iso_date: mapView.pickedIso
    });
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
    const v = app.venues.find(x => x.id === code);
    if (v) {
      return { code: v.id, name: v.name, city: v.region || "Lebanon" };
    }
    const pt = getMapPointsForRole().find(x => x.id === code && !x.isPrivateCustom);
    if (pt) {
      return { code: pt.id, name: pt.name, city: pt.region || "Lebanon" };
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
    document.getElementById("provChatTitle").textContent = `${meta.name} · 3a2belkon Thread`;
    renderProviderChatLogOnMap();
    document.getElementById("providerChatModal").classList.add("open");
    document.getElementById("providerChatInput").focus();
  }

  function closeProviderChatModal() {
    document.getElementById("providerChatModal").classList.remove("open");
  }

  function renderProviderChatLogOnMap() {
    const w = currentWedding();
    const logEl = document.getElementById("provChatLog");
    if (!w) {
      return;
    }
    const msgs = (w.providerMessages || []).filter(m => m.providerCode === activeChatTarget.code);
    if (!msgs.length) {
      logEl.replaceChildren(
        domEl(
          "p",
          { className: "map-s75" },
          "Start your private 3a2belkon conversation with ",
          domEl("strong", null, activeChatTarget.name),
          " below. All quotes & Raaboun terms stay inside 3a2belkon."
        )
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
    const inp = document.getElementById("providerChatInput");
    const message = inp.value.trim();
    if (!message || !activeChatTarget.code) {
      return;
    }
    const btn = document.getElementById("sendProvMsgBtn");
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
            const resp = await fetch(`/api/geoapify/places?city=${encodeParam(c)}`, {
              headers: { Accept: "application/json" }
            });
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
      responses.forEach(data => {
        if (data && data.ok && Array.isArray(data.places)) {
          data.places.forEach(p => {
            const key = String(p.name || "").trim().toLowerCase();
            if (key && !seen.has(key)) {
              seen.add(key);
              merged.push(p);
            }
          });
        }
      });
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
  document.getElementById("domainSearchForm").addEventListener("submit", submitDomainSearch);
  document.getElementById("mapSearchBoxWrap").addEventListener("click", focusDomainInput);
  document.getElementById("domainSearchInput").addEventListener("input", onDomainInputType);
  document.getElementById("domainSearchInput").addEventListener("keydown", onDomainInputKeydown);
  document.getElementById("clearAllFiltersBtn").addEventListener("click", clearAllDomainRules);

  document.getElementById("popupLoginForm").addEventListener("submit", submitPopupLogin);
  document.getElementById("popupRegisterForm").addEventListener("submit", submitPopupRegister);
  document.getElementById("providerChatForm").addEventListener("submit", submitProviderChatOnMap);

  const authModal = document.getElementById("authPopupModal");
  authModal.addEventListener("click", e => {
    if (e.target === authModal) {
      closeAuthPopupModal();
    }
  });

  const chatModal = document.getElementById("providerChatModal");
  chatModal.addEventListener("click", e => {
    if (e.target === chatModal) {
      closeProviderChatModal();
    }
  });

  window.pageHandlesCurrency = true;
  document.querySelectorAll(".curr-btn[data-curr]").forEach(btn => {
    btn.addEventListener("click", () => setMapCurrency(btn.dataset.curr));
  });

  document.addEventListener("click", e => {
    const pillBtn = e.target.closest(".filter-pill-btn[data-filter-key]");
    if (pillBtn) {
      e.stopPropagation();
      const key = pillBtn.getAttribute("data-filter-key");
      openFilterDropdown(key, pillBtn);
      return;
    }

    if (!e.target.closest("#filterBarAnchor")) {
      closeDomainSuggestions();
    }

    const target = e.target.closest("[data-action]");
    if (!target) {
      return;
    }
    const action = target.getAttribute("data-action");
    const id = target.getAttribute("data-id") || "";

    if (action === "add-domain-value") {
      addValueToDomainAndSuggestAgain(target.getAttribute("data-expr") || "");
    } else if (action === "remove-domain-chip") {
      removeDomainChipAtIndex(Number(target.getAttribute("data-idx")));
    } else if (action === "close-domain-popover") {
      closeDomainSuggestions();
    } else if (action === "clear-all-filters") {
      clearAllDomainRules();
    } else if (action === "toggle-map-type") {
      toggleMapType();
    } else if (action === "reset-map-view") {
      resetLebanonOverview();
    } else if (action === "step-map-zoom") {
      stepMapZoom(Number(target.getAttribute("data-delta")) || 0);
    } else if (action === "close-right-tab") {
      closeVenueRightTab();
    } else if (action === "open-pullup-list") {
      setPullUpListOpen(true);
    } else if (action === "close-pullup-list") {
      setPullUpListOpen(false);
    } else if (action === "switch-dir-mode") {
      switchListDirectoryMode(target.getAttribute("data-mode") || "venues");
    } else if (action === "close-auth-popup") {
      closeAuthPopupModal();
    } else if (action === "switch-popup-mode") {
      switchAuthPopupMode(target.getAttribute("data-mode") || "login");
    } else if (action === "close-provider-chat") {
      closeProviderChatModal();
    } else if (action === "click-pin") {
      selectVenueAndOpenRightTab(id, false);
    } else if (action === "inspect-on-map" || action === "zoom-selected") {
      selectVenueAndOpenRightTab(id, true);
    } else if (action === "toggle-save") {
      toggleSaveOnMap(id);
    } else if (action === "step-cal") {
      const dir = Number(target.getAttribute("data-dir")) || 0;
      mapView.calMonthIdx = Math.max(0, Math.min(months.length - 1, mapView.calMonthIdx + dir));
      mapView.pickedIso = null;
      renderVenueRightTab();
    } else if (action === "pick-cal-date") {
      mapView.pickedIso = target.getAttribute("data-iso") || null;
      renderVenueRightTab();
    } else if (action === "reserve-date") {
      reserveDateOnRightTab(id);
    } else if (action === "book-provider") {
      requestVendorFromList(id);
    } else if (action === "open-provider-chat") {
      openProviderChatOnMap(
        id,
        target.getAttribute("data-name") || "",
        target.getAttribute("data-city") || ""
      );
    }
  });

  window.addEventListener("popstate", () => {
    window.location.reload();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      if (authModal.classList.contains("open")) {
        closeAuthPopupModal();
        return;
      }
      if (chatModal.classList.contains("open")) {
        closeProviderChatModal();
        return;
      }
      closeDomainSuggestions();
      if (mapView.listOpen) {
        setPullUpListOpen(false);
      } else {
        closeVenueRightTab();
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

  document.getElementById("pullUpListSheet").classList.toggle("open", mapView.listOpen);
  document.body.classList.toggle("list-open", mapView.listOpen);
  renderMapViewport();
  renderPullUpListCards();
  renderVenueRightTab();
  autoLoadAvailableVenues();
})();
