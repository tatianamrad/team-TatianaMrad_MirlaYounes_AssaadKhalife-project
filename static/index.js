(() => {
  const byId = id => document.getElementById(id);
  const pop = byId("heroSuggest");
  const input = byId("heroInput");
  const chips = [];
  let activeKey = null;

  const opts = list => list.map(x => ({ label: x, expr: x }));
  const providers = cat => opts(app.providers.filter(p => p.cat === cat).map(p => p.name));
  const tree = () => [
    { key: "region", icon: "📍", title: "Region", values: opts(["Keserwan", "Byblos", "Batroun", "Beirut", "Mount Lebanon"]) },
    { key: "setting", icon: "🏛️", title: "Setting", values: opts(["Stone Château", "Coastal Cliff", "Cedar Mountain", "Heritage Palace"]) },
    { key: "traiteur", icon: "🍽️", title: "Traiteur", values: providers("traiteur") },
    { key: "photographer", icon: "📷", title: "Photographer", values: providers("photographer") },
    { key: "zaffe", icon: "🥁", title: "Zaffe", values: providers("zaffe") },
    { key: "guests", icon: "👥", title: "Guests", values: opts(["200", "300", "400", "500"].map(n => `${n} guests`)) },
    { key: "price", icon: "💵", title: "Max Price", values: [8000, 9000, 10000].map(n => ({ label: `≤ $${n.toLocaleString()}`, expr: `under $${n}` })) }
  ];

  const tag = (attrs, label) => `<button type="button" class="preset-tag" ${attrs}>${escapeHtml(label)}</button>`;
  const addTag = (g, v, label) =>
    tag(`data-act="add" data-expr="${escapeHtml(v.expr)}" data-label="${escapeHtml(g.title + ": " + v.label)}"`, label);

  function renderChips() {
    byId("heroChips").innerHTML = chips.map((c, i) =>
      `<span class="hero-chip">${escapeHtml(c.label)}<button type="button" data-act="rm" data-i="${i}" aria-label="Remove ${escapeHtml(c.label)}">✕</button></span>`
    ).join("");
  }

  function renderSuggest() {
    const typed = input.value.trim().toLowerCase();
    const groups = tree();
    const free = v => !chips.some(c => c.expr === v.expr);
    let html;
    if (typed) {
      html = groups.flatMap(g => g.values
        .filter(v => v.label.toLowerCase().includes(typed) && free(v))
        .map(v => addTag(g, v, `${g.icon} + ${v.label}`))).slice(0, 10).join("")
        || `<span class="hint">Press Search Map to run "${escapeHtml(typed)}".</span>`;
    } else if (activeKey) {
      const g = groups.find(x => x.key === activeKey);
      html = tag('data-act="back"', "← Back") + g.values.filter(free).map(v => addTag(g, v, "+ " + v.label)).join("");
    } else {
      html = groups.map(g => tag(`data-act="key" data-key="${g.key}"`, `${g.icon} ${g.title} ▸`)).join("")
        + tag('data-act="close"', "Done ✓");
    }
    pop.innerHTML = html;
  }

  const openSuggest = () => { renderSuggest(); pop.classList.add("open"); };
  input.addEventListener("focus", openSuggest);
  input.addEventListener("input", () => { activeKey = null; openSuggest(); });

  byId("heroForm").addEventListener("submit", e => {
    e.preventDefault();
    const q = [...chips.map(c => c.expr), input.value.trim()].filter(Boolean).join(" ");
    window.location.assign(buildCleanFilterUrl("/map", q ? { q } : {}, ""));
  });

  document.addEventListener("click", e => {
    if (!e.target.closest("#heroForm")) pop.classList.remove("open");
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const { act } = b.dataset;
    if (act === "key") activeKey = b.dataset.key;
    else if (act === "back") activeKey = null;
    else if (act === "add") {
      chips.push({ expr: b.dataset.expr, label: b.dataset.label });
      activeKey = null;
      input.value = "";
      renderChips();
    } else if (act === "rm") {
      chips.splice(Number(b.dataset.i), 1);
      return renderChips();
    } else if (act === "close") return pop.classList.remove("open");
    renderSuggest();
  });

  // Header: account slot, currency switch, plan button label
  const syncHeader = () => {
    renderHeaderAccountSlot({ signOutRedirect: "/" });
    if (currentWedding()) byId("heroPlanBtn").textContent = "Open Planning Dashboard";
  };

  document.querySelectorAll(".curr-btn").forEach(btn => btn.addEventListener("click", async () => {
    const { data } = await apiPost("/preferences/currency", { currency: btn.dataset.curr });
    if (!data.ok) return;
    app.currency = data.currency;
    syncHeader();
    toast(data.currency === "LBP"
      ? `Currency set to Lebanese Pounds (1 USD = ${app.lbpRate.toLocaleString()} LBP)`
      : "Currency set to US Dollars ($ USD)");
  }));

  syncHeader();
})();
