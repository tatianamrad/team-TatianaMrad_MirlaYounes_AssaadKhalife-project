/*
 * static/utils.js -- shared helpers loaded on every page by base.html.
 *
 * base.html puts the page's data in <script id="pageBootstrap" type="application/json">
 * and then loads this file. index.js, dashboard.js, map.html, auth.html and
 * profile.html all use the global `app` object and the helper functions below.
 */

// ---------- page data ----------
// `app` holds everything the server sent for this page (venues, providers,
// the logged-in couple, currency, CSRF token...). Pages read and update it.
var app = (function () {
  var el = document.getElementById("pageBootstrap");
  if (!el) return {};
  try {
    return JSON.parse(el.textContent) || {};
  } catch (e) {
    return {};
  }
})();
app.venues = app.venues || [];
app.providers = app.providers || [];
app.currency = app.currency === "LBP" ? "LBP" : "USD";
app.lbpRate = Number(app.lbpRate) || 89500;

// ---------- calendar months ----------
// The venue calendar (map.html) shows these months: this month + the next 23.
// Built from today's date, so it never runs out.
var months = (function () {
  var names = ["January", "February", "March", "April", "May", "June",
               "July", "August", "September", "October", "November", "December"];
  var list = [];
  var today = new Date();
  for (var i = 0; i < 24; i++) {
    var d = new Date(today.getFullYear(), today.getMonth() + i, 1);   // 1st of each month
    var y = d.getFullYear();
    var m = d.getMonth() + 1;                                          // 1 = January
    list.push({
      name: names[m - 1] + " " + y,                                    // "December 2026"
      y: y,
      m: m,
      days: new Date(y, m, 0).getDate(),                               // 28, 29, 30 or 31
      pad: d.getDay()                                                   // empty boxes before the 1st (0 = Sunday)
    });
  }
  return list;
})();

// ---------- text safety ----------
// Use for ANY text put inside innerHTML, so names like <b> can't break the page.
function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// For values put inside a URL (?q=..., /rsvp/<token>).
function encodeParam(value) {
  return encodeURIComponent(String(value == null ? "" : value));
}

// Keeps only safe characters for ids stored in data-* attributes (v1, p12, gp_abc, cv_3).
function safeId(value) {
  return String(value == null ? "" : value).replace(/[^A-Za-z0-9_-]/g, "");
}

// ---------- small data helpers ----------
// "Mirla & Karim" -> "MK"   (used by the profile page's round badge)
function coupleInitials(nameStr) {
  var parts = String(nameStr || "").replace(/[&+]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "3A";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
}
function hasCoords(obj) {
  if (!obj || obj.lat == null || obj.lon == null || obj.lat === "" || obj.lon === "") return false;
  return isFinite(Number(obj.lat)) && isFinite(Number(obj.lon));
}

function getProvider(code) {
  return app.providers.find(function (p) { return p.id === code; }) || null;
}

// The logged-in couple's wedding data, or null when nobody is signed in.
function currentWedding() {
  return app.signedIn !== false && app.couple ? app.couple : null;
}

// Builds "/map?q=byblos#hash", leaving out empty values.
function buildCleanFilterUrl(base, params, hash) {
  var qs = new URLSearchParams();
  Object.keys(params || {}).forEach(function (key) {
    var val = params[key];
    if (val != null && String(val).trim() !== "") qs.set(key, String(val).trim());
  });
  var query = qs.toString();
  return (base || "/") + (query ? "?" + query : "") + (hash ? "#" + String(hash).replace(/^#/, "") : "");
}

// ---------- money ----------
// All amounts are stored in USD; these show them in the currency the user picked.
function formatMoney(usd) {
  var n = Number(usd) || 0;
  if (app.currency === "LBP") {
    return Math.round(n * app.lbpRate).toLocaleString("en-US") + " LBP";
  }
  return "$" + Math.round(n).toLocaleString("en-US");
}

// Short form for big numbers: $35K, 3.1B LBP.
function formatMoneyCompact(usd) {
  var n = Number(usd) || 0;
  var lbp = app.currency === "LBP";
  var v = lbp ? n * app.lbpRate : n;
  var units = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  var text = Math.round(v).toLocaleString("en-US");
  for (var i = 0; i < units.length; i++) {
    if (Math.abs(v) >= units[i][0]) {
      text = (v / units[i][0]).toFixed(1).replace(/\.0$/, "") + units[i][1];
      break;
    }
  }
  return lbp ? text + " LBP" : "$" + text;
}

// Main amount in the chosen currency, with the other currency underneath (HTML).
function formatDualMoneyHtml(usd) {
  var n = Number(usd) || 0;
  var other = app.currency === "LBP"
    ? "$" + Math.round(n).toLocaleString("en-US")
    : Math.round(n * app.lbpRate).toLocaleString("en-US") + " LBP";
  return escapeHtml(formatMoney(n)) +
    '<br><small class="muted">' + escapeHtml(other) + "</small>";
}

// ---------- talking to the server ----------
// Sends JSON with the CSRF token. Always resolves to { response, data } so
// pages can do: const { data } = await apiPost("/guests/add", {...}); if (data.ok) ...
async function apiPost(path, body) {
  var response = null;
  var data;
  try {
    response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": app.csrfToken || ""
      },
      body: JSON.stringify(body || {})
    });
    var isJson = (response.headers.get("Content-Type") || "").indexOf("application/json") !== -1;
    data = isJson ? await response.json() : { ok: response.ok };
  } catch (err) {
    data = { ok: false, error: "Could not reach the server. Check your connection and try again." };
  }
  if (!data || typeof data !== "object") data = { ok: false };
  if (response && !response.ok && data.ok !== false) data.ok = false;
  if (!data.ok && !data.error && response) {
    if (response.status === 400) data.error = "Your session expired. Please refresh the page and try again.";
    else if (response.status === 401) data.error = "Please sign in to continue.";
    else if (response.status === 404) data.error = "Not found.";
    else if (response.status >= 500) data.error = "Something went wrong on the server. Please try again.";
  }
  // The server sends a fresh CSRF token after logout.
  if (data.csrfToken) app.csrfToken = data.csrfToken;
  return { response: response, data: data };
}

