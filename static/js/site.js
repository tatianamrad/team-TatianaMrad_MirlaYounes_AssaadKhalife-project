/*
 * static/js/site.js -- Runs on every page (loaded with defer by base.html).
 * Controls color-scheme theme persistence, the slide-out navigation drawer,
 * and the welcome flash dismiss button.
 */
(() => {
  const STORAGE_KEY = "color-scheme";
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  const serverInitialScheme =
    schemeMeta && (schemeMeta.content === "light" || schemeMeta.content === "dark")
      ? schemeMeta.content
      : null;

  function readStoredScheme() {
    try {
      const val = localStorage.getItem(STORAGE_KEY);
      return val === "light" || val === "dark" ? val : null;
    } catch (_err) {
      return null;
    }
  }

  function writeStoredScheme(next) {
    try {
      if (next === "light" || next === "dark") {
        localStorage.setItem(STORAGE_KEY, next);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (_err) {
      // Ignore storage errors when blocked by browser privacy settings
    }
  }

  function applyScheme(stored) {
    if (!schemeMeta) {
      return;
    }
    schemeMeta.content = stored || "light dark";
  }

  async function syncServerScheme(stored) {
    const csrfMeta = document.querySelector('meta[name="csrf-token"]');
    const csrf = csrfMeta ? csrfMeta.getAttribute("content") || "" : "";
    if (!csrf) {
      return;
    }
    try {
      const response = await fetch("/preferences/theme", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "X-CSRFToken": csrf
        },
        body: JSON.stringify({ scheme: stored || "" })
      });
      if (!response.ok) {
        return;
      }
    } catch (_err) {
      // Non-fatal: client-side meta tag still applies immediately
    }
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

  const initialStored = readStoredScheme();
  if (initialStored) {
    applyScheme(initialStored);
    if (initialStored !== serverInitialScheme) {
      syncServerScheme(initialStored);
    }
  } else if (serverInitialScheme) {
    writeStoredScheme(serverInitialScheme);
    applyScheme(serverInitialScheme);
  } else {
    applyScheme(null);
  }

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
      const nextStored = target === systemScheme ? null : target;
      writeStoredScheme(nextStored);
      applyScheme(nextStored);
      syncServerScheme(nextStored);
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
