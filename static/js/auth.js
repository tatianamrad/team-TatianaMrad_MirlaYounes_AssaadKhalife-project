/*
 * static/js/auth.js -- Couple Sign In / Create Account controller (auth.html).
 */
(() => {
  function setAuthModeUI(mode) {
    const isReg = mode === "register";
    const tabLogin = document.getElementById("tabLoginBtn");
    const tabReg = document.getElementById("tabRegisterBtn");
    const loginPanel = document.getElementById("loginPanel");
    const regPanel = document.getElementById("registerPanel");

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

    const nextQ = app.nextUrl && app.nextUrl !== "/dashboard" ? `&next=${encodeParam(app.nextUrl)}` : "";
    const tabLogin = document.getElementById("tabLoginBtn");
    const tabReg = document.getElementById("tabRegisterBtn");
    if (tabLogin) {
      tabLogin.setAttribute("href", `/auth?mode=login${nextQ}`);
    }
    if (tabReg) {
      tabReg.setAttribute("href", `/auth?mode=register${nextQ}`);
    }

    const gHref = `/auth/google${app.nextUrl ? `?next=${encodeParam(app.nextUrl)}` : ""}`;
    const gLogin = document.getElementById("googleLoginBtn");
    const gReg = document.getElementById("googleRegisterBtn");
    if (gLogin) {
      gLogin.setAttribute("href", gHref);
    }
    if (gReg) {
      gReg.setAttribute("href", gHref);
    }

    const w = currentWedding();
    const activeBox = document.getElementById("alreadySignedInBox");
    const modeTabs = document.getElementById("authModeTabs");
    const loginPanel = document.getElementById("loginPanel");
    const regPanel = document.getElementById("registerPanel");

    if (w && activeBox) {
      activeBox.hidden = false;
      document.getElementById("activeSessionNames").textContent = `Signed in as ${w.couple} (${w.email})`;
      if (modeTabs) {
        modeTabs.hidden = true;
      }
      if (loginPanel) {
        loginPanel.hidden = true;
      }
      if (regPanel) {
        regPanel.hidden = true;
      }
    } else if (activeBox) {
      activeBox.hidden = true;
    }
  }

  function syncRegBudgetCurrency() {
    const currEl = document.getElementById("regCurrency");
    const inp = document.getElementById("regBudget");
    if (!currEl || !inp) {
      return;
    }
    if (currEl.value === "LBP") {
      inp.value = String(Math.round(35000 * app.lbpRate));
      inp.step = "10000000";
    } else {
      inp.value = "35000";
      inp.step = "500";
    }
  }

  async function submitLogin(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const email = document.getElementById("loginEmail").value.trim().toLowerCase();
    const password = document.getElementById("loginPassword").value || "";
    const { data } = await apiPost("/login", { email, password, next: app.nextUrl });
    if (data.ok) {
      window.location.assign(safeInternalPath(data.redirectUrl, "/dashboard"));
    } else {
      toast(data.error || "Email or password is incorrect.");
    }
  }

  async function submitRegister(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const payload = {
      email: document.getElementById("regEmail").value.trim().toLowerCase(),
      password: document.getElementById("regPassword").value || "",
      couple_names: document.getElementById("regNames").value.trim(),
      wedding_date: document.getElementById("regDate").value || "2027-08-28",
      city: document.getElementById("regCity").value || "Byblos",
      budget_total: Number(document.getElementById("regBudget").value) || 35000,
      currency: document.getElementById("regCurrency").value || "USD",
      next: app.nextUrl
    };
    const { data } = await apiPost("/signup", payload);
    if (data.ok) {
      window.location.assign(safeInternalPath(data.redirectUrl, "/dashboard"));
    } else {
      toast(data.error || "Could not create account.");
    }
  }

  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", submitLogin);
  }

  const registerForm = document.getElementById("registerForm");
  if (registerForm) {
    registerForm.addEventListener("submit", submitRegister);
  }

  const regCurrency = document.getElementById("regCurrency");
  if (regCurrency) {
    regCurrency.addEventListener("change", syncRegBudgetCurrency);
  }

  setAuthModeUI(app.authMode);
  syncAuthHeader();
})();
