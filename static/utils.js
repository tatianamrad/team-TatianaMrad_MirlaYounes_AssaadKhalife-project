/*
 * static/utils.js -- Shared state, safe DOM & URL builders, header account slot,
 * currency switcher, password visibility toggle, and CSRF-protected fetch client.
 */

const app = (() => {
  const bootEl = document.getElementById("pageBootstrap");
  if (!bootEl) {
    return {};
  }
  try {
    return JSON.parse(bootEl.textContent || "{}") || {};
  } catch (_err) {
    return {};
  }
})();

app.venues = Array.isArray(app.venues) ? app.venues : [];
app.providers = Array.isArray(app.providers) ? app.providers : [];
app.currency = app.currency === "LBP" ? "LBP" : "USD";
app.lbpRate = Number(app.lbpRate) >= 1000 ? Number(app.lbpRate) : 89500;

function getCsrfToken() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return String(app.csrfToken || (meta ? meta.getAttribute("content") : "") || "");
}

function setCsrfToken(nextToken) {
  if (!nextToken) {
    return;
  }
  app.csrfToken = String(nextToken);
  const meta = document.querySelector('meta[name="csrf-token"]');
  if (meta) {
    meta.setAttribute("content", app.csrfToken);
  }
}
if (app.csrfToken) {
  setCsrfToken(app.csrfToken);
}

const months = (() => {
  const names = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const today = new Date();
  return Array.from({ length: 24 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    return { name: `${names[m - 1]} ${y}`, y, m, days: new Date(y, m, 0).getDate(), pad: d.getDay() };
  });
})();

// ---------- Safe DOM Construction & URL Scheme Guards (zero innerHTML) ----------
const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href"]);
const CTRL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const HAS_CTRL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function safeUrl(raw) {
  const trimmed = String(raw === null || raw === undefined ? "" : raw).replace(CTRL_CHARS_RE, "").trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "#";
  }
  if (trimmed.startsWith("#") || trimmed.startsWith("?")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    return SAFE_URL_PROTOCOLS.has(parsed.protocol) ? trimmed : "#";
  } catch (_err) {
    return "#";
  }
}

function safeInternalPath(raw, fallback = "/") {
  const str = String(raw === null || raw === undefined ? "" : raw);
  if (HAS_CTRL_CHAR_RE.test(str)) {
    return fallback;
  }
  const trimmed = str.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child !== null && child !== undefined && child !== false) {
      parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
}

function domEl(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === "object") {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false || /^on/i.test(key)) {
        continue;
      }
      if (key === "className") {
        node.className = String(val);
      } else if (key === "dataset" && typeof val === "object") {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== null && dv !== undefined) {
            node.dataset[dk] = String(dv);
          }
        }
      } else if (key === "cssVars" && typeof val === "object") {
        for (const [vk, vv] of Object.entries(val)) {
          if (vv !== null && vv !== undefined) {
            node.style.setProperty(vk, String(vv));
          }
        }
      } else if (key === "hidden" || key === "disabled" || key === "selected" || key === "checked" || key === "readOnly") {
        node[key] = Boolean(val);
      } else if (key === "value") {
        node.value = String(val);
      } else if (URL_ATTRS.has(key.toLowerCase())) {
        node.setAttribute(key, safeUrl(val));
      } else {
        node.setAttribute(key, val === true ? "" : String(val));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function svgEl(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs && typeof attrs === "object") {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false || /^on/i.test(key)) {
        continue;
      }
      node.setAttribute(key, URL_ATTRS.has(key.toLowerCase()) ? safeUrl(val) : String(val));
    }
  }
  for (const child of children) {
    if (child instanceof Node) {
      node.appendChild(child);
    }
  }
  return node;
}

function encodeParam(value) {
  return encodeURIComponent(value === null || value === undefined ? "" : String(value));
}

function safeId(value) {
  return (value === null || value === undefined ? "" : String(value)).replace(/[^A-Za-z0-9_-]/g, "");
}

