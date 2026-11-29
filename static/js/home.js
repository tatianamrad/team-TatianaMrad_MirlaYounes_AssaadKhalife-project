/*
 * static/js/home.js -- only on the home page (index.html).
 * 1. The search box: venues go to /venues, vendors go to /services.
 * 2. The USD / LBP buttons in the header.
 */
(function () {
  var boot = {};
  var bootEl = document.getElementById("pageBootstrap");
  if (bootEl) {
    try { boot = JSON.parse(bootEl.textContent) || {}; } catch (e) { boot = {}; }
  }

  // ---------- 1. search ----------
  var form = document.getElementById("lxSearch");
  if (form) {
    form.addEventListener("submit", function (e) {
      var region = form.elements.region.value;
      var what = form.elements.looking_for.value;
      if (what === "venues") return; // normal submit: /venues?region=...

      e.preventDefault();
      var params = new URLSearchParams({ category: what });
      if (region) params.set("city", region);
      window.location.assign("/services?" + params.toString());
    });
  }

  // ---------- 2. currency switch ----------
  // Saves the choice on the server (POST /preferences/currency), then reloads.
  document.querySelectorAll(".lx-currency .curr-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      fetch("/preferences/currency", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-CSRFToken": boot.csrfToken || ""
        },
        body: JSON.stringify({ currency: btn.dataset.curr })
      })
        .then(function (res) { return res.json(); })
        .then(function (data) { if (data.ok) window.location.reload(); })
        .catch(function () { /* keep the page as it is if the server can't be reached */ });
    });
  });
})();
