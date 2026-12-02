    const mapView = {
      centerLat: 34.0550,
      centerLon: 35.6100,
      zoom: 10,
      mapType: "m", // "m" = Roadmap (Voyager / OSM), "k" = Satellite (Esri World Imagery)
      selectedVenueId: null, // Closed by default! Opens ONLY when a venue pin is clicked.
      listOpen: app.initialView === "list",
      dirMode: app.dirMode || "venues",
      livePlaces: [],
      calMonthIdx: 1,
      pickedIso: null
    };

    const domainBuilder = {
      activeFieldKey: null,
      justAddedLabel: ""
    };

    // =========================================================================
    // 1. CHAINED STEP-BY-STEP DOMAIN SEARCH BUILDER (Click -> Suggest -> Add -> Suggest Again!)
    // =========================================================================
    function activeDomainBasePath() {
      if (mapView.listOpen) {
        return mapView.dirMode === "vendors" ? "/services" : "/venues";
      }
      return "/map";
    }

    function getDomainCatalogTree() {
      if (mapView.dirMode === "vendors") {
        return [
          {
            key: "vcat",
            icon: "🏷️",
            title: "Vendor Category",
            values: [
              { label: "Traiteur & Gastronomy", expr: "Traiteur" },
              { label: "Photography & Cinema", expr: "Photographer" },
              { label: "Zaffe & Folklore", expr: "Zaffe" }
            ]
          },
          {
            key: "vcity",
            icon: "🏙️",
            title: "Base City",
            values: Array.from(new Set(app.providers.map(p => p.city).filter(Boolean))).map(c => ({ label: c, expr: c }))
          },
          {
            key: "vestate",
            icon: "🏛️",
            title: "Contracted Estate",
            values: app.venues.map(v => ({ label: v.name, expr: v.name }))
          },
          {
            key: "vrate",
            icon: "💵",
            title: "Max Starting Rate",
            values: [
              { label: "≤ $75 / guest", expr: "under $75" },
              { label: "≤ $1,800", expr: "under $1800" },
              { label: "≤ $3,000", expr: "under $3000" }
            ]
          }
        ];
      }

      return [
        {
          key: "region",
          icon: "📍",
          title: "Region / Caza",
          values: ["Keserwan", "Byblos", "Batroun", "Beirut", "Mount Lebanon"].map(r => ({ label: r, expr: r }))
        },
        {
          key: "setting",
          icon: "🏛️",
          title: "Venue Setting",
          values: [
            { label: "Stone Château & Gardens", expr: "Stone Château" },
            { label: "Coastal Cliff Terrace", expr: "Coastal Cliff" },
            { label: "Cedar Mountain Estate", expr: "Cedar Mountain" },
            { label: "Heritage Palace", expr: "Heritage Palace" }
          ]
        },
        {
          key: "traiteur",
          icon: "🍽️",
          title: "Contracted Traiteur",
          values: app.providers.filter(p => p.cat === "traiteur").map(p => ({ label: p.name, expr: p.name }))
        },
        {
          key: "photographer",
          icon: "📷",
          title: "Contracted Photographer",
          values: app.providers.filter(p => p.cat === "photographer").map(p => ({ label: p.name, expr: p.name }))
        },
        {
          key: "zaffe",
          icon: "🥁",
          title: "Contracted Zaffe",
          values: app.providers.filter(p => p.cat === "zaffe").map(p => ({ label: p.name, expr: p.name }))
        },
        {
          key: "capacity",
          icon: "👥",
          title: "Guest Capacity",
          values: ["200 guests", "300 guests", "400 guests", "500 guests"].map(g => ({ label: g, expr: g }))
        },
        {
          key: "price",
          icon: "💵",
          title: "Max Venue Price",
          values: [
            { label: "≤ $8,000", expr: "under $8000" },
            { label: "≤ $9,000", expr: "under $9000" },
            { label: "≤ $10,000", expr: "under $10000" },
            { label: "≤ $12,000", expr: "under $12000" }
          ]
        },
        {
          key: "month",
          icon: "📅",
          title: "Open Month (2027)",
          values: [
            { label: "Open in July 2027", expr: "July" },
            { label: "Open in August 2027", expr: "August" },
            { label: "Open in September 2027", expr: "September" }
          ]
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
      if (e.target.closest("button") || e.target.closest(".domain-suggest-popover")) return;
      document.getElementById("domainSearchInput").focus();
    }

    function renderInlineDomainChipsAndSummary() {
      const chipsEl = document.getElementById("inlineDomainChips");
      const inp = document.getElementById("domainSearchInput");
      const tokens = app.parsedDomainTokens || [];

      chipsEl.innerHTML = tokens.map((t, idx) => `
        <span class="domain-token-chip">
          <span>${escapeHtml(t.kind)}: ${escapeHtml(t.label)}</span>
          <button type="button" class="chip-remove-btn" data-action="remove-domain-chip" data-idx="${idx}" aria-label="Remove ${escapeHtml(t.label)}">✕</button>
        </span>
      `).join("");

      document.getElementById("compiledDomainQueryInput").value = app.domainQuery || "";
      document.getElementById("domainSearchForm").setAttribute("action", activeDomainBasePath());

      if (tokens.length > 0) {
        inp.placeholder = "+ Click or type to add another rule to domain...";
      } else if (mapView.dirMode === "vendors") {
        inp.placeholder = "Click to build vendor domain (Category, City, Estate, Max Rate) or type...";
      } else {
        inp.placeholder = "Click to build domain filter (Region, Traiteur, Photographer, Zaffe, Guests, Max Price)...";
      }

      const summaryEl = document.getElementById("domainMatchSummary");
      if (mapView.dirMode === "vendors") {
        const cnt = (app.filteredProviders || []).length;
        summaryEl.textContent = app.domainQuery
          ? `${cnt} of ${app.providers.length} vendors`
          : `${app.providers.length} approved vendors`;
      } else {
        const cnt = getAvailablePublicAndLiveVenues().length;
        summaryEl.textContent = app.domainQuery
          ? `${cnt} matching venues`
          : `${cnt} venues available`;
      }
    }

    function openDomainSuggestions() {
      renderDomainSuggestions();
      document.getElementById("domainSuggestPopover").classList.add("open");
    }

    function closeDomainSuggestions() {
      domainBuilder.activeFieldKey = null;
      domainBuilder.justAddedLabel = "";
      document.getElementById("domainSuggestPopover").classList.remove("open");
    }

    function onDomainInputType() {
      domainBuilder.activeFieldKey = null;
      domainBuilder.justAddedLabel = "";
      openDomainSuggestions();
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
      return (app.parsedDomainTokens || []).some(t =>
        String(t.canonicalExpr || "").toLowerCase() === lowerE ||
        String(t.label || "").toLowerCase() === lowerL
      );
    }

    function renderDomainSuggestions() {
      const box = document.getElementById("domainSuggestPopover");
      const typed = document.getElementById("domainSearchInput").value.trim();
      const tree = getDomainCatalogTree();

      // Case A: User is typing text -> show instant matching values across all domain fields
      if (typed) {
        const lower = typed.toLowerCase();
        const matches = [];
        tree.forEach(group => {
          group.values.forEach(v => {
            if (!isExprAlreadySelected(v.expr, v.label) &&
                (v.label.toLowerCase().includes(lower) || group.title.toLowerCase().includes(lower))) {
              matches.push({ groupTitle: group.title, icon: group.icon, label: v.label, expr: v.expr });
            }
          });
        });

        box.innerHTML = `
          <div class="suggest-header-bar">
            <span class="suggest-step-title">Matching domain rules for "${escapeHtml(typed)}" (click to add, then keep adding):</span>
            <button type="button" class="map-s31 preset-tag" data-action="close-domain-popover">Done ✓</button>
          </div>
          <div class="suggest-chips-wrap">
            ${matches.slice(0, 12).map(m => `
              <button type="button" class="suggest-token-btn" data-action="add-domain-value" data-expr="${escapeHtml(m.expr)}" data-label="${escapeHtml(m.label)}">
                <span>${escapeHtml(m.icon)} ${escapeHtml(m.groupTitle)}: <strong>${escapeHtml(m.label)}</strong></span>
              </button>
            `).join("") || `<span class="map-s32">Press Enter to search free-text keyword <strong>"${escapeHtml(typed)}"</strong>.</span>`}
          </div>
        `;
        return;
      }

      // Case B: User clicked a specific Domain Field (Step 2 -> pick value for that field!)
      if (domainBuilder.activeFieldKey) {
        const group = tree.find(g => g.key === domainBuilder.activeFieldKey);
        if (group) {
          const available = group.values.filter(v => !isExprAlreadySelected(v.expr, v.label));
          box.innerHTML = `
            <div class="suggest-header-bar">
              <span class="suggest-step-title">${escapeHtml(group.icon)} Choose ${escapeHtml(group.title)}:</span>
              <div class="map-s33">
                <button type="button" class="map-s31 preset-tag" data-action="back-domain-fields">← Back to Fields</button>
                <button type="button" class="map-s31 preset-tag" data-action="close-domain-popover">Done ✓</button>
              </div>
            </div>
            <div class="suggest-chips-wrap">
              ${available.map(v => `
                <button type="button" class="suggest-token-btn" data-action="add-domain-value" data-expr="${escapeHtml(v.expr)}" data-label="${escapeHtml(v.label)}">
                  + ${escapeHtml(v.label)}
                </button>
              `).join("") || `<span class="map-s32">All options in this category are already in your domain.</span>`}
            </div>
          `;
          return;
        }
      }

      // Case C: Step 1 (or immediately after adding a value -> "Suggest Again"!)
      const hasTokens = (app.parsedDomainTokens || []).length > 0;
      const stepPrompt = domainBuilder.justAddedLabel
        ? `✓ Added "${domainBuilder.justAddedLabel}"! Click another category below to add to your domain:`
        : (hasTokens
            ? "+ Add another condition to your domain:"
            : "Select a category to start building your domain filter:");

      box.innerHTML = `
        <div class="suggest-header-bar">
          <span class="suggest-step-title">${escapeHtml(stepPrompt)}</span>
          <button type="button" class="map-s31 preset-tag" data-action="close-domain-popover">Done ✓</button>
        </div>
        <div class="suggest-chips-wrap">
          ${tree.map(g => `
            <button type="button" class="suggest-field-btn" data-action="pick-domain-field" data-field="${escapeHtml(g.key)}">
              <span>${escapeHtml(g.icon)} ${escapeHtml(g.title)}</span>
              <span class="map-s34">▸</span>
            </button>
          `).join("")}
        </div>
      `;
    }

    async function applyDomainQueryLive(nextQ, keepSuggestionsOpen) {
      const cleanQ = String(nextQ || "").trim();
      const base = activeDomainBasePath();
      const targetUrl = buildCleanFilterUrl(base, cleanQ ? { q: cleanQ } : {}, "");

      const resp = await fetch(targetUrl, { headers: { "Accept": "application/json" } });
      const data = await resp.json();
      if (data && data.ok) {
        app.domainQuery = data.domainQuery || "";
        app.parsedDomainTokens = Array.isArray(data.parsedDomainTokens) ? data.parsedDomainTokens : [];
        app.filteredVenues = Array.isArray(data.filteredVenues) ? data.filteredVenues : app.filteredVenues;
        app.filteredProviders = Array.isArray(data.filteredProviders) ? data.filteredProviders : app.filteredProviders;

        if (window.history && window.history.pushState) {
          window.history.pushState(null, "", targetUrl);
        }

        // Auto-center map nicely when filtering narrows venues on map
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

        if (keepSuggestionsOpen) {
          openDomainSuggestions();
          document.getElementById("domainSearchInput").focus();
        }
      }
    }

    async function addValueToDomainAndSuggestAgain(expr, label) {
      const inp = document.getElementById("domainSearchInput");
      inp.value = "";
      domainBuilder.activeFieldKey = null;
      domainBuilder.justAddedLabel = label || expr;
      const nextQ = compiledQueryFromActiveTokens(expr);
      await applyDomainQueryLive(nextQ, true);
    }

    async function removeDomainChipAtIndex(idx) {
      const tokens = app.parsedDomainTokens || [];
      if (idx < 0 || idx >= tokens.length) return;
      const remaining = tokens.filter((_, i) => i !== idx).map(t => t.canonicalExpr || t.label).join(" ");
      domainBuilder.justAddedLabel = "";
      await applyDomainQueryLive(remaining, false);
    }

    async function clearAllDomainRules() {
      document.getElementById("domainSearchInput").value = "";
      closeDomainSuggestions();
      await applyDomainQueryLive("", false);
    }

    async function submitDomainSearch(e) {
      if (e && e.preventDefault) e.preventDefault();
      const inp = document.getElementById("domainSearchInput");
      const typed = inp.value.trim();
      inp.value = "";
      closeDomainSuggestions();
      const nextQ = compiledQueryFromActiveTokens(typed);
      await applyDomainQueryLive(nextQ, false);
    }

    async function switchListDirectoryMode(newMode) {
      mapView.dirMode = newMode === "vendors" ? "vendors" : "venues";
      domainBuilder.activeFieldKey = null;
      domainBuilder.justAddedLabel = "";
      await applyDomainQueryLive(app.domainQuery, false);
    }

    // =========================================================================
    // 2. NORMAL INTERACTIVE SLIPPY TILE MAP (60fps Mouse Drag + Scroll-Wheel Zoom, 0 External Links!)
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
      // Public tile services that allow light use with attribution (Google's tile servers do not).
      if (mapType === "k") {
        return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`;
      }
      return `https://tile.openstreetmap.org/${z}/${wrappedX}/${ty}.png`;
    }

    function renderSlippyTiles() {
      const layer = document.getElementById("slippyTilesLayer");
            const stage = document.querySelector(".fullmap-stage");   // the map itself (base.html also has an id="mainContent")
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

      for (let ty = minTy; ty <= maxTy; ty++) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          const key = `${mapView.mapType}:${z}:${tx}:${ty}`;
          neededKeys.add(key);
          let img = tileDomCache.get(key);
          if (!img) {
            img = document.createElement("img");
            img.className = "slippy-tile";
            img.alt = "";
            img.decoding = "async";
            img.draggable = false;
            img.referrerPolicy = "strict-origin-when-cross-origin"; // OpenStreetMap tiles require a Referer
            const primarySrc = buildTileUrl(mapView.mapType, z, tx, ty);
            const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
            img.onerror = () => {
              if (!img.dataset.fallback) {
                img.dataset.fallback = "1";
                img.src = mapView.mapType === "k"
                  ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`
                  : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${ty}/${wrappedX}`;
              }
            };
            img.src = primarySrc;
            layer.appendChild(img);
            tileDomCache.set(key, img);
          }
          const screenX = Math.round(tx * 256 - topLeftX);
          const screenY = Math.round(ty * 256 - topLeftY);
          img.style.transform = `translate3d(${screenX}px, ${screenY}px, 0)`;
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
            const stage = document.querySelector(".fullmap-stage");   // the map itself (base.html also has an id="mainContent")
      let dragState = null;
      let wheelCooldown = 0;

      surf.addEventListener("pointerdown", e => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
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
        if (!dragState || e.pointerId !== dragState.pointerId) return;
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
        if (!dragState || e.pointerId !== dragState.pointerId) return;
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

      // Cursor-anchored scroll-wheel zoom (just like a normal map!)
            surf.addEventListener("wheel", e => {
        // Only zoom when Ctrl is held (or Cmd on a Mac, or a trackpad pinch).
        // A normal scroll just shows a hint, so the map never zooms by accident.
                if (!e.ctrlKey && !e.metaKey) {
          // Normal scroll or two-finger swipe: MOVE the map (left, right, up, down)
          e.preventDefault();
          const step = e.deltaMode === 1 ? 16 : 1;          // some mice count in lines, not pixels
          const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
          const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
          const moved = unprojectWebMercator(centerPx.x + e.deltaX * step, centerPx.y + e.deltaY * step, z);
          const clamped = clampLebanonBounds(moved.lat, moved.lon);
          mapView.centerLat = clamped.lat;
          mapView.centerLon = clamped.lon;
          renderMapViewport();
          return;
        }
        e.preventDefault();   // stop the browser zooming the whole page on Ctrl + scroll
        const now = performance.now();
        if (now - wheelCooldown < 90) return;
        wheelCooldown = now;

        const oldZ = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
        const dir = e.deltaY < 0 ? 1 : -1;
        const newZ = Math.max(8, Math.min(17, oldZ + dir));
        if (newZ === oldZ) return;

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
        if (newZ === oldZ) return;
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
      document.getElementById("gmapTypeBtn").textContent =
        mapView.mapType === "m" ? "🛰️ Satellite" : "🗺️ Roadmap";
      renderMapViewport();
    }

    function renderMapViewport() {
      renderSlippyTiles();
      renderMapPins();
    }

    // =========================================================================
    // 3. PINS, RIGHT RELATED-INFO TAB & FULL-COVERING PULL-UP LIST
    // =========================================================================
    function syncMapFilteredVenuesFromCatalog() {
      const byId = new Map(app.venues.map(v => [v.id, v]));
      app.filteredVenues = (app.filteredVenues || []).map(fv => byId.get(fv.id) || fv);
    }

    function getFilteredLiveVenues() {
      const catalogNames = new Set((app.venues || []).map(v => String(v.name || "").trim().toLowerCase()));
      const tokens = app.parsedDomainTokens || [];
      // If strict catalog-only filters (contracted provider, capacity, price, open date) are active, show only matching catalog venues
      const hasCatalogOnlyRule = tokens.some(t =>
        ["Traiteur", "Photographer", "Zaffe", "Capacity", "Max Price", "Open Date", "Setting"].includes(t.kind)
      );
      if (hasCatalogOnlyRule) return [];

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
            sketch: "/static/assets/hero_lebanese_estate.jpg",
            providers: [],
            booked: [],
            isPrivateCustom: false,
            isLivePlace: true
          };
        })
        .filter(item => {
          const hay = `${item.name} ${item.region} ${item.addressQuery}`.toLowerCase();
          if (regTokens.length && !regTokens.some(r => hay.includes(r))) return false;
          if (kwTokens.length && !kwTokens.every(k => hay.includes(k))) return false;
          return true;
        });
    }

    function getAvailablePublicAndLiveVenues() {
      const publicList = (app.filteredVenues || []).map(v => ({ ...v, isPrivateCustom: false, isLivePlace: false }));
      return [...publicList, ...getFilteredLiveVenues()];
    }

    function getMapPointsForRole() {
      const baseList = getAvailablePublicAndLiveVenues();
      const w = currentWedding();
      if (!w) return baseList;

      const q = (app.domainQuery || "").toLowerCase();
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
      if (!target) return;
      mapView.selectedVenueId = target.id;
      mapView.pickedIso = null;
      if (mapView.listOpen) {
        setPullUpListOpen(false);
      }
               if (shouldZoom && hasCoords(target)) {
        mapView.zoom = 13;
      }
      centerPinBesidePanel(target);   // so the info panel never hides the pin
      renderMapViewport();
      renderVenueRightTab();
    }

    // Moves the map so the venue's pin sits in the middle of the part of the map
    // that the info panel (on the right) does NOT cover.
    function centerPinBesidePanel(venue) {
      if (!hasCoords(venue)) return;
      const stage = document.querySelector(".fullmap-stage");
      const panel = document.getElementById("venueRightTab");
      // on phones the panel covers almost everything, so just centre the pin
      const panelWidth = stage.clientWidth >= 700 ? panel.offsetWidth : 0;
      const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));
      const pin = projectWebMercator(Number(venue.lat), Number(venue.lon), z);
      // the centre of the map goes half a panel to the RIGHT of the pin, so the pin ends up on the left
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

    function renderMapPins() {
      const list = getMapPointsForRole();
      const plottedList = list.filter(hasCoords);
      const stage = document.querySelector(".fullmap-stage");   // the map itself (base.html also has an id="mainContent")
      const w = stage.clientWidth || window.innerWidth || 1280;
      const h = stage.clientHeight || 700;
      const z = Math.max(8, Math.min(17, Math.round(mapView.zoom)));

      const centerPx = projectWebMercator(mapView.centerLat, mapView.centerLon, z);
      const placedPins = [];

      // Sort north-to-south so southern pins paint naturally in front of northern pins
      const sortedPlotted = [...plottedList].sort((a, b) => b.lat - a.lat);

      const pinsHtml = sortedPlotted.map(v => {
        const pt = projectWebMercator(v.lat, v.lon, z);
        const rawX = (w / 2) + (pt.x - centerPx.x);
        const rawY = (h / 2) + (pt.y - centerPx.y);
        if (rawX < -80 || rawX > w + 80 || rawY < -40 || rawY > h + 50) return "";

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
        const fillCol = isSel ? "#2C4639" : (v.isPrivateCustom ? "#A67C46" : (v.isLivePlace ? "#1E6F5C" : "#EA4335"));
        const nameAbovePin = v.isPrivateCustom
          ? `🔒 ${escapeHtml(v.name)}`
          : escapeHtml(v.name);
        const labelStyle = labelShiftX ? `style="transform:translateX(${labelShiftX}px);"` : "";

        return `
          <button
            type="button"
            class="gmap-marker ${isSel ? "active" : ""}"
            style="left:${rawX.toFixed(1)}px; top:${rawY.toFixed(1)}px;"
            data-action="click-pin"
            data-id="${escapeHtml(safeId(v.id))}"
            aria-label="Inspect ${escapeHtml(v.name)}"
          >
            <span class="gmap-marker-label" ${labelStyle}>${nameAbovePin}</span>
            <svg width="26" height="34" viewBox="0 0 28 36" aria-hidden="true">
              <path d="M14 1C6.8 1 1 6.8 1 14C1 23.6 14 35 14 35C14 35 27 23.6 27 14C27 6.8 21.2 1 14 1Z" fill="${fillCol}" stroke="#FFFFFF" stroke-width="2"/>
              <circle cx="14" cy="13.5" r="4.8" fill="#FFFFFF"/>
            </svg>
          </button>
        `;
      }).join("");
      document.getElementById("gmapPinsLayer").innerHTML = pinsHtml;

      const pubCount = getAvailablePublicAndLiveVenues().length;
      const pullBtn = document.getElementById("pullUpBottomBtn");
      pullBtn.style.display = mapView.listOpen ? "none" : "inline-flex";
      pullBtn.textContent = `▲ View Venues in List (${pubCount})`;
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
      const vid = escapeHtml(safeId(v.id));
      const saved = w && !v.isPrivateCustom && !v.isLivePlace ? (w.savedVenues || []).includes(v.id) : false;
      const saveLabel = saved ? "★ Saved in Shortlist" : "☆ Save to Shortlist";

      const sketchBlock = v.sketch
        ? `<figure class="right-tab-sketch">
            <img src="${escapeHtml(v.sketch)}" alt="${escapeHtml(v.name)} architectural illustration" class="ink-sketch" />
          </figure>`
        : "";

      const priceText = v.isPrivateCustom
        ? "Custom Venue (Added by You)"
        : (v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`);

      let vendorsHtml = "";
      if (!v.isPrivateCustom && !v.isLivePlace) {
        const rosterItems = (v.providers || []).map(pid => {
          const p = getProvider(pid);
          if (!p) return "";
          const safePid = escapeHtml(safeId(p.id));
          return `
            <li class="map-s35">
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <div class="map-s36">${escapeHtml(p.cat)} · ${escapeHtml(formatMoney(p.price))} ${escapeHtml(p.unit)}</div>
              </div>
              <div class="map-s37">
                <button type="button" class="map-s38 preset-tag" data-action="add-domain-value" data-expr="${escapeHtml(p.name)}" data-label="${escapeHtml(p.name)}" title="Add this vendor to domain filter">+ Domain</button>
                <button type="button" class="map-s39 preset-tag" data-action="open-provider-chat" data-id="${safePid}">💬 Message</button>
              </div>
            </li>
          `;
        }).join("");

        vendorsHtml = `
          <section class="right-tab-box" aria-label="Contracted vendors">
            <h3 class="map-s40">Contracted Vendors (Liste Agréée)</h3>
            <ul>${rosterItems}</ul>
          </section>
        `;
      }

      let calendarHtml = "";
      if (!v.isPrivateCustom && !v.isLivePlace) {
        const m = months[mapView.calMonthIdx];
        let cells = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
          .map(d => `<div class="cal-dow">${d}</div>`).join("");
        for (let i = 0; i < m.pad; i++) cells += `<div class="cal-cell blank" aria-hidden="true"></div>`;
        for (let d = 1; d <= m.days; d++) {
          const iso = `${m.y}-${String(m.m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          if ((v.booked || []).includes(iso)) {
            cells += `<div class="cal-cell booked" title="Booked">${d}</div>`;
          } else {
            const picked = mapView.pickedIso === iso ? "picked" : "";
            cells += `<button type="button" class="cal-cell open ${picked}" data-action="pick-cal-date" data-iso="${escapeHtml(iso)}">${d}</button>`;
          }
        }
        calendarHtml = `
          <section class="right-tab-box" aria-label="Public availability calendar">
            <div class="map-s41">
              <h3 class="map-s42">Availability Calendar</h3>
              <div class="map-s43">
                <button type="button" class="map-s44 preset-tag" data-action="step-cal" data-dir="-1" aria-label="Previous month">◀</button>
                <strong class="map-s45">${escapeHtml(m.name)}</strong>
                <button type="button" class="map-s44 preset-tag" data-action="step-cal" data-dir="1" aria-label="Next month">▶</button>
              </div>
            </div>
            <div class="cal-grid">${cells}</div>
            <div class="map-s46">
              <span class="map-s47">${mapView.pickedIso ? "Selected: " + escapeHtml(mapView.pickedIso) : "Click an open white date"}</span>
              <button type="button" class="map-s48 btn-cedar" data-action="reserve-date" data-id="${vid}">
                Reserve Selected Date
              </button>
            </div>
          </section>
        `;
      }

      const actionButtons = v.isPrivateCustom
        ? `<span class="map-s49 pill pill-amber">Custom property added by you · No platform messaging</span>
           <a href="/dashboard?tab=shortlist" class="map-s50 btn-cedar">💍 Manage in Dashboard</a>`
        : (v.isLivePlace
            ? `<button type="button" class="map-s51 btn-cedar" data-action="open-provider-chat" data-id="${vid}" data-name="${escapeHtml(v.name)}" data-city="${escapeHtml(v.region)}">💬 Message Venue</button>`
            : `<button type="button" class="map-s52 btn-ghost" data-action="open-provider-chat" data-id="${vid}" data-name="${escapeHtml(v.name)}" data-city="${escapeHtml(v.region)}">💬 Message Venue</button>
               <button type="button" class="map-s51 btn-ghost" data-action="toggle-save" data-id="${vid}">${escapeHtml(saveLabel)}</button>`);

      document.getElementById("venueRightTabBody").innerHTML = `
        ${sketchBlock}
        <section class="right-tab-box" aria-label="Estate summary">
          <div class="map-s53">
            <strong class="map-s54">${escapeHtml(priceText)}</strong>
            <span class="pill pill-green">${escapeHtml(v.nextOpen || "Available")}</span>
          </div>
          <p class="map-s55"><strong>Capacity:</strong> ${escapeHtml(v.cap)}</p>
          <p class="map-s56"><strong>Location:</strong> ${escapeHtml(v.addressQuery)}</p>
          ${v.isLivePlace ? `<p class="map-online-note">We found this place online. It isn't a 3a2belkon venue yet, so it has no availability calendar, vendor list or prices here.</p>` : ""}
          <div class="map-s57">
            <button type="button" class="map-s58 btn-cedar" data-action="zoom-selected" data-id="${vid}">🔎 Zoom In</button>
            ${actionButtons}
          </div>
        </section>
        ${vendorsHtml}
        ${calendarHtml}
      `;
    }

    function setPullUpListOpen(openState) {
      mapView.listOpen = Boolean(openState);
      if (!mapView.listOpen && mapView.dirMode === "vendors") {
        mapView.dirMode = "venues";
      }
      document.getElementById("pullUpListSheet").classList.toggle("open", mapView.listOpen);
            document.body.classList.toggle("list-open", mapView.listOpen);   // lets the whole page scroll in list view
      window.scrollTo(0, 0);                                            // start at the top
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
      document.getElementById("sheetVenuesTabBtn").style.background = isVenues ? "var(--cedar)" : "var(--paper)";
      document.getElementById("sheetVenuesTabBtn").style.color = isVenues ? "#FFFFFF" : "var(--ink)";
      document.getElementById("sheetVendorsTabBtn").style.background = !isVenues ? "var(--cedar)" : "var(--paper)";
      document.getElementById("sheetVendorsTabBtn").style.color = !isVenues ? "#FFFFFF" : "var(--ink)";

      const allVenuesList = getAvailablePublicAndLiveVenues();
      document.getElementById("sheetVenueCount").textContent = String(allVenuesList.length);
      document.getElementById("sheetVendorCount").textContent = String((app.filteredProviders || []).length);

      const grid = document.getElementById("sheetCardsGrid");
      const w = currentWedding();

      if (isVenues) {
        const list = allVenuesList;
        if (!list.length) {
          grid.innerHTML = `<article class="map-s59">
            <h3 class="map-s60">No venue matches "${escapeHtml(app.domainQuery)}"</h3>
            <button type="button" class="btn-ghost" onclick="clearAllDomainRules()">Reset Filters</button>
          </article>`;
          return;
        }

        grid.innerHTML = list.map(v => {
          const vid = escapeHtml(safeId(v.id));
          const trs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "traiteur").map(p => p.name).join(", ");
          const phs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "photographer").map(p => p.name).join(", ");
          const zfs = (v.providers || []).map(getProvider).filter(p => p && p.cat === "zaffe").map(p => p.name).join(", ");
          const saved = w && !v.isLivePlace ? (w.savedVenues || []).includes(v.id) : false;
          const saveLabel = saved ? "★ Saved" : "☆ Save";
          const priceBadge = v.isLivePlace ? "Found Online" : `From ${formatMoney(v.usd)}`;
          const rosterMeta = v.isLivePlace
            ? `<div class="map-s61">${escapeHtml(v.addressQuery)}</div>`
            : `<div class="map-s61">
                <div><strong>Traiteur:</strong> ${escapeHtml(trs)}</div>
                <div><strong>Photo:</strong> ${escapeHtml(phs)}</div>
                <div><strong>Zaffe:</strong> ${escapeHtml(zfs)}</div>
              </div>`;
          const saveBtnHtml = v.isLivePlace
            ? ""
            : `<button type="button" class="btn-ghost" data-action="toggle-save" data-id="${vid}">${escapeHtml(saveLabel)}</button>`;

          return `
            <article class="venue-card">
              <figure class="venue-illustration-box">
                <div class="map-s62">
                  <span class="map-s63">${escapeHtml(v.region)}</span>
                  <span class="pill pill-green">${escapeHtml(v.nextOpen)}</span>
                </div>
                <img src="${escapeHtml(v.sketch)}" alt="${escapeHtml(v.name)} illustration" class="ink-sketch" loading="lazy" />
              </figure>
              <div class="venue-card-body">
                <div class="map-s64">
                  <h3 class="map-s13">${escapeHtml(v.name)}</h3>
                  <strong class="map-s65">${escapeHtml(priceBadge)}</strong>
                </div>
                <p class="map-s66">${escapeHtml(v.setting)} · ${escapeHtml(v.cap)}</p>
                ${rosterMeta}
                <div class="map-s67">
                  <button type="button" class="map-s50 btn-cedar" data-action="inspect-on-map" data-id="${vid}">Show on Map</button>
                  <button type="button" class="btn-ghost" data-action="open-provider-chat" data-id="${vid}" data-name="${escapeHtml(v.name)}" data-city="${escapeHtml(v.region)}">💬 Message</button>
                  ${saveBtnHtml}
                </div>
              </div>
            </article>
          `;
        }).join("");
      } else {
        const list = app.filteredProviders || [];
        const titles = { traiteur: "Traiteur & Gastronomy", photographer: "Photography & Cinema", zaffe: "Zaffe & Folklore" };

        if (!list.length) {
          grid.innerHTML = `<article class="map-s59">
            <h3 class="map-s60">No vendor matches domain "${escapeHtml(app.domainQuery)}"</h3>
            <button type="button" class="btn-ghost" onclick="clearAllDomainRules()">Reset Domain Filter</button>
          </article>`;
          return;
        }

        grid.innerHTML = list.map(p => {
          const pid = escapeHtml(safeId(p.id));
          const estates = app.venues.filter(v => v.providers.includes(p.id)).map(v => v.name).join(", ");
          const mapDomainUrl = buildCleanFilterUrl("/map", { q: p.name }, "");
          return `
            <article class="vendor-card">
              <div class="map-s68">
                <span class="map-s69 spaced-caps">${escapeHtml(titles[p.cat] || p.cat)}</span>
                <strong class="map-s70">${escapeHtml(formatMoney(p.price))} ${escapeHtml(p.unit)}</strong>
              </div>
              <h3 class="map-s10">${escapeHtml(p.name)}</h3>
              <p class="map-s71">${escapeHtml(p.bio)}</p>
              <p class="map-s72">
                <strong>Contracted at:</strong> ${escapeHtml(estates)} · <a href="${escapeHtml(mapDomainUrl)}" class="map-s73">Map Domain Search ➔</a>
              </p>
              <div class="map-s74">
                <button type="button" class="map-s50 btn-cedar" data-action="open-provider-chat" data-id="${pid}">💬 Message Provider</button>
                <button type="button" class="btn-ghost" data-action="book-provider" data-id="${pid}">Request Booking</button>
              </div>
            </article>
          `;
        }).join("");
      }
    }

    // =========================================================================
    // 4. IN-PAGE AUTH POPUP, MESSAGING, SHORTLIST, CALENDAR RESERVE & GEOCODING
    // =========================================================================
    let pendingAuthCallback = null;

    function switchAuthPopupMode(mode) {
      const isReg = mode === "register";
      document.getElementById("popLoginPanel").style.display = isReg ? "none" : "flex";
      document.getElementById("popRegisterPanel").style.display = isReg ? "flex" : "none";

      const lBtn = document.getElementById("popTabLoginBtn");
      const rBtn = document.getElementById("popTabRegisterBtn");
      lBtn.setAttribute("aria-selected", String(!isReg));
      rBtn.setAttribute("aria-selected", String(isReg));
      lBtn.style.background = !isReg ? "var(--cedar)" : "transparent";
      lBtn.style.color = !isReg ? "#FFFFFF" : "var(--ink-soft)";
      rBtn.style.background = isReg ? "var(--cedar)" : "transparent";
      rBtn.style.color = isReg ? "#FFFFFF" : "var(--ink-soft)";

      const errEl = document.getElementById("popAuthError");
      errEl.style.display = "none";
      errEl.textContent = "";
    }

    function showPopupAuthError(msg) {
      const errEl = document.getElementById("popAuthError");
      errEl.textContent = msg || "Authentication failed. Please check your details.";
      errEl.style.display = "block";
    }

    function openAuthPopupModal(onAuthenticatedCallback, initialMode = "login") {
      pendingAuthCallback = typeof onAuthenticatedCallback === "function" ? onAuthenticatedCallback : null;
      switchAuthPopupMode(initialMode === "register" ? "register" : "login");
      document.getElementById("authPopupModal").classList.add("open");
      setTimeout(() => {
        const inp = document.getElementById(initialMode === "register" ? "popRegEmail" : "popLoginEmail");
        if (inp) inp.focus();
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
      if (welcomeMsg) toast(welcomeMsg);
      if (typeof cb === "function") {
        cb();
      }
    }

    async function submitPopupLogin(e) {
      e.preventDefault();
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
          showPopupAuthError(data.error || "Invalid email or password.");
        }
      } finally {
        btn.disabled = false;
      }
    }

    async function submitPopupRegister(e) {
      e.preventDefault();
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
        toast(curr === "LBP"
          ? `Display currency set to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)`
          : "Display currency set to US Dollars ($ USD)");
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
        toast(data.action === "saved"
          ? `Saved ${data.venueName} to your Dashboard shortlist!`
          : `Removed ${data.venueName} from shortlist.`);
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
      if (p) return { code: p.id, name: p.name, city: p.city || "Lebanon" };
      const v = app.venues.find(x => x.id === code);
      if (v) return { code: v.id, name: v.name, city: v.region || "Lebanon" };
      const pt = getMapPointsForRole().find(x => x.id === code && !x.isPrivateCustom);
      if (pt) return { code: pt.id, name: pt.name, city: pt.region || "Lebanon" };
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
      if (!meta) return;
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
      if (!w) return;
      const msgs = (w.providerMessages || []).filter(m => m.providerCode === activeChatTarget.code);
      if (!msgs.length) {
        logEl.innerHTML = `<p class="map-s75">Start your private 3a2belkon conversation with <strong>${escapeHtml(activeChatTarget.name)}</strong> below. All quotes &amp; Raaboun terms stay inside 3a2belkon.</p>`;
        return;
      }
      logEl.innerHTML = msgs.map(m => {
        const isCouple = m.sender === "couple";
        const bubbleStyle = isCouple
          ? "background:var(--cedar); color:#FFFFFF; align-self:flex-end;"
          : "background:var(--paper-warm); color:var(--ink); border:1px solid var(--line); align-self:flex-start;";
        return `<div style="${bubbleStyle} padding:8px 12px; border-radius:6px; max-width:86%;">
          <div>${escapeHtml(m.body)}</div>
          <div class="map-s76">${isCouple ? "You" : escapeHtml(m.providerName)} · ${escapeHtml(m.sentAt)}</div>
        </div>`;
      }).join("");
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
      if (!message || !activeChatTarget.code) return;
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

    let _lastAutoLiveCity = null;

    async function autoLoadAvailableVenues() {
      const regToken = (app.parsedDomainTokens || []).find(t => t.kind === "Region");
      const targetCities = regToken ? [regToken.label] : ["Byblos", "Batroun", "Beirut", "Jounieh"];
      const cacheKey = targetCities.join("|");
      if (_lastAutoLiveCity === cacheKey && mapView.livePlaces.length > 0) return;
      _lastAutoLiveCity = cacheKey;

      try {
        const responses = await Promise.all(
          targetCities.map(c =>
            fetch(`/api/geoapify/places?city=${encodeParam(c)}`, {
              headers: { "Accept": "application/json" }
            }).then(r => r.json()).catch(() => null)
          )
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
      } catch (_) {
        // Catalog venues are already rendered
      }
    }

    document.addEventListener("click", e => {
      if (!e.target.closest("#domainInputShell")) {
        closeDomainSuggestions();
      }
      const target = e.target.closest("[data-action]");
      if (!target) return;
      const action = target.getAttribute("data-action");
      const id = target.getAttribute("data-id") || "";

      if (action === "pick-domain-field") {
        domainBuilder.activeFieldKey = target.getAttribute("data-field") || null;
        domainBuilder.justAddedLabel = "";
        renderDomainSuggestions();
      } else if (action === "back-domain-fields") {
        domainBuilder.activeFieldKey = null;
        renderDomainSuggestions();
      } else if (action === "add-domain-value") {
        addValueToDomainAndSuggestAgain(
          target.getAttribute("data-expr") || "",
          target.getAttribute("data-label") || ""
        );
      } else if (action === "remove-domain-chip") {
        removeDomainChipAtIndex(Number(target.getAttribute("data-idx")));
      } else if (action === "close-domain-popover") {
        closeDomainSuggestions();
      } else if (action === "click-pin") {
        selectVenueAndOpenRightTab(id, false);
      } else if (action === "inspect-on-map") {
        selectVenueAndOpenRightTab(id, true);
      } else if (action === "zoom-selected") {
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
        if (document.getElementById("authPopupModal").classList.contains("open")) {
          closeAuthPopupModal();
          return;
        }
        if (document.getElementById("providerChatModal").classList.contains("open")) {
          closeProviderChatModal();
          return;
        }
        closeDomainSuggestions();
        if (mapView.listOpen) setPullUpListOpen(false);
        else closeVenueRightTab();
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
    renderMapViewport();
    renderPullUpListCards();
    renderVenueRightTab();
    autoLoadAvailableVenues();
