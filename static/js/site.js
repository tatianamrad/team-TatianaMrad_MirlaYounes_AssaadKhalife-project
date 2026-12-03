/*
 * static/js/site.js -- Runs on every page (loaded with defer by base.html).
 * Controls the slide-out navigation drawer and welcome flash dismiss button.
 */
(() => {
  const welcomeClose = document.getElementById("lxWelcomeCloseBtn");
  if (welcomeClose) {
    welcomeClose.addEventListener("click", () => {
      const banner = document.getElementById("lxWelcomeBanner");
      if (banner) {
        banner.remove();
      }
    });
  }

  const menuBtn = document.getElementById("lxMenuBtn");
  const closeBtn = document.getElementById("lxCloseBtn");
  const drawer = document.getElementById("lxDrawer");
  const backdrop = document.getElementById("lxBackdrop");
  if (!menuBtn || !closeBtn || !drawer || !backdrop) {
    return;
  }

  function openMenu() {
    drawer.hidden = false;
    backdrop.hidden = false;
    requestAnimationFrame(() => {
      document.body.classList.add("lx-menu-open");
    });
    menuBtn.setAttribute("aria-expanded", "true");
    closeBtn.focus();
  }

  function closeMenu() {
    document.body.classList.remove("lx-menu-open");
    menuBtn.setAttribute("aria-expanded", "false");
    setTimeout(() => {
      drawer.hidden = true;
      backdrop.hidden = true;
    }, 250);
    menuBtn.focus();
  }

  menuBtn.addEventListener("click", openMenu);
  closeBtn.addEventListener("click", closeMenu);
  backdrop.addEventListener("click", closeMenu);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !drawer.hidden) {
      closeMenu();
    }
  });
})();
