/*
 * static/js/site.js -- runs on every page (loaded by base.html).
 * Opens and closes the side menu (the ☰ button in the header).
 */
(function () {
  var menuBtn = document.getElementById("lxMenuBtn");
  var closeBtn = document.getElementById("lxCloseBtn");
  var drawer = document.getElementById("lxDrawer");
  var backdrop = document.getElementById("lxBackdrop");
  if (!menuBtn || !drawer) return; // a page replaced the header block

  function openMenu() {
    drawer.hidden = false;
    backdrop.hidden = false;
    // next frame so the slide-in animation runs
    requestAnimationFrame(function () { document.body.classList.add("lx-menu-open"); });
    menuBtn.setAttribute("aria-expanded", "true");
    closeBtn.focus();
  }

  function closeMenu() {
    document.body.classList.remove("lx-menu-open");
    menuBtn.setAttribute("aria-expanded", "false");
    setTimeout(function () {
      drawer.hidden = true;
      backdrop.hidden = true;
    }, 250); // same length as the CSS transition
    menuBtn.focus();
  }

  menuBtn.addEventListener("click", openMenu);
  closeBtn.addEventListener("click", closeMenu);
  backdrop.addEventListener("click", closeMenu);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !drawer.hidden) closeMenu();
  });
})();
