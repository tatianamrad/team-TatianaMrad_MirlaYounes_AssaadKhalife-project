/*
 * static/js/dashboard.js -- Couple Planning Atelier controller (zero innerHTML).
 */
(() => {
  const byId = id => document.getElementById(id);
  const setText = (id, t) => {
    const el = byId(id);
    if (el) {
      el.textContent = t;
    }
  };
  const isLbp = () => app.currency === "LBP";
  let provider = (app.providers[0] && app.providers[0].id) || "p1";

  async function act(path, body = {}, okMsg, failMsg) {
    const { data } = await apiPost(path, body);
    if (data.ok && data.couple) {
      app.couple = data.couple;
      if (Array.isArray(data.venues)) {
        app.venues = data.venues;
      }
      render();
      if (okMsg) {
        toast(okMsg);
      }
    } else if (failMsg) {
      toast(data.error || failMsg);
    }
    return data;
  }

  function makeActionBtn(action, datasetExtra, label, aria = "") {
    return domEl(
      "button",
      {
        type: "button",
        className: "preset-tag",
        dataset: { action, ...datasetExtra },
        "aria-label": aria || null
      },
      label
    );
  }

  function makeDeleteBtn(action, dbId, aria) {
    return makeActionBtn(action, { dbid: Number(dbId) }, "✕", aria);
  }

  function makeChatBtn(id) {
    return makeActionBtn("open-chat", { id: safeId(id) }, "Message");
  }

  function makeMapLink(id) {
    return domEl("a", { href: `/map?venue=${encodeParam(id)}`, className: "preset-tag" }, "Show on Map");
  }

  function makeListCard(name, pills, sub, notesText, actionNodes) {
    const pillSpans = [];
    for (const [pillCls, pillText] of pills) {
      pillSpans.push(" ");
      pillSpans.push(domEl("span", { className: `pill ${pillCls}` }, pillText));
    }
    return domEl(
      "article",
      { className: "list-card" },
      domEl(
        "div",
        null,
        domEl("strong", null, name),
        ...pillSpans,
        domEl("p", { className: "muted" }, sub),
        notesText ? domEl("p", { className: "shortlist-notes" }, `Notes: ${notesText}`) : null
      ),
      domEl("div", { className: "row-actions" }, ...actionNodes)
    );
  }

  const SHORTLIST_STATUS_LABELS = {
    shortlisted: "Shortlisted",
    visited: "Visited",
    top_choice: "Top Choice",
    ruled_out: "Ruled Out"
  };

  function shortlistStatusPill(status, rating) {
    const label = SHORTLIST_STATUS_LABELS[status] || "Shortlisted";
    const stars = rating ? ` · ${rating}★` : "";
    const cls = status === "top_choice" ? "pill-green" : status === "ruled_out" ? "pill-red" : "pill-subtle";
    return [cls, `${label}${stars}`];
  }

  function setTableRows(tbodyId, rowNodes, colCount, emptyText) {
    const tbody = byId(tbodyId);
    if (!tbody) {
      return;
    }
    if (rowNodes.length > 0) {
      tbody.replaceChildren(...rowNodes);
    } else {
      tbody.replaceChildren(
        domEl("tr", null, domEl("td", { colspan: colCount, className: "empty" }, emptyText))
      );
    }
  }

  function setTab(tab) {
    app.activeTab = tab;
    document.querySelectorAll(".at-tab").forEach(a => a.classList.toggle("active", a.dataset.tab === tab));
    document.querySelectorAll(".atelier-panel").forEach(p => p.classList.toggle("active", p.id === `panel-${tab}`));
  }

  function setCurrencyFieldLabel(id, prefix, lbp) {
    const el = byId(id);
    if (!el) {
      return;
    }
    if (lbp) {
      el.replaceChildren(`${prefix} (LBP `, domEl("bdi", { lang: "ar" }, "ل.ل."), ")");
    } else {
      el.textContent = `${prefix} ($ USD)`;
    }
  }

  function syncPlaceholders() {
    const lbp = byId("bCurrency").value === "LBP";
    const r = lbp ? app.lbpRate : 1;
    setCurrencyFieldLabel("bEstLbl", "Estimated", lbp);
    setCurrencyFieldLabel("bActLbl", "Actual", lbp);
    byId("bEst").placeholder = String(2500 * r);
    byId("bAct").placeholder = String(2400 * r);
  }

  function render() {
    renderHeaderAccountSlot({ signOutRedirect: "/" });
    const w = currentWedding();
    if (!w) {
      window.location.assign("/auth?next=/dashboard");
      return;
    }
    byId("aiFab").classList.add("ready");

    const saved = (w.savedVenues || []).map(id => app.venues.find(v => v.id === id)).filter(Boolean);
    const custom = w.customVenues || [];
    const guests = w.guests || [];
    const budget = w.budget || [];
    const bookings = w.bookings || [];
    const msgs = w.providerMessages || [];
    const attending = guests.filter(g => g.status === "attending");
    const seats = attending.reduce((s, g) => s + 1 + Number(g.plus || 0), 0);
    const spent = budget.reduce((s, b) => s + Number(b.act || 0), 0);
    const hasTargetBudget = Number(w.budgetUsd) > 0;
    const pct = hasTargetBudget ? Math.min(100, Math.round((spent / w.budgetUsd) * 100)) : 0;
    const quota = `${w.chatCountToday}/${w.dailyAiLimit || 15}`;
    const dateLabel = w.date && w.date !== "TBD" ? w.date : "Date TBD";
    const cityLabel = w.city && w.city !== "All of Lebanon" ? `${w.city}, Lebanon` : "All of Lebanon";
    const budgetLabel = hasTargetBudget ? `Target Budget ${formatMoney(w.budgetUsd)}` : "Target Budget TBD";

    setText("coupleHeading", `${w.couple}'s Wedding Atelier`);
    setText("coupleMeta", `${dateLabel} · ${cityLabel} · ${budgetLabel}`);
    setText("aiQuota", `Daily Quota: ${quota} prompts used`);

    const kpis = [
      ["Shortlisted Venues", saved.length + custom.length, `${saved.length} directory · ${custom.length} custom`],
      ["Confirmed Seats", `${seats} Seats`, `${attending.length} attending of ${guests.length} households`],
      [
        "Actual vs. Target Budget",
        formatMoneyCompact(spent),
        hasTargetBudget ? `${pct}% of ${formatMoneyCompact(w.budgetUsd)} target` : "Set target budget in Profile"
      ],
      ["Bookings & AI Concierge", `${bookings.length} Active`, `AI Concierge: ${quota} today`]
    ];
    byId("kpiGrid").replaceChildren(
      ...kpis.map(([label, val, sub]) =>
        domEl(
          "article",
          { className: "kpi-card" },
          domEl("span", { className: "kpi-label" }, label),
          domEl("div", { className: "kpi-value" }, String(val)),
          domEl("p", { className: "kpi-sub" }, sub)
        )
      )
    );

    // Shortlist
    const details = w.savedVenueDetails || [];
    const savedCards = saved.map(v => {
      const sv = details.find(d => d.source === "directory" && d.venueCode === v.id);
      const actions = [makeMapLink(v.id), makeChatBtn(v.id)];
      if (sv) {
        actions.push(makeActionBtn("edit-shortlist", { dbid: Number(sv.id) }, "Edit", `Edit notes for ${v.name}`));
      }
      actions.push(makeActionBtn("remove-saved", { id: safeId(v.id) }, "✕", "Remove venue"));
      return makeListCard(
        v.name,
        [["pill-green", "Directory Estate"], shortlistStatusPill(sv && sv.status, sv && sv.rating)],
        `${v.region} · ${v.cap} · From ${formatMoney(v.usd)}`,
        sv && sv.notes ? sv.notes : "",
        actions
      );
    });
    const customCards = custom.map(c =>
      makeListCard(
        c.name,
        [["pill-amber", "Custom Venue"], shortlistStatusPill(c.status, c.rating)],
        `${c.town} ${hasCoords(c) ? `(${Number(c.lat).toFixed(4)}, ${Number(c.lon).toFixed(4)})` : ""}`.trim(),
        c.notes || "",
        [
          makeMapLink(c.id),
          makeActionBtn("edit-shortlist", { dbid: Number(c.dbId) }, "Edit", `Edit notes for ${c.name}`),
          makeDeleteBtn("remove-custom", c.dbId, "Delete custom venue")
        ]
      )
    );
    const allShortlist = savedCards.concat(customCards);
    if (allShortlist.length > 0) {
      byId("shortlistBox").replaceChildren(...allShortlist);
    } else {
      byId("shortlistBox").replaceChildren(
        domEl(
          "p",
          { className: "empty" },
          "No saved estates yet. Browse the ",
          domEl("a", { href: "/map" }, "map"),
          " or add a private property."
        )
      );
    }

    // Guests
    setText("rsvpStats", `${attending.length} attending households · ${seats} confirmed seats (${guests.length} invited)`);
    const badge = byId("rsvpBadge");
    badge.className = `pill ${w.rsvpOpen ? "pill-green" : "pill-red"}`;
    badge.textContent = `/rsvp/${w.rsvpToken} · ${w.rsvpOpen ? "Open" : "Closed"}`;
    setText("rsvpToggle", w.rsvpOpen ? "Close RSVP Link" : "Re-Open RSVP Link");
    byId("rsvpLink").href = `/rsvp/${encodeParam(w.rsvpToken)}`;

    const guestPill = { attending: "pill-green", declined: "pill-red" };
    setTableRows(
      "guestRows",
      guests.map(g =>
        domEl(
          "tr",
          null,
          domEl("td", null, domEl("strong", null, g.name)),
          domEl("td", { className: "mono" }, g.phone),
          domEl("td", null, domEl("span", { className: `pill ${guestPill[g.status] || "pill-amber"}` }, g.status)),
          domEl("td", null, String(g.status === "attending" ? 1 + Number(g.plus) : 0)),
          domEl("td", null, g.diet),
          domEl(
            "td",
            null,
            domEl(
              "div",
              { className: "row-actions" },
              makeActionBtn("edit-guest", { dbid: Number(g.id) }, "Edit", `Edit ${g.name}`),
              makeDeleteBtn("delete-guest", g.id, "Remove guest")
            )
          )
        )
      ),
      6,
      "No guests added yet."
    );

    // Budget
    setText(
      "budgetTotals",
      hasTargetBudget
        ? `${formatMoney(spent)} Actual / ${formatMoney(w.budgetUsd)} Target (${pct}%)`
        : `${formatMoney(spent)} Actual · Target Budget TBD`
    );
    byId("meterFill").style.setProperty("--meter-pct", `${pct}%`);
    byId("meter").setAttribute("aria-valuenow", String(pct));
    setText("thEst", `Est. (${app.currency})`);
    setText("thAct", `Actual (${app.currency})`);

    setTableRows(
      "budgetRows",
      budget.map(b =>
        domEl(
          "tr",
          null,
          domEl("td", null, b.cat),
          domEl("td", null, domEl("strong", null, b.item)),
          domEl("td", null, formatDualMoneyNode(b.est)),
          domEl("td", null, formatDualMoneyNode(b.act)),
          domEl(
            "td",
            null,
            domEl(
              "button",
              {
                type: "button",
                className: `pill pill-btn ${b.stage === "Settled" ? "pill-green" : "pill-amber"}`,
                dataset: { action: "cycle-budget", dbid: Number(b.id) },
                title: "Click to cycle stage"
              },
              `${b.stage} ↻`
            )
          ),
          domEl(
            "td",
            null,
            domEl(
              "div",
              { className: "row-actions" },
              makeActionBtn("edit-budget", { dbid: Number(b.id) }, "Edit", `Edit ${b.item}`),
              makeDeleteBtn("delete-budget", b.id, "Delete expense line")
            )
          )
        )
      ),
      6,
      "No expense or Raaboun lines yet."
    );

    // Bookings
    setText("thBk", `Est. (${app.currency})`);
    setCurrencyFieldLabel("provEstLbl", "Estimated Quote", isLbp());

    setTableRows(
      "bookingRows",
      bookings.map(bk => {
        const statusSelect = domEl(
          "select",
          {
            className: "status-select",
            name: `booking_status_${Number(bk.id)}`,
            dataset: { action: "booking-status", dbid: Number(bk.id) },
            "aria-label": `Status for ${bk.name}`
          },
          ...["requested", "contacted", "confirmed", "cancelled"].map(s =>
            domEl("option", { value: s, selected: bk.status === s }, s)
          )
        );
        return domEl(
          "tr",
          null,
          domEl("td", null, bk.type),
          domEl("td", null, domEl("strong", null, bk.name)),
          domEl("td", null, bk.date),
          domEl("td", null, formatDualMoneyNode(bk.usd)),
          domEl(
            "td",
            null,
            bk.isCustomProvider
              ? domEl("span", { className: "pill pill-amber" }, "Custom")
              : makeChatBtn(bk.providerCode)
          ),
          domEl("td", null, statusSelect),
          domEl("td", null, makeDeleteBtn("delete-booking", bk.id, "Remove booking"))
        );
      }),
      7,
      "No venue or vendor bookings yet."
    );

    // Messages
    const desk = [
      ...app.providers.map(p => ({ id: p.id, name: p.name, sub: `${p.cat} · ${formatMoney(p.price)} ${p.unit}` })),
      ...app.venues.map(v => ({ id: v.id, name: v.name, sub: `venue · From ${formatMoney(v.usd)}` }))
    ];
    msgs.forEach(m => {
      if (m.providerCode && !desk.some(d => d.id === m.providerCode)) {
        desk.push({ id: m.providerCode, name: m.providerName, sub: "3a2belkon Venue Desk" });
      }
    });

    byId("roster").replaceChildren(
      ...desk.map(d => {
        const n = msgs.filter(m => m.providerCode === d.id).length;
        return domEl(
          "li",
          null,
          domEl(
            "button",
            {
              type: "button",
              className: `roster-btn ${provider === d.id ? "active" : ""}`,
              dataset: { action: "select-provider", id: safeId(d.id) }
            },
            domEl("span", null, domEl("strong", null, d.name), domEl("small", null, d.sub)),
            domEl("span", { className: `pill ${n ? "pill-green" : "pill-amber"}` }, `${n} msg`)
          )
        );
      })
    );

    const current = desk.find(d => d.id === provider) || desk[0];
    if (current) {
      provider = current.id;
      setText("threadTitle", current.name);
      const thread = msgs.filter(m => m.providerCode === current.id);
      const log = byId("thread");
      if (thread.length > 0) {
        log.replaceChildren(
          ...thread.map(m => {
            const me = m.sender === "couple";
            return domEl(
              "div",
              { className: `msg ${me ? "me" : "them"}` },
              m.body,
              domEl("small", null, `${me ? "You" : m.providerName} · ${m.sentAt}`)
            );
          })
        );
      } else {
        log.replaceChildren(
          domEl("p", { className: "muted" }, `No messages with ${current.name} yet. All communication stays inside 3a2belkon.`)
        );
      }
      log.scrollTop = log.scrollHeight;
    }
  }

  const DASHBOARD_TAB_LABELS = {
    shortlist: "Venue Shortlist",
    guests: "Guest List & RSVP",
    budget: "Budget Tracker",
    bookings: "Bookings",
    messages: "Vendor Messages"
  };

  function normalizeChatHref(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) {
      return { href: "#", external: false };
    }
    if (trimmed.startsWith("/")) {
      return { href: safeInternalPath(trimmed, "#"), external: false };
    }
    try {
      const parsed = new URL(trimmed, window.location.origin);
      const isSameApp =
        parsed.origin === window.location.origin ||
        parsed.hostname.endsWith(".onrender.com") ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost";
      if (isSameApp) {
        const rel = `${parsed.pathname || "/"}${parsed.search || ""}${parsed.hash || ""}`;
        return { href: safeInternalPath(rel, "#"), external: false };
      }
      return { href: safeUrl(trimmed), external: true };
    } catch (_err) {
      return { href: "#", external: false };
    }
  }

  function friendlyChatLabel(href, explicitLabel = "") {
    const cleaned = String(explicitLabel || "").trim().replace(/^`+|`+$/g, "");
    if (cleaned && !/^https?:\/\//i.test(cleaned) && !cleaned.startsWith("/")) {
      return cleaned;
    }
    try {
      const parsed = new URL(href, window.location.origin);
      if (parsed.pathname === "/map") {
        const vCode = parsed.searchParams.get("venue");
        if (vCode) {
          const matched = app.venues.find(v => v.id === vCode);
          return matched ? matched.name : "View Venue on Map";
        }
        return "Venues Map";
      }
      if (parsed.pathname === "/dashboard") {
        const tab = parsed.searchParams.get("tab") || "";
        return DASHBOARD_TAB_LABELS[tab] || "Couple Dashboard";
      }
      if (parsed.pathname === "/venues") {
        return "Venues Directory";
      }
      if (parsed.pathname === "/services") {
        return "Vendors Directory";
      }
      if (parsed.pathname === "/profile") {
        return "My Profile";
      }
      if (parsed.pathname === "/onboarding") {
        return "Wedding Setup";
      }
      if (parsed.pathname === "/auth") {
        return "Account Sign In";
      }
      if (parsed.pathname.startsWith("/rsvp/")) {
        return "Guest RSVP Page";
      }
      if (parsed.pathname === "/") {
        return "3a2belkon Home";
      }
      if (parsed.origin !== window.location.origin && parsed.hostname) {
        return parsed.hostname.replace(/^www\./i, "");
      }
    } catch (_err) {
      // Fall through to default label
    }
    return "Open Link";
  }

  function buildChatLinkNode(rawUrl, explicitLabel = "") {
    const { href, external } = normalizeChatHref(rawUrl);
    if (href === "#") {
      return explicitLabel || rawUrl;
    }
    const label = friendlyChatLabel(href, explicitLabel);
    const attrs = { href, className: "chat-link" };
    if (external) {
      attrs.target = "_blank";
      attrs.rel = "noopener noreferrer";
    }
    return domEl("a", attrs, label);
  }

  function parseChatLineNodes(line) {
    const nodes = [];
    const tokenRe = /\[([^\]]+)\]\s*\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|\*\*([^*\n]+)\*\*|`?((?:https?:\/\/|\/(?:map|dashboard|venues|services|profile|rsvp|onboarding)\b)[^\s`<>"]*)`?/g;
    let lastIdx = 0;
    let match = tokenRe.exec(line);
    while (match !== null) {
      const fullMatch = match[0];
      const startIdx = match.index;
      if (startIdx > lastIdx) {
        nodes.push(line.slice(lastIdx, startIdx));
      }
      if (match[1] !== undefined && match[2] !== undefined) {
        nodes.push(buildChatLinkNode(match[2], match[1]));
      } else if (match[3] !== undefined) {
        nodes.push(domEl("strong", null, match[3]));
      } else if (match[4] !== undefined) {
        const prevChar = startIdx > 0 ? line[startIdx - 1] : "";
        const startsBareSlash = match[4].startsWith("/");
        if (startsBareSlash && /[A-Za-z0-9]/.test(prevChar)) {
          nodes.push(fullMatch);
        } else {
          let cleanRaw = match[4];
          let trailing = "";
          while (/[.,;:!?)]$/.test(cleanRaw)) {
            trailing = cleanRaw.slice(-1) + trailing;
            cleanRaw = cleanRaw.slice(0, -1);
          }
          nodes.push(buildChatLinkNode(cleanRaw, ""));
          if (trailing) {
            nodes.push(trailing);
          }
        }
      }
      lastIdx = startIdx + fullMatch.length;
      match = tokenRe.exec(line);
    }
    if (lastIdx < line.length) {
      nodes.push(line.slice(lastIdx));
    }
    return nodes;
  }

  function renderRichChatNodes(rawText) {
    const normalized = String(rawText || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
    const lines = normalized.split("\n");
    const children = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0) {
        children.push(domEl("br"));
      }
      children.push(...parseChatLineNodes(lines[i]));
    }
    return children;
  }

  function bubble(t, variant = "") {
    const log = byId("aiLog");
    const content = variant === "user" ? [String(t || "")] : renderRichChatNodes(t);
    const p = domEl("p", { className: `bubble ${variant}`.trim() }, ...content);
    log.appendChild(p);
    log.scrollTop = log.scrollHeight;
  }

  async function sendAi() {
    const inp = byId("aiInput");
    const prompt = inp.value.trim();
    if (!prompt) {
      return;
    }
    const { data } = await apiPost("/chat", { prompt });
    const w = currentWedding();
    if (w && typeof data.chatCountToday === "number") {
      w.chatCountToday = data.chatCountToday;
      render();
    }
    if (!data.ok) {
      bubble(data.error || "Could not process prompt.", data.piiBlocked ? "warn" : "error");
      return;
    }
    bubble(prompt, "user");
    inp.value = "";
    bubble(data.reply);
  }

  function syncBudgetEditCurrencyLabels() {
    const currEl = byId("beCurrency");
    if (!currEl) {
      return;
    }
    const lbp = currEl.value === "LBP";
    setCurrencyFieldLabel("beEstLbl", "Estimated", lbp);
    setCurrencyFieldLabel("beActLbl", "Actual", lbp);
  }

  function openModalDialog(id) {
    const dlg = byId(id);
    if (dlg && typeof dlg.showModal === "function" && !dlg.open) {
      dlg.showModal();
    }
  }

  function openShortlistEdit(rowId) {
    const w = currentWedding();
    if (!w) {
      return;
    }
    const sv = (w.savedVenueDetails || []).find(item => Number(item.id) === Number(rowId));
    if (!sv) {
      return;
    }
    byId("seRowId").value = String(sv.id);
    byId("shortlistEditForm").action = `/shortlist/${Number(sv.id)}/update`;
    setText("seVenueName", `${sv.name} · ${sv.town}`);
    byId("seStatus").value = sv.status || "shortlisted";
    byId("seRating").value = sv.rating ? String(sv.rating) : "";
    byId("seNotes").value = sv.notes || "";
    openModalDialog("shortlistEditDialog");
  }

  function openGuestEdit(guestId) {
    const w = currentWedding();
    if (!w) {
      return;
    }
    const g = (w.guests || []).find(item => Number(item.id) === Number(guestId));
    if (!g) {
      return;
    }
    byId("geGuestId").value = String(g.id);
    byId("guestEditForm").action = `/guests/${Number(g.id)}/edit`;
    byId("geName").value = g.name || "";
    byId("gePhone").value = g.phone || "";
    byId("geStatus").value = g.status || "pending";
    byId("gePlusOnes").value = String(Number(g.plus) || 0);
    byId("geDietary").value = g.diet && g.diet !== "None" ? g.diet : "";
    openModalDialog("guestEditDialog");
  }

  function openBudgetEdit(itemId) {
    const w = currentWedding();
    if (!w) {
      return;
    }
    const b = (w.budget || []).find(item => Number(item.id) === Number(itemId));
    if (!b) {
      return;
    }
    byId("beItemId").value = String(b.id);
    byId("budgetEditForm").action = `/budget/${Number(b.id)}/edit`;
    const catSel = byId("beCategory");
    catSel.querySelectorAll("option[data-dynamic='1']").forEach(opt => opt.remove());
    if (![...catSel.options].some(opt => opt.value === b.cat)) {
      catSel.appendChild(domEl("option", { value: b.cat, dataset: { dynamic: "1" } }, b.cat));
    }
    catSel.value = b.cat;
    const currSel = byId("beCurrency");
    currSel.value = app.currency;
    currSel.dataset.prevCurr = app.currency;
    syncBudgetEditCurrencyLabels();
    const mult = app.currency === "LBP" ? app.lbpRate : 1;
    byId("beTitle").value = b.item || "";
    byId("beEst").value = String(app.currency === "LBP" ? Math.round(Number(b.est || 0) * mult) : Number(b.est || 0));
    byId("beAct").value = String(app.currency === "LBP" ? Math.round(Number(b.act || 0) * mult) : Number(b.act || 0));
    byId("beStage").value = b.stage || "Planned";
    openModalDialog("budgetEditDialog");
  }

  for (const dialog of document.querySelectorAll("dialog.edit-dialog")) {
    let pressedOutside = false;
    const isOutside = ev => {
      const rect = dialog.getBoundingClientRect();
      return ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom;
    };
    dialog.addEventListener("pointerdown", ev => {
      pressedOutside = isOutside(ev);
    });
    dialog.addEventListener("pointerup", ev => {
      if (pressedOutside && isOutside(ev)) {
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });
  }

  const vals = f => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));
  const forms = {
    venue: f => {
      const v = vals(f);
      return act(
        "/shortlist/custom",
        { name: v.name, town: v.town, notes: v.notes || "Private family property" },
        "Custom venue added to your shortlist.",
        "Could not save custom venue."
      );
    },
    "shortlist-edit": f => {
      const v = vals(f);
      return act(
        `/shortlist/${Number(v.row_id)}/update`,
        { status: v.status, rating: v.rating || "", notes: v.notes || "" },
        "Shortlist notes and status updated.",
        "Could not update shortlist item."
      );
    },
    guest: f => {
      const v = vals(f);
      return act(
        "/guests/add",
        { name: v.name, phone: v.phone, status: v.status, plus_ones: Number(v.plus_ones) || 0, dietary_notes: v.dietary_notes || "None" },
        `Added ${v.name} to your guest list.`,
        "Could not add guest."
      );
    },
    "guest-edit": f => {
      const v = vals(f);
      return act(
        `/guests/${Number(v.guest_id)}/edit`,
        { name: v.name, phone: v.phone, status: v.status, plus_ones: Number(v.plus_ones) || 0, dietary_notes: v.dietary_notes || "None" },
        `Updated ${v.name}.`,
        "Could not update guest."
      );
    },
    budget: f => {
      const v = vals(f);
      return act(
        "/budget/add",
        { category: v.category, currency: v.currency, title: v.title, estimated: Number(v.est) || 0, actual: Number(v.act) || 0, stage: v.stage },
        "Expense line saved.",
        "Could not save expense."
      );
    },
    "budget-edit": f => {
      const v = vals(f);
      return act(
        `/budget/${Number(v.item_id)}/edit`,
        { category: v.category, currency: v.currency, title: v.title, estimated: Number(v.estimated) || 0, actual: Number(v.actual) || 0, stage: v.stage },
        "Expense line updated.",
        "Could not update expense."
      );
    },
    provider: f => {
      const v = vals(f);
      return act(
        "/bookings/custom-provider",
        { name: v.name, category: v.category || "Custom Vendor", estimated_amount: Number(v.est) || 0, currency: app.currency },
        `Added custom provider "${v.name}".`,
        "Could not save custom provider."
      );
    },
    message: async f => {
      const message = vals(f).message;
      if (!message) {
        return null;
      }
      const v = app.venues.find(x => x.id === provider);
      const d = await act(
        "/messages/provider",
        { provider_code: provider, target_name: v ? v.name : "", target_city: v ? v.region : "Lebanon", message },
        null,
        "Could not send message."
      );
      if (d && d.ok) {
        toast(`Message sent to ${d.providerName} on 3a2belkon!`);
      }
      return d;
    },
    ai: async () => {
      await sendAi();
      return null;
    }
  };

  document.addEventListener("submit", async e => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    const name = form.dataset.form;
    if (!name || !forms[name]) {
      return;
    }
    e.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const d = await forms[name](form);
    if (d && d.ok) {
      const parentDialog = form.closest("dialog");
      if (parentDialog && parentDialog.open) {
        parentDialog.close();
        return;
      }
      form.reset();
      if (name === "budget") {
        byId("bCurrency").value = app.currency;
        syncPlaceholders();
      }
    }
  });

  const POSTS = {
    "remove-custom": id => `/shortlist/${id}/delete`,
    "delete-guest": id => `/guests/${id}/delete`,
    "cycle-budget": id => `/budget/${id}/cycle`,
    "delete-budget": id => `/budget/${id}/delete`,
    "delete-booking": id => `/bookings/${id}/delete`
  };

  document.addEventListener("click", e => {
    const chatLink = e.target.closest("a.chat-link");
    if (chatLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      try {
        const dest = new URL(chatLink.getAttribute("href") || "", window.location.origin);
        if (dest.origin === window.location.origin && dest.pathname === "/dashboard") {
          const targetTab = dest.searchParams.get("tab") || "";
          if (targetTab && byId(`panel-${targetTab}`)) {
            e.preventDefault();
            setTab(targetTab);
            window.history.pushState(null, "", `/dashboard?tab=${encodeParam(targetTab)}`);
            return;
          }
        }
      } catch (_err) {
        // Allow standard anchor navigation
      }
    }

    const t = e.target.closest("[data-action]");
    if (!t || t.tagName === "SELECT") {
      return;
    }
    const { action, id = "", dbid } = t.dataset;
    if (action === "close-dialog") {
      const dlg = t.closest("dialog");
      if (dlg && dlg.open) {
        dlg.close();
      }
      return;
    }
    if (action === "edit-shortlist") {
      openShortlistEdit(dbid);
      return;
    }
    if (action === "edit-guest") {
      openGuestEdit(dbid);
      return;
    }
    if (action === "edit-budget") {
      openBudgetEdit(dbid);
      return;
    }
    if (POSTS[action]) {
      act(POSTS[action](dbid));
      return;
    }
    if (action === "remove-saved") {
      act("/shortlist/toggle", { venue_code: id });
      return;
    }
    if (action === "toggle-rsvp") {
      act("/wedding/rsvp-toggle", {}, "RSVP link updated.");
      return;
    }
    if (action === "rotate-rsvp") {
      act("/wedding/rsvp-rotate", {}, "Invitation link regenerated.");
      return;
    }
    if (action === "select-provider") {
      provider = id;
      render();
    } else if (action === "open-chat" && id) {
      provider = id;
      setTab("messages");
      window.history.pushState(null, "", "/dashboard?tab=messages");
      render();
      byId("msgInput").focus();
    } else if (action === "toggle-ai") {
      byId("aiFab").setAttribute("aria-expanded", String(byId("aiDrawer").classList.toggle("open")));
    } else if (action === "ai-preset") {
      byId("aiInput").value = t.dataset.prompt || "";
      sendAi();
    }
  });

  document.addEventListener("change", async e => {
    const t = e.target;
    if (t.id === "lbpRate") {
      const rate = Number(t.value);
      if (rate < 1000) {
        return;
      }
      const { data } = await apiPost("/preferences/currency", { currency: app.currency, lbp_rate: rate });
      if (data.ok) {
        app.lbpRate = data.lbpRate;
        render();
        toast(`Updated exchange rate: 1 USD = ${app.lbpRate.toLocaleString()} LBP`);
      }
    } else if (t.dataset && t.dataset.action === "booking-status") {
      const d = await act(
        `/bookings/${t.dataset.dbid}/status`,
        { status: t.value },
        `Updated booking status to "${t.value}".`,
        "Could not update booking status."
      );
      if (!d.ok) {
        render();
      }
    } else if (t.id === "bCurrency") {
      syncPlaceholders();
    } else if (t.id === "beCurrency") {
      const prev = t.dataset.prevCurr || "USD";
      const next = t.value;
      if (prev !== next) {
        const estEl = byId("beEst");
        const actEl = byId("beAct");
        const estVal = Number(estEl.value) || 0;
        const actVal = Number(actEl.value) || 0;
        if (next === "LBP") {
          estEl.value = String(Math.round(estVal * app.lbpRate));
          actEl.value = String(Math.round(actVal * app.lbpRate));
        } else {
          estEl.value = String(Number((estVal / app.lbpRate).toFixed(2)));
          actEl.value = String(Number((actVal / app.lbpRate).toFixed(2)));
        }
        t.dataset.prevCurr = next;
      }
      syncBudgetEditCurrencyLabels();
    }
  });

  window.pageHandlesCurrency = true;
  document.querySelectorAll(".curr-btn").forEach(b =>
    b.addEventListener("click", async () => {
      const { data } = await apiPost("/preferences/currency", { currency: b.dataset.curr });
      if (!data.ok) {
        return;
      }
      app.currency = data.currency;
      byId("bCurrency").value = app.currency;
      syncPlaceholders();
      render();
      toast(
        isLbp()
          ? `Switched display to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)`
          : "Switched display to US Dollars ($ USD)"
      );
    })
  );

  byId("lbpRate").value = String(app.lbpRate);
  setTab(app.activeTab);
  render();
})();
