/*
 * static/js/auth.js -- Couple Sign In / Create Account controller (auth.html).
 */
(() => {
  const byId = id => document.getElementById(id);

  function setAuthModeUI(mode) {
    const isReg = mode === "register";
    const tabLogin = byId("tabLoginBtn");
    const tabReg = byId("tabRegisterBtn");
    const loginPanel = byId("loginPanel");
    const regPanel = byId("registerPanel");
    if (tabLogin) {
      tabLogin.classList.toggle("active", !isReg);
    }
    if (tabReg) {
      tabReg.classList.toggle("active", isReg);
    }
    if (loginPanel) {
      loginPanel.hidden = isReg;
    }
    if (regPanel) {
      regPanel.hidden = !isReg;
    }
  }

  function syncAuthHeader() {
    renderHeaderAccountSlot({ signOutRedirect: "/auth" });
    const nextUrl = safeInternalPath(app.nextUrl, "/dashboard");
    const nextQ = nextUrl !== "/dashboard" ? `&next=${encodeParam(nextUrl)}` : "";

    const tabLogin = byId("tabLoginBtn");
    const tabReg = byId("tabRegisterBtn");
    if (tabLogin) {
      tabLogin.setAttribute("href", safeUrl(`/auth?mode=login${nextQ}`));
    }
    if (tabReg) {
      tabReg.setAttribute("href", safeUrl(`/auth?mode=register${nextQ}`));
    }

    const gHref = safeUrl(`/auth/google?next=${encodeParam(nextUrl)}`);
    for (const id of ["googleLoginBtn", "googleRegisterBtn"]) {
      const btn = byId(id);
      if (btn) {
        btn.setAttribute("href", gHref);
      }
    }

    const w = currentWedding();
    const activeBox = byId("alreadySignedInBox");
    if (!activeBox) {
      return;
    }
    activeBox.hidden = !w;
    if (w) {
      byId("activeSessionNames").textContent = `Signed in as ${w.couple} (${w.email})`;
      for (const id of ["authModeTabs", "loginPanel", "registerPanel"]) {
        const el = byId(id);
        if (el) {
          el.hidden = true;
        }
      }
    }
  }

  function syncRegBudgetCurrency() {
    const currEl = byId("regCurrency");
    const inp = byId("regBudget");
    if (!currEl || !inp) {
      return;
    }
    const lbp = currEl.value === "LBP";
    inp.value = lbp ? String(Math.round(35000 * app.lbpRate)) : "35000";
    inp.step = lbp ? "10000000" : "500";
  }

  async function handleSubmit(e, endpoint, payloadBuilder, fallbackErr) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const { data } = await apiPost(endpoint, payloadBuilder());
    if (data.ok) {
      window.location.assign(safeInternalPath(data.redirectUrl, "/dashboard"));
    } else {
      toast(data.error || fallbackErr);
    }
  }

  const loginForm = byId("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", e =>
      handleSubmit(
        e,
        "/login",
        () => ({
          email: byId("loginEmail").value.trim().toLowerCase(),
          password: byId("loginPassword").value || "",
          next: app.nextUrl
        }),
        "Email or password is incorrect."
      )
    );
  }

  const registerForm = byId("registerForm");
  if (registerForm) {
    registerForm.addEventListener("submit", e =>
      handleSubmit(
        e,
        "/signup",
        () => ({
          email: byId("regEmail").value.trim().toLowerCase(),
          password: byId("regPassword").value || "",
          couple_names: byId("regNames").value.trim(),
          wedding_date: byId("regDate").value || "2027-08-28",
          city: byId("regCity").value || "Byblos",
          budget_total: Number(byId("regBudget").value) || 35000,
          currency: byId("regCurrency").value || "USD",
          next: app.nextUrl
        }),
        "Could not create account."
      )
    );
  }

  const regCurrency = byId("regCurrency");
  if (regCurrency) {
    regCurrency.addEventListener("change", syncRegBudgetCurrency);
  }

  setAuthModeUI(app.authMode);
  syncAuthHeader();
})();
