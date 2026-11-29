/*
 * static/js/home.js -- only on the home page (index.html).
 * 1. The search box: venues go to /venues, vendors go to /services.
 * 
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


})();