// ---------- messages ----------
var _toastTimer = null;
function toast(message) {
  var el = document.getElementById("toastEl");
  if (!el) {
    el = document.createElement("output");
    el.id = "toastEl";
    el.className = "toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = String(message || "");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(function () { el.textContent = ""; }, 3500);
}

// ---------- header (account + currency) ----------
// Fills #headerAccountSlot (top right of the header) with "Log in" + "Sign up",
// or the couple's name + "Sign out". Some pages also have USD/LBP buttons: the
// active one gets highlighted.
// options.signOutRedirect: where to go after signing out (default "/").
// options.onSignInClick: optional function to run instead of opening /auth.
function renderHeaderAccountSlot(options) {
  var opts = options || {};
  document.querySelectorAll(".curr-btn").forEach(function (b) {
    var on = b.dataset.curr === app.currency;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });

  var slot = document.getElementById("headerAccountSlot");
  if (!slot) return;
  var w = currentWedding();

  if (!w) {
    var next = window.location.pathname + window.location.search;
    // Same look as the header in base.html: dark "Log in" + rose "Sign up"
    slot.innerHTML =
      '<a class="lx-btn lx-btn-dark" id="headerSignIn" href="/auth?mode=login&next=' + encodeParam(next) + '">Log in</a> ' +
      '<a class="lx-btn lx-btn-rose" href="/auth?mode=register&next=' + encodeParam(next) + '">Sign up</a>';
    if (typeof opts.onSignInClick === "function") {
      document.getElementById("headerSignIn").addEventListener("click", function (e) {
        e.preventDefault();
        opts.onSignInClick();
      });
    }
    return;
  }

  slot.innerHTML =
    '<a class="lx-link-btn" href="/dashboard">' + escapeHtml(w.couple || "My wedding") + "</a> " +
    '<button type="button" class="lx-btn lx-btn-dark" id="headerSignOut">Sign out</button>';
  document.getElementById("headerSignOut").addEventListener("click", async function () {
    var dest ="/"; //signing in goes back to homepage by default
    var result = await apiPost("/logout", { next: dest });
    if (result.data.ok) {
      window.location.assign(result.data.redirectUrl || dest);
    } else {
      toast(result.data.error || "Could not sign out.");
    }
  });
}

// ---------- show / hide password ----------
// Puts a small eye button inside every password box on the page.
// Click it once: you see what you typed. Click again: dots come back.
function addPasswordEyes() {
  var EYE_OPEN =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' +
    '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_CLOSED =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' +
    '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';

  document.querySelectorAll('input[type="password"]').forEach(function (input) {
    // 1. wrap the box so the button can sit on top of its right edge
    var wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    // 2. the eye button
    var btn = document.createElement("button");
    btn.type = "button";                       // "button" so it never submits the form
    btn.className = "pw-eye";
    btn.setAttribute("aria-label", "Show password");
    btn.innerHTML = EYE_OPEN;
    wrap.appendChild(btn);

    // 3. on click, switch between dots (password) and plain text
    btn.addEventListener("click", function () {
      var hidden = input.type === "password";
      input.type = hidden ? "text" : "password";
      btn.innerHTML = hidden ? EYE_CLOSED : EYE_OPEN;
      btn.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
    });
  });
}
addPasswordEyes();