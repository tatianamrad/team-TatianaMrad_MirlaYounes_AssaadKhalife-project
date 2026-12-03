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

  function makeListCard(name, pillCls, pillText, sub, actionNodes) {
    return domEl(
      "article",
      { className: "list-card" },
      domEl(
        "div",
        null,
        domEl("strong", null, name),
        " ",
        domEl("span", { className: `pill ${pillCls}` }, pillText),
        domEl("p", { className: "muted" }, sub)
      ),
      domEl("div", { className: "row-actions" }, ...actionNodes)
    );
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

  function syncPlaceholders() {
    const lbp = byId("bCurrency").value === "LBP";
    const r = lbp ? app.lbpRate : 1;
    setText("bEstLbl", lbp ? "Estimated (LBP ل.ل.)" : "Estimated ($ USD)");
    setText("bActLbl", lbp ? "Actual (LBP ل.ل.)" : "Actual ($ USD)");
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
    const pct = Math.min(100, Math.round((spent / Math.max(1, w.budgetUsd)) * 100));
    const quota = `${w.chatCountToday}/${w.dailyAiLimit || 15}`;

    setText("coupleHeading", `${w.couple}'s Wedding Atelier`);
    setText("coupleMeta", `${w.date} · ${w.city}, Lebanon · Target Budget ${formatMoney(w.budgetUsd)}`);
    setText("aiQuota", `Daily Quota: ${quota} prompts used`);

    const kpis = [
      ["Shortlisted Venues", saved.length + custom.length, `${saved.length} directory · ${custom.length} custom`],
      ["Confirmed Seats", `${seats} Seats`, `${attending.length} attending of ${guests.length} households`],
      ["Actual vs. Target Budget", formatMoneyCompact(spent), `${pct}% of ${formatMoneyCompact(w.budgetUsd)} target`],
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
    const savedCards = saved.map(v =>
      makeListCard(
        v.name,
        "pill-green",
        "Directory Estate",
        `${v.region} · ${v.cap} · From ${formatMoney(v.usd)}`,
        [makeMapLink(v.id), makeChatBtn(v.id), makeActionBtn("remove-saved", { id: safeId(v.id) }, "✕", "Remove venue")]
      )
    );
    const customCards = custom.map(c =>
      makeListCard(
        c.name,
        "pill-amber",
        "Custom Venue · No Platform Contact",
        `${c.town} ${hasCoords(c) ? `(${Number(c.lat).toFixed(4)}, ${Number(c.lon).toFixed(4)})` : ""} · ${c.notes}`,
        [makeMapLink(c.id), makeDeleteBtn("remove-custom", c.dbId, "Delete custom venue")]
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
          domEl("td", null, makeDeleteBtn("delete-guest", g.id, "Remove guest"))
        )
      ),
      6,
      "No guests added yet."
    );

    // Budget
    setText("budgetTotals", `${formatMoney(spent)} Actual / ${formatMoney(w.budgetUsd)} Target (${pct}%)`);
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
          domEl("td", null, makeDeleteBtn("delete-budget", b.id, "Delete expense line"))
        )
      ),
      6,
      "No expense or Raaboun lines yet."
    );

    // Bookings
    setText("thBk", `Est. (${app.currency})`);
    setText("provEstLbl", isLbp() ? "Estimated Quote (LBP ل.ل.)" : "Estimated Quote ($ USD)");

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

  function bubble(t, variant = "") {
    const log = byId("aiLog");
    const p = domEl("p", { className: `bubble ${variant}`.trim() }, t);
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
    guest: f => {
      const v = vals(f);
      return act(
        "/guests/add",
        { name: v.name, phone: v.phone, status: v.status, plus_ones: Number(v.plus_ones) || 0, dietary_notes: v.dietary_notes || "None" },
        `Added ${v.name} to your guest list.`,
        "Could not add guest."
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
    const t = e.target.closest("[data-action]");
    if (!t || t.tagName === "SELECT") {
      return;
    }
    const { action, id = "", dbid } = t.dataset;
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