function hasCoords(obj) {
  if (!obj || obj.lat === null || obj.lat === undefined || obj.lon === null || obj.lon === undefined || obj.lat === "" || obj.lon === "") {
    return false;
  }
  return Number.isFinite(Number(obj.lat)) && Number.isFinite(Number(obj.lon));
}

function getProvider(code) {
  return app.providers.find(p => p.id === code) || null;
}

function currentWedding() {
  return app.signedIn !== false && app.couple ? app.couple : null;
}

function buildCleanFilterUrl(base, params, hash) {
  const qs = new URLSearchParams();
  for (const [key, val] of Object.entries(params || {})) {
    if (val !== null && val !== undefined && String(val).trim() !== "") {
      qs.set(key, String(val).trim());
    }
  }
  const query = qs.toString();
  const suffix = hash ? `#${String(hash).replace(/^#/, "")}` : "";
  return `${base || "/"}${query ? `?${query}` : ""}${suffix}`;
}

// ---------- Money Formatting ----------
function formatMoney(usd) {
  const n = Number(usd) || 0;
  return app.currency === "LBP"
    ? `${Math.round(n * app.lbpRate).toLocaleString("en-US")} LBP`
    : `$${Math.round(n).toLocaleString("en-US")}`;
}

function formatMoneyCompact(usd) {
  const n = Number(usd) || 0;
  const lbp = app.currency === "LBP";
  const v = lbp ? n * app.lbpRate : n;
  let text = Math.round(v).toLocaleString("en-US");
  for (const [threshold, suffix] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
    if (Math.abs(v) >= threshold) {
      text = `${(v / threshold).toFixed(1).replace(/\.0$/, "")}${suffix}`;
      break;
    }
  }
  return lbp ? `${text} LBP` : `$${text}`;
}

function formatDualMoneyNode(usd) {
  const n = Number(usd) || 0;
  const other = app.currency === "LBP"
    ? `$${Math.round(n).toLocaleString("en-US")}`
    : `${Math.round(n * app.lbpRate).toLocaleString("en-US")} LBP`;
  const frag = document.createDocumentFragment();
  frag.append(formatMoney(n), document.createElement("br"), domEl("small", { className: "muted" }, other));
  return frag;
}

// ---------- Authenticated Fetch Client ----------
const HTTP_STATUS_FALLBACKS = {
  400: "Your session expired. Please refresh the page and try again.",
  401: "Please sign in to continue.",
  403: "You do not have permission to perform this action.",
  404: "Not found.",
  429: "Too many requests. Please wait a moment and try again."
};

async function apiPost(path, body) {
  let response = null;
  let data = { ok: false };
  try {
    response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": getCsrfToken()
      },
      body: JSON.stringify(body || {})
    });

    const isJson = (response.headers.get("Content-Type") || "").includes("application/json");
    data = isJson ? await response.json() : { ok: response.ok };

    if (!response.ok) {
      throw new Error(
        (data && data.error) ||
          HTTP_STATUS_FALLBACKS[response.status] ||
          "Something went wrong on the server. Please try again."
      );
    }
  } catch (err) {
    const message = err instanceof Error && err.message
      ? err.message
      : "Could not reach the server. Check your connection and try again.";
    data = {
      ...(data && typeof data === "object" ? data : {}),
      ok: false,
      error: (data && data.error) || message
    };
  } finally {
    if (data && data.csrfToken) {
      setCsrfToken(data.csrfToken);
    }
  }
  return { response, data };
}

async function signOutEverywhere(nextDest) {
  const fallback = safeInternalPath(nextDest, "/");
  const { data } = await apiPost("/logout", { next: fallback });
  if (data.ok) {
    window.location.assign(safeInternalPath(data.redirectUrl, fallback));
  } else {
    toast(data.error || "Could not sign out.");
  }
}

// ---------- Toast Status Messages ----------
let toastTimer = null;
function toast(message) {
  let el = document.getElementById("toastEl");
  if (!el) {
    el = domEl("output", { id: "toastEl", className: "toast", role: "status", "aria-live": "polite" });
    document.body.appendChild(el);
  }
  el.textContent = String(message || "");
  el.classList.toggle("show", Boolean(message));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.textContent = "";
    el.classList.remove("show");
  }, 3500);
}

