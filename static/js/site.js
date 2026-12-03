/*
 * static/js/site.js -- Runs on every page (loaded with defer by base.html).
 * Controls color-scheme theme persistence, the slide-out navigation drawer,
 * and the welcome flash dismiss button.
 */
(() => {
  const STORAGE_KEY = "color-scheme";
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');

  function readStoredScheme() {
    try {
      const val = localStorage.getItem(STORAGE_KEY);
      return val === "light" || val === "dark" ? val : null;
    } catch (_err) {
      return null;
    }
  }

  function applyScheme(stored) {
    if (!schemeMeta) {
      return;
    }
    schemeMeta.content = stored || "light dark";
  }

  function getSystemScheme() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function getRenderedScheme() {
    if (schemeMeta && (schemeMeta.content === "light" || schemeMeta.content === "dark")) {
      return schemeMeta.content;
    }
    const stored = readStoredScheme();
    return stored || getSystemScheme();
  }

  applyScheme(readStoredScheme());

  window.addEventListener("storage", e => {
    if (e.key === STORAGE_KEY) {
      const next = e.newValue === "light" || e.newValue === "dark" ? e.newValue : null;
      applyScheme(next);
    }
  });

  const themeToggle = document.getElementById("lxThemeToggle");
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const target = getRenderedScheme() === "dark" ? "light" : "dark";
      const systemScheme = getSystemScheme();
      try {
        if (target === systemScheme) {
          localStorage.removeItem(STORAGE_KEY);
        } else {
          localStorage.setItem(STORAGE_KEY, target);
        }
      } catch (_err) {
        // Still apply the chosen scheme in-page if storage is unavailable
      }
      applyScheme(target === systemScheme ? null : target);
    });
  }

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
