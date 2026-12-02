(() => {
  const byId = id => document.getElementById(id);
  const text = (id, t) => { byId(id).textContent = t; };
  const E = escapeHtml;
  const isLbp = () => app.currency === "LBP";
  let provider = (app.providers[0] && app.providers[0].id) || "p1";

  // ---------- helpers ----------
  // POST, store the returned couple, re-render. Returns the response data.
  async function act(path, body = {}, okMsg, failMsg) {
    const { data } = await apiPost(path, body);
    if (data.ok && data.couple) {
      app.couple = data.couple;
      if (Array.isArray(data.venues)) app.venues = data.venues;
      render();
      if (okMsg) toast(okMsg);
    } else if (failMsg) {
      toast(data.error || failMsg);
    }
    return data;
  }

  const btn = (action, data, label, aria = "") =>
    `<button type="button" class="preset-tag" data-action="${action}" ${data}${aria ? ` aria-label="${aria}"` : ""}>${label}</button>`;
  const del = (action, id, aria) => btn(action, `data-dbid="${Number(id)}"`, "✕", aria);
  const chat = id => btn("open-chat", `data-id="${E(safeId(id))}"`, "💬 Message");
  const rows = (id, list, cols, empty) => {
    byId(id).innerHTML = list.length ? list.join("") : `<tr><td colspan="${cols}" class="empty">${empty}</td></tr>`;
  };
  const card = (name, pillCls, pill, sub, actions) =>
    `<article class="list-card"><div><strong>${E(name)}</strong> <span class="pill ${pillCls}">${pill}</span><p class="muted">${E(sub)}</p></div><div class="row-actions">${actions}</div></article>`;
  const mapLink = id => `<a href="/map?venue=${E(encodeParam(id))}" class="preset-tag">📍 Show on Map</a>`;

  function setTab(tab) {
    app.activeTab = tab;
    document.querySelectorAll(".at-tab").forEach(a => a.classList.toggle("active", a.dataset.tab === tab));
    document.querySelectorAll(".atelier-panel").forEach(p => p.classList.toggle("active", p.id === `panel-${tab}`));
  }

  function syncPlaceholders() {
    const lbp = byId("bCurrency").value === "LBP", r = lbp ? app.lbpRate : 1;
    text("bEstLbl", lbp ? "Estimated (LBP ل.ل.)" : "Estimated ($ USD)");
    text("bActLbl", lbp ? "Actual (LBP ل.ل.)" : "Actual ($ USD)");
    byId("bEst").placeholder = String(2500 * r);
    byId("bAct").placeholder = String(2400 * r);
  }

  // ---------- render ----------
  function render() {
    renderHeaderAccountSlot({ signOutRedirect: "/" });
    const w = currentWedding();
    if (!w) return window.location.assign("/auth?next=/dashboard");
    byId("aiFab").classList.add("ready");

    const saved = (w.savedVenues || []).map(id => app.venues.find(v => v.id === id)).filter(Boolean);
    const custom = w.customVenues || [], guests = w.guests || [], budget = w.budget || [];
    const bookings = w.bookings || [], msgs = w.providerMessages || [];
    const attending = guests.filter(g => g.status === "attending");
    const seats = attending.reduce((s, g) => s + 1 + Number(g.plus || 0), 0);
    const spent = budget.reduce((s, b) => s + Number(b.act || 0), 0);
    const pct = Math.min(100, Math.round((spent / Math.max(1, w.budgetUsd)) * 100));
    const quota = `${w.chatCountToday}/${w.dailyAiLimit || 15}`;

    text("coupleHeading", `${w.couple}'s Wedding Atelier`);
    text("coupleMeta", `${w.date} · ${w.city}, Lebanon · Target Budget ${formatMoney(w.budgetUsd)}`);
    text("aiQuota", `Daily Quota: ${quota} prompts used`);

    byId("kpiGrid").innerHTML = [
      ["Shortlisted Venues", saved.length + custom.length, `${saved.length} directory · ${custom.length} custom`],
      ["Confirmed Seats", `${seats} Seats`, `${attending.length} attending of ${guests.length} households`],
      ["Actual vs. Target Budget", formatMoneyCompact(spent), `${pct}% of ${formatMoneyCompact(w.budgetUsd)} target`],
      ["Bookings & AI Concierge", `${bookings.length} Active`, `AI Concierge: ${quota} today`]
    ].map(([l, v, s]) => `<article class="kpi-card"><span class="kpi-label">${E(l)}</span><div class="kpi-value">${E(String(v))}</div><p class="kpi-sub">${E(s)}</p></article>`).join("");

    // Shortlist
    const savedHtml = saved.map(v => card(v.name, "pill-green", "Directory Estate",
      `${v.region} · ${v.cap} · From ${formatMoney(v.usd)}`,
      mapLink(v.id) + chat(v.id) + btn("remove-saved", `data-id="${E(safeId(v.id))}"`, "✕", "Remove venue")));
    const customHtml = custom.map(c => card(c.name, "pill-amber", "Custom Venue · No Platform Contact",
      `${c.town} ${hasCoords(c) ? `(${Number(c.lat).toFixed(4)}, ${Number(c.lon).toFixed(4)})` : ""} · ${c.notes}`,
      mapLink(c.id) + del("remove-custom", c.dbId, "Delete custom venue")));
    byId("shortlistBox").innerHTML = savedHtml.concat(customHtml).join("") ||
      `<p class="empty">No saved estates yet. Browse the <a href="/map">map</a> or add a private property.</p>`;

    // Guests
    text("rsvpStats", `${attending.length} attending households · ${seats} confirmed seats (${guests.length} invited)`);
    const badge = byId("rsvpBadge");
    badge.className = `pill ${w.rsvpOpen ? "pill-green" : "pill-red"}`;
    badge.textContent = `/rsvp/${w.rsvpToken} · ${w.rsvpOpen ? "Open" : "Closed"}`;
    text("rsvpToggle", w.rsvpOpen ? "🔒 Close RSVP Link" : "🔓 Re-Open RSVP Link");
    byId("rsvpLink").href = `/rsvp/${encodeParam(w.rsvpToken)}`;
    const guestPill = { attending: "pill-green", declined: "pill-red" };
    rows("guestRows", guests.map(g => `<tr>
      <td><strong>${E(g.name)}</strong></td><td class="mono">${E(g.phone)}</td>
      <td><span class="pill ${guestPill[g.status] || "pill-amber"}">${E(g.status)}</span></td>
      <td>${g.status === "attending" ? 1 + Number(g.plus) : 0}</td><td>${E(g.diet)}</td>
      <td>${del("delete-guest", g.id, "Remove guest")}</td></tr>`), 6, "No guests added yet.");

    // Budget
    text("budgetTotals", `${formatMoney(spent)} Actual / ${formatMoney(w.budgetUsd)} Target (${pct}%)`);
    byId("meterFill").style.width = `${pct}%`;
    byId("meter").setAttribute("aria-valuenow", String(pct));
    text("thEst", `Est. (${app.currency})`);
    text("thAct", `Actual (${app.currency})`);
    rows("budgetRows", budget.map(b => `<tr>
      <td>${E(b.cat)}</td><td><strong>${E(b.item)}</strong></td>
      <td>${formatDualMoneyHtml(b.est)}</td><td>${formatDualMoneyHtml(b.act)}</td>
      <td><button type="button" class="pill pill-btn ${b.stage === "Settled" ? "pill-green" : "pill-amber"}" data-action="cycle-budget" data-dbid="${Number(b.id)}" title="Click to cycle stage">${E(b.stage)} ↻</button></td>
      <td>${del("delete-budget", b.id, "Delete expense line")}</td></tr>`), 6, "No expense or Raaboun lines yet.");

    // Bookings
    text("thBk", `Est. (${app.currency})`);
    text("provEstLbl", isLbp() ? "Estimated Quote (LBP ل.ل.)" : "Estimated Quote ($ USD)");
    const statusOpts = bk => ["requested", "contacted", "confirmed", "cancelled"]
      .map(s => `<option value="${s}" ${bk.status === s ? "selected" : ""}>${s}</option>`).join("");
    rows("bookingRows", bookings.map(bk => `<tr>
      <td>${E(bk.type)}</td><td><strong>${E(bk.name)}</strong></td><td>${E(bk.date)}</td>
      <td>${formatDualMoneyHtml(bk.usd)}</td>
      <td>${bk.isCustomProvider ? `<span class="pill pill-amber">Custom</span>` : chat(bk.providerCode)}</td>
      <td><select class="status-select" data-action="booking-status" data-dbid="${Number(bk.id)}" aria-label="Status for ${E(bk.name)}">${statusOpts(bk)}</select></td>
      <td>${del("delete-booking", bk.id, "Remove booking")}</td></tr>`), 7, "No venue or vendor bookings yet.");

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
    byId("roster").innerHTML = desk.map(d => {
      const n = msgs.filter(m => m.providerCode === d.id).length;
      return `<li><button type="button" class="roster-btn ${provider === d.id ? "active" : ""}" data-action="select-provider" data-id="${E(safeId(d.id))}">
        <span><strong>${E(d.name)}</strong><small>${E(d.sub)}</small></span>
        <span class="pill ${n ? "pill-green" : "pill-amber"}">${n} msg</span></button></li>`;
    }).join("");

    const current = desk.find(d => d.id === provider) || desk[0];
    if (current) {
      provider = current.id;
      text("threadTitle", current.name);
      const thread = msgs.filter(m => m.providerCode === current.id);
      const log = byId("thread");
      log.innerHTML = thread.map(m => {
        const me = m.sender === "couple";
        return `<div class="msg ${me ? "me" : "them"}">${E(m.body)}<small>${me ? "You" : E(m.providerName)} · ${E(m.sentAt)}</small></div>`;
      }).join("") || `<p class="muted">No messages with ${E(current.name)} yet. All communication stays inside 3a2belkon.</p>`;
      log.scrollTop = log.scrollHeight;
    }
  }

  // ---------- AI concierge ----------
  function bubble(t, variant = "") {
    const log = byId("aiLog"), p = document.createElement("p");
    p.className = `bubble ${variant}`;
    p.textContent = t;
    log.appendChild(p);
    log.scrollTop = log.scrollHeight;
  }

  async function sendAi() {
    const inp = byId("aiInput"), prompt = inp.value.trim();
    if (!prompt) return;
    const { data } = await apiPost("/chat", { prompt });
    const w = currentWedding();
    if (w && typeof data.chatCountToday === "number") { w.chatCountToday = data.chatCountToday; render(); }
    if (!data.ok) return bubble(data.error || "Could not process prompt.", data.piiBlocked ? "warn" : "error");
    bubble(prompt, "user");
    inp.value = "";
    bubble(data.reply);
  }

  // ---------- forms (keyed by data-form) ----------
  const vals = f => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));
  const forms = {
    venue: f => { const v = vals(f); return act("/shortlist/custom", { name: v.name, town: v.town, notes: v.notes || "Private family property" }, "Custom venue added to your shortlist.", "Could not save custom venue."); },
    guest: f => { const v = vals(f); return act("/guests/add", { name: v.name, phone: v.phone, status: v.status, plus_ones: Number(v.plus_ones) || 0, dietary_notes: v.dietary_notes || "None" }, `Added ${v.name} to your guest list.`, "Could not add guest."); },
    budget: f => { const v = vals(f); return act("/budget/add", { category: v.category, currency: v.currency, title: v.title, estimated: Number(v.est) || 0, actual: Number(v.act) || 0, stage: v.stage }, "Expense line saved.", "Could not save expense."); },
    provider: f => { const v = vals(f); return act("/bookings/custom-provider", { name: v.name, category: v.category || "Custom Vendor", estimated_amount: Number(v.est) || 0, currency: app.currency }, `Added custom provider "${v.name}".`, "Could not save custom provider."); },
    message: async f => {
      const message = vals(f).message;
      if (!message) return;
      const v = app.venues.find(x => x.id === provider);
      const d = await act("/messages/provider", { provider_code: provider, target_name: v ? v.name : "", target_city: v ? v.region : "Lebanon", message }, null, "Could not send message.");
      if (d.ok) toast(`Message sent to ${d.providerName} on 3a2belkon!`);
      return d;
    },
    ai: () => { sendAi(); }
  };

  document.addEventListener("submit", async e => {
    const name = e.target.dataset.form;
    if (!forms[name]) return;
    e.preventDefault();
    const d = await forms[name](e.target);
    if (d && d.ok) {
      e.target.reset();
      if (name === "budget") { byId("bCurrency").value = app.currency; syncPlaceholders(); }
    }
  });

  // ---------- clicks ----------
  const POSTS = {
    "remove-custom": id => `/shortlist/${id}/delete`,
    "delete-guest": id => `/guests/${id}/delete`,
    "cycle-budget": id => `/budget/${id}/cycle`,
    "delete-budget": id => `/budget/${id}/delete`,
    "delete-booking": id => `/bookings/${id}/delete`
  };

  document.addEventListener("click", e => {
    const t = e.target.closest("[data-action]");
    if (!t || t.tagName === "SELECT") return;
    const { action, id = "", dbid } = t.dataset;
    if (POSTS[action]) return act(POSTS[action](dbid));
    if (action === "remove-saved") return act("/shortlist/toggle", { venue_code: id });
    if (action === "toggle-rsvp") return act("/wedding/rsvp-toggle", {}, "RSVP link updated.");
    if (action === "rotate-rsvp") return act("/wedding/rsvp-rotate", {}, "Invitation link regenerated.");
    if (action === "select-provider") { provider = id; render(); }
    else if (action === "open-chat" && id) {
      provider = id;
      setTab("messages");
      history.pushState(null, "", "/dashboard?tab=messages");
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
      if (rate < 1000) return;
      const { data } = await apiPost("/preferences/currency", { currency: app.currency, lbp_rate: rate });
      if (data.ok) { app.lbpRate = data.lbpRate; render(); toast(`Updated exchange rate: 1 USD = ${app.lbpRate.toLocaleString()} LBP`); }
    } else if (t.dataset.action === "booking-status") {
      const d = await act(`/bookings/${t.dataset.dbid}/status`, { status: t.value }, `Updated booking status to "${t.value}".`, "Could not update booking status.");
      if (!d.ok) render();
    } else if (t.id === "bCurrency") {
      syncPlaceholders();
    }
  });

  window.pageHandlesCurrency = true;   // utils.js: the dashboard switches currency itself (no reload)
  document.querySelectorAll(".curr-btn").forEach(b => b.addEventListener("click", async () => {
    const { data } = await apiPost("/preferences/currency", { currency: b.dataset.curr });
    if (!data.ok) return;
    app.currency = data.currency;
    byId("bCurrency").value = app.currency;
    syncPlaceholders();
    render();
    toast(isLbp() ? `Switched display to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)` : "Switched display to US Dollars ($ USD)");
  }));

  byId("lbpRate").value = String(app.lbpRate);
  setTab(app.activeTab);
  render();
})();
