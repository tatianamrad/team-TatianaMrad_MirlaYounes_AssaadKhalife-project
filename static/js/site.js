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
  if (menuBtn && closeBtn && drawer && backdrop) {
    const openMenu = () => {
      drawer.hidden = false;
      backdrop.hidden = false;
      requestAnimationFrame(() => {
        document.body.classList.add("lx-menu-open");
      });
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

  // ---------- Site-Wide 3a2belkon AI Concierge (Couples + Tracked Guests) ----------
  const aiDrawer = document.getElementById("aiDrawer");
  const aiFab = document.getElementById("aiFab");
  const aiLog = document.getElementById("aiLog");
  const aiForm = document.getElementById("aiConciergeForm");
  const aiInput = document.getElementById("aiInput");
  const aiQuota = document.getElementById("aiQuota");

  if (aiDrawer && aiLog && aiForm && aiInput) {
    const ALLOWED_CHAT_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
    const DASHBOARD_TAB_LABELS = {
      shortlist: "Venue Shortlist",
      guests: "Guest List & RSVP",
      budget: "Budget Tracker",
      bookings: "Bookings",
      messages: "Vendor Messages"
    };

    const safeInternalHref = raw => {
      const trimmed = String(raw || "").trim();
      if (
        !trimmed ||
        !trimmed.startsWith("/") ||
        trimmed.startsWith("//") ||
        trimmed.startsWith("/\\") ||
        trimmed.includes("\\")
      ) {
        return "#";
      }
      return trimmed;
    };

    const safeExternalHref = raw => {
      const trimmed = String(raw || "").trim();
      if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\")) {
        return "#";
      }
      try {
        const parsed = new URL(trimmed, window.location.origin);
        return ALLOWED_CHAT_PROTOCOLS.has(parsed.protocol) ? trimmed : "#";
      } catch (_err) {
        return "#";
      }
    };

    const normalizeChatHref = rawUrl => {
      const trimmed = String(rawUrl || "").trim();
      if (!trimmed) {
        return { href: "#", external: false };
      }
      if (trimmed.startsWith("/")) {
        return { href: safeInternalHref(trimmed), external: false };
      }
      try {
        const parsed = new URL(trimmed, window.location.origin);
        const isSameApp =
          parsed.origin === window.location.origin ||
          parsed.hostname.endsWith(".onrender.com") ||
          parsed.hostname === "127.0.0.1" ||
          parsed.hostname === "localhost";
        if (isSameApp) {
          const rel = `${parsed.pathname || "/"}${parsed.search || ""}${parsed.hash || ""}`;
          return { href: safeInternalHref(rel), external: false };
        }
        return { href: safeExternalHref(trimmed), external: true };
      } catch (_err) {
        return { href: "#", external: false };
      }
    };

    const friendlyChatLabel = (href, explicitLabel = "") => {
      const cleaned = String(explicitLabel || "").trim().replace(/^`+|`+$/g, "");
      if (cleaned && !/^https?:\/\//i.test(cleaned) && !cleaned.startsWith("/")) {
        return cleaned;
      }
      const catalogVenues =
        typeof app !== "undefined" && app && Array.isArray(app.venues) ? app.venues : [];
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
          const tab = parsed.searchParams.get("tab") || "";
          return DASHBOARD_TAB_LABELS[tab] || "Couple Dashboard";
        }
        if (parsed.pathname === "/venues") {
          return "Venues Directory";
        }
        if (parsed.pathname === "/services") {
          return "Vendors Directory";
        }
        if (parsed.pathname === "/profile") {
          return "My Profile";
        }
        if (parsed.pathname === "/onboarding") {
          return "Wedding Setup";
        }
        if (parsed.pathname === "/auth") {
          return parsed.searchParams.get("mode") === "register" ? "Create an Account" : "Sign In";
        }
        if (parsed.pathname.startsWith("/rsvp/")) {
          return "Guest RSVP Page";
        }
        if (parsed.pathname === "/") {
          return "3a2belkon Home";
        }
        if (parsed.origin !== window.location.origin && parsed.hostname) {
          return parsed.hostname.replace(/^www\./i, "");
        }
      } catch (_err) {
        // Use fallback label below
      }
      return "Open Link";
    };

    const buildChatLinkNode = (rawUrl, explicitLabel = "") => {
      const { href, external } = normalizeChatHref(rawUrl);
      if (href === "#") {
        return document.createTextNode(explicitLabel || rawUrl);
      }
      const anchor = document.createElement("a");
      anchor.setAttribute("href", href);
      anchor.className = "chat-link";
      if (external) {
        anchor.setAttribute("target", "_blank");
        anchor.setAttribute("rel", "noopener noreferrer");
      }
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
          const strong = document.createElement("strong");
          strong.textContent = match[3];
          nodes.push(strong);
        } else if (match[4] !== undefined) {
          const prev = startIdx > 0 ? line[startIdx - 1] : "";
          if (/[*A-Za-z0-9]/.test(prev)) {
            nodes.push(document.createTextNode(fullMatch));
          } else {
            const em = document.createElement("em");
            em.textContent = match[4];
            nodes.push(em);
          }
        } else if (match[5] !== undefined) {
          const prevChar = startIdx > 0 ? line[startIdx - 1] : "";
          const startsBareSlash = match[5].startsWith("/");
          if (startsBareSlash && /[A-Za-z0-9]/.test(prevChar)) {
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
        const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
        const lines = normalized.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          if (i > 0) {
            p.appendChild(document.createElement("br"));
          }
          for (const node of parseChatLineNodes(lines[i])) {
            p.appendChild(node);
          }
        }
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
      if (sendingAi) {
        return;
      }
      const prompt = aiInput.value.trim();
      if (!prompt) {
        return;
      }
      const csrfMeta = document.querySelector('meta[name="csrf-token"]');
      const csrf = csrfMeta ? csrfMeta.getAttribute("content") || "" : "";
      sendingAi = true;
      try {
        const response = await fetch("/chat", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "X-CSRFToken": csrf
          },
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
          appendBubble(
            data.error || "Could not process prompt.",
            data.piiBlocked || data.quotaExceeded ? "warn" : "error"
          );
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
