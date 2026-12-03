/*
 * static/js/home.js -- Home page search enhancer (loaded with defer on index.html).
 */
(() => {
  const form = document.getElementById("lxSearch");
  if (!form) {
    return;
  }

  form.addEventListener("submit", e => {
    const region = form.elements.region ? form.elements.region.value : "";
    const what = form.elements.looking_for ? form.elements.looking_for.value : "venues";
    if (what === "venues") {
      return;
    }

    e.preventDefault();
    const params = new URLSearchParams({ category: what });
    if (region) {
      params.set("city", region);
    }
    window.location.assign(`/services?${params.toString()}`);
  });
})();