// ---------- Header Account Slot & Currency ----------
function coupleInitials(name) {
  const parts = String(name || "").replace(/[&+]/g, " ").split(/\s+/).filter(Boolean);
  const first = parts[0] ? Array.from(parts[0])[0] : "3";
  const second = parts[1] ? Array.from(parts[1])[0] : "";
  return `${first}${second}`.toUpperCase();
}

function renderHeaderAccountSlot(opts = {}) {
  const slot = document.getElementById("headerAccountSlot");
  if (slot) {
    const w = currentWedding();
    if (w) {
      const coupleLabel = w.couple || "My wedding";
      slot.replaceChildren(
        domEl(
          "a",
          { href: "/dashboard", className: "lx-account", "aria-label": `${coupleLabel} — Planning Dashboard` },
          domEl("span", { className: "lx-avatar", "aria-hidden": "true" }, coupleInitials(w.couple)),
          domEl("span", { className: "lx-link-btn" }, coupleLabel)
        )
      );
    } else {
      const next = encodeParam(window.location.pathname + window.location.search);
      const signInLink = domEl("a", { className: "lx-btn lx-btn-dark", id: "headerSignIn", href: `/auth?mode=login&next=${next}` }, "Log in");
      if (typeof opts.onSignInClick === "function") {
        signInLink.addEventListener("click", e => {
          e.preventDefault();
          opts.onSignInClick();
        });
      }
      const signUpLink = domEl("a", { className: "lx-btn lx-btn-rose", href: `/auth?mode=register&next=${next}` }, "Sign up");
      slot.replaceChildren(signInLink, " ", signUpLink);
    }
  }
  markActiveCurrency();
}

function markActiveCurrency() {
  document.querySelectorAll(".curr-btn[data-curr]").forEach(b => {
    const on = b.dataset.curr === app.currency;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
}
markActiveCurrency();

function bindCurrencyButtons(onChanged) {
  window.pageHandlesCurrency = true;
  document.querySelectorAll(".curr-btn[data-curr]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const { data } = await apiPost("/preferences/currency", { currency: btn.dataset.curr });
      if (data.ok) {
        app.currency = data.currency;
        markActiveCurrency();
        onChanged(data.currency);
      }
    });
  });
}

document.addEventListener("click", async e => {
  const btn = e.target.closest(".curr-btn[data-curr]");
  if (!btn || window.pageHandlesCurrency || btn.dataset.curr === app.currency) {
    return;
  }
  const { data } = await apiPost("/preferences/currency", { currency: btn.dataset.curr });
  if (data.ok) {
    window.location.reload();
  } else {
    toast(data.error || "Could not change the currency.");
  }
});

// ---------- Accessible Password Show / Hide Toggle ----------
function createEyeSvg(closed) {
  const children = [
    svgEl("path", { d: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" }),
    svgEl("circle", { cx: "12", cy: "12", r: "3" })
  ];
  if (closed) {
    children.push(svgEl("path", { d: "M3 3l18 18" }));
  }
  return svgEl(
    "svg",
    { viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "aria-hidden": "true" },
    ...children
  );
}

function addPasswordEyes() {
  document.querySelectorAll('input[type="password"]').forEach(input => {
    if (!input.parentNode || input.parentNode.classList.contains("pw-wrap")) {
      return;
    }
    const wrap = domEl("span", { className: "pw-wrap" });
    input.parentNode.insertBefore(wrap, input);
    const btn = domEl(
      "button",
      { type: "button", className: "pw-eye", "aria-label": "Show password", "aria-pressed": "false" },
      createEyeSvg(false)
    );
    wrap.append(input, btn);

    btn.addEventListener("click", () => {
      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      btn.replaceChildren(createEyeSvg(reveal));
      btn.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
      btn.setAttribute("aria-pressed", String(reveal));
    });
  });
}
addPasswordEyes();
