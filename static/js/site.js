/*
 * static/js/site.js -- Runs on every page (loaded with defer by base.html).
 * Controls color-scheme persistence, navigation drawer, home search redirect,
 * welcome flash dismiss, and the site-wide 3a2belkon AI Concierge drawer.
 */
(() => {
  const STORAGE_KEY = "color-scheme";
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  const serverInitialScheme =
    schemeMeta && (schemeMeta.content === "light" || schemeMeta.content === "dark")
      ? schemeMeta.content
      : null;

  const readCsrf = () => {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute("content") || "" : "";
  };

  const jsonHeaders = () => ({
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-Requested-With": "XMLHttpRequest",
    "X-CSRFToken": readCsrf()
  });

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
      // Ignore storage errors under strict privacy settings
    }
  }

  function applyScheme(stored) {
    if (schemeMeta) {
      schemeMeta.content = stored || "light dark";
    }
    if (stored === "light" || stored === "dark") {
      document.documentElement.setAttribute("data-theme", stored);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }

  async function syncServerScheme(stored) {
    if (!readCsrf()) {
      return;
    }
    try {
      await fetch("/preferences/theme", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: jsonHeaders(),
        body: JSON.stringify({ scheme: stored || "" })
      });
    } catch (_err) {
      // Non-fatal: client-side theme attribute still applies immediately
    }
  }

  const getSystemScheme = () =>
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  const getRenderedScheme = () => {
    if (schemeMeta && (schemeMeta.content === "light" || schemeMeta.content === "dark")) {
      return schemeMeta.content;
    }
    return readStoredScheme() || getSystemScheme();
  };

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
      applyScheme(e.newValue === "light" || e.newValue === "dark" ? e.newValue : null);
    }
  });

  const themeToggle = document.getElementById("lxThemeToggle");
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const target = getRenderedScheme() === "dark" ? "light" : "dark";
      const nextStored = target === getSystemScheme() ? null : target;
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

  // Home page search enhancer (routes vendor categories to /services)
  const homeSearchForm = document.getElementById("lxSearch");
  if (homeSearchForm) {
    homeSearchForm.addEventListener("submit", e => {
      const region = homeSearchForm.elements.region ? homeSearchForm.elements.region.value : "";
      const what = homeSearchForm.elements.looking_for ? homeSearchForm.elements.looking_for.value : "venues";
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
  }

  // Slide-out burger menu drawer
  const menuBtn = document.getElementById("lxMenuBtn");
  const closeBtn = document.getElementById("lxCloseBtn");
  const drawer = document.getElementById("lxDrawer");
  const backdrop = document.getElementById("lxBackdrop");
  if (menuBtn && closeBtn && drawer && backdrop) {
    const openMenu = () => {
      drawer.hidden = false;
      backdrop.hidden = false;
      requestAnimationFrame(() => document.body.classList.add("lx-menu-open"));
      menuBtn.setAttribute("aria-expanded", "true");
      closeBtn.focus();
    };
    const closeMenu = () => {
      document.body.classList.remove("lx-menu-open");
      menuBtn.setAttribute("aria-expanded", "false");
      setTimeout(() => {
        drawer.hidden = true;
        backdrop.hidden = true;
      }, 250);
      menuBtn.focus();
    };
    menuBtn.addEventListener("click", openMenu);
    closeBtn.addEventListener("click", closeMenu);
    backdrop.addEventListener("click", closeMenu);
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && !drawer.hidden) {
        closeMenu();
      }
    });
  }

  // ---------- Site-Wide 3a2belkon AI Concierge (Zero innerHTML, Internal Links Only) ----------
  const aiDrawer = document.getElementById("aiDrawer");
  const aiFab = document.getElementById("aiFab");
  const aiLog = document.getElementById("aiLog");
  const aiForm = document.getElementById("aiConciergeForm");
  const aiInput = document.getElementById("aiInput");
  const aiQuota = document.getElementById("aiQuota");

  if (aiDrawer && aiLog && aiForm && aiInput) {
    const DASHBOARD_TAB_LABELS = {
      shortlist: "Venue Shortlist",
      guests: "Guest List & RSVP",
      budget: "Budget Tracker",
      bookings: "Bookings",
      messages: "Vendor Messages"
    };
    const ROUTE_LABELS = {
      "/": "3a2belkon Home",
      "/venues": "Venues Directory",
      "/services": "Vendors Directory",
      "/profile": "My Profile",
      "/onboarding": "Wedding Setup"
    };

    const sanitizeInternalHref = raw => {
      const trimmed = String(raw || "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
      if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
        return "#";
      }
      return trimmed;
    };

    const normalizeChatHref = rawUrl => {
      const trimmed = String(rawUrl || "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
      if (!trimmed) {
        return "#";
      }
      if (trimmed.startsWith("/")) {
        return sanitizeInternalHref(trimmed);
      }
      try {
        const parsed = new URL(trimmed, window.location.origin);
        const isSameApp =
          parsed.origin === window.location.origin ||
          parsed.hostname.endsWith(".onrender.com") ||
          parsed.hostname === "127.0.0.1" ||
          parsed.hostname === "localhost";
        if (isSameApp) {
          return sanitizeInternalHref(`${parsed.pathname || "/"}${parsed.search || ""}${parsed.hash || ""}`);
        }
      } catch (_err) {
        // Reject malformed or cross-origin URLs
      }
      return "#";
    };

    const friendlyChatLabel = (href, explicitLabel = "") => {
      const cleaned = String(explicitLabel || "").trim().replace(/^`+|`+$/g, "");
      if (cleaned && !/^https?:\/\//i.test(cleaned) && !cleaned.startsWith("/")) {
        return cleaned;
      }
      const catalogVenues = typeof app !== "undefined" && app && Array.isArray(app.venues) ? app.venues : [];
      try {
        const parsed = new URL(href, window.location.origin);
        if (parsed.pathname === "/map") {
          const vCode = parsed.searchParams.get("venue");
          if (vCode) {
            const matched = catalogVenues.find(v => v.id === vCode);
            return matched ? matched.name : "View Venue on Map";
          }
          return "Venues Map";
        }
        if (parsed.pathname === "/dashboard") {
          return DASHBOARD_TAB_LABELS[parsed.searchParams.get("tab") || ""] || "Couple Dashboard";
        }
        if (parsed.pathname === "/auth") {
          return parsed.searchParams.get("mode") === "register" ? "Create an Account" : "Sign In";
        }
        if (parsed.pathname.startsWith("/rsvp/")) {
          return "Guest RSVP Page";
        }
        if (ROUTE_LABELS[parsed.pathname]) {
          return ROUTE_LABELS[parsed.pathname];
        }
      } catch (_err) {
        // Fallback label below
      }
      return "Open Page";
    };

    const buildChatLinkNode = (rawUrl, explicitLabel = "") => {
      const href = normalizeChatHref(rawUrl);
      if (href === "#") {
        return document.createTextNode(explicitLabel || rawUrl);
      }
      const anchor = document.createElement("a");
      anchor.setAttribute("href", href);
      anchor.className = "chat-link";
      anchor.textContent = friendlyChatLabel(href, explicitLabel);
      return anchor;
    };

    const parseChatLineNodes = rawLine => {
      const line = String(rawLine || "").replace(/^\s*\*\s+/, "• ");
      const nodes = [];
      const tokenRe = /\[([^\]]+)\]\s*\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*?)\*|`?((?:https?:\/\/|\/(?:map|dashboard|venues|services|profile|rsvp|onboarding|auth)\b)[^\s`<>"]*)`?/g;
      let lastIdx = 0;
      let match = tokenRe.exec(line);
      while (match !== null) {
        const fullMatch = match[0];
        const startIdx = match.index;
        if (startIdx > lastIdx) {
          nodes.push(document.createTextNode(line.slice(lastIdx, startIdx)));
        }
        if (match[1] !== undefined && match[2] !== undefined) {
          nodes.push(buildChatLinkNode(match[2], match[1]));
        } else if (match[3] !== undefined) {
          // Read what is inside the bold too, so "**[Château Rweiss](/map?venue=v1)**"
          // becomes a bold clickable link instead of showing the raw [..](..) code.
          const strong = document.createElement("strong");
          strong.append(...parseChatLineNodes(match[3]));
          nodes.push(strong);
        } else if (match[4] !== undefined) {
          const prev = startIdx > 0 ? line[startIdx - 1] : "";
          if (/[*A-Za-z0-9]/.test(prev)) {
            nodes.push(document.createTextNode(fullMatch));
          } else {
            const em = document.createElement("em");
            em.append(...parseChatLineNodes(match[4]));   // links inside italics work too
            nodes.push(em);
          }
        } else if (match[5] !== undefined) {
          const prevChar = startIdx > 0 ? line[startIdx - 1] : "";
          if (match[5].startsWith("/") && /[A-Za-z0-9]/.test(prevChar)) {
            nodes.push(document.createTextNode(fullMatch));
          } else {
            let cleanRaw = match[5];
            let trailing = "";
            while (/[.,;:!?)]$/.test(cleanRaw)) {
              trailing = cleanRaw.slice(-1) + trailing;
              cleanRaw = cleanRaw.slice(0, -1);
            }
            nodes.push(buildChatLinkNode(cleanRaw, ""));
            if (trailing) {
              nodes.push(document.createTextNode(trailing));
            }
          }
        }
        lastIdx = startIdx + fullMatch.length;
        match = tokenRe.exec(line);
      }
      if (lastIdx < line.length) {
        nodes.push(document.createTextNode(line.slice(lastIdx)));
      }
      return nodes;
    };

    const appendBubble = (text, variant = "") => {
      const p = document.createElement("p");
      p.className = `bubble ${variant}`.trim();
      if (variant === "user") {
        p.textContent = String(text || "");
      } else {
        const lines = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").split("\n");
        lines.forEach((ln, i) => {
          if (i > 0) {
            p.appendChild(document.createElement("br"));
          }
          p.append(...parseChatLineNodes(ln));
        });
      }
      aiLog.appendChild(p);
      aiLog.scrollTop = aiLog.scrollHeight;
    };

    const updateQuotaText = (used, limit, isGuest) => {
      if (!aiQuota) {
        return;
      }
      aiDrawer.dataset.aiUsed = String(used);
      aiDrawer.dataset.aiLimit = String(limit);
      aiDrawer.dataset.aiGuest = isGuest ? "1" : "0";
      aiQuota.textContent = isGuest
        ? `Guest Quota: ${used}/${limit} prompts today`
        : `Daily Quota: ${used}/${limit} prompts used`;
    };

    const setDrawerOpen = nextOpen => {
      aiDrawer.classList.toggle("open", nextOpen);
      if (aiFab) {
        aiFab.setAttribute("aria-expanded", String(nextOpen));
      }
      if (nextOpen) {
        aiInput.focus();
      }
    };

    let sendingAi = false;
    const sendAiPrompt = async () => {
      const prompt = aiInput.value.trim();
      if (sendingAi || !prompt) {
        return;
      }
      sendingAi = true;
      try {
        const response = await fetch("/chat", {
          method: "POST",
          credentials: "same-origin",
          headers: jsonHeaders(),
          body: JSON.stringify({ prompt })
        });
        let data = {};
        try {
          data = await response.json();
        } catch (_err) {
          data = { ok: false, error: "Could not process prompt." };
        }
        if (typeof data.chatCountToday === "number" && typeof data.dailyAiLimit === "number") {
          const guestFlag = typeof data.isGuest === "boolean" ? data.isGuest : aiDrawer.dataset.aiGuest === "1";
          updateQuotaText(data.chatCountToday, data.dailyAiLimit, guestFlag);
          document.dispatchEvent(new CustomEvent("concierge:usage", { detail: data }));
        }
        if (!response.ok || !data.ok) {
          appendBubble(data.error || "Could not process prompt.", data.piiBlocked || data.quotaExceeded ? "warn" : "error");
          return;
        }
        appendBubble(prompt, "user");
        aiInput.value = "";
        appendBubble(data.reply);
      } catch (_err) {
        appendBubble("Network error while contacting 3a2belkon AI. Please try again.", "error");
      } finally {
        sendingAi = false;
      }
    };

    aiForm.addEventListener("submit", e => {
      e.preventDefault();
      if (!aiForm.checkValidity()) {
        aiForm.reportValidity();
        return;
      }
      sendAiPrompt();
    });

    document.addEventListener("click", e => {
      const btn = e.target.closest("[data-action]");
      if (!btn) {
        return;
      }
      const actName = btn.dataset.action;
      if (actName === "toggle-ai") {
        setDrawerOpen(!aiDrawer.classList.contains("open"));
      } else if (actName === "open-ai") {
        e.preventDefault();
        setDrawerOpen(true);
      } else if (actName === "ai-preset") {
        setDrawerOpen(true);
        aiInput.value = btn.dataset.prompt || "";
        sendAiPrompt();
      }
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && aiDrawer.classList.contains("open")) {
        setDrawerOpen(false);
      }
    });
  }
})();
