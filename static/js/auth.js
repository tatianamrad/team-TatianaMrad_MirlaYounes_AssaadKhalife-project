    function setAuthModeUI(mode) {
      const isReg = mode === "register";
      document.getElementById("tabLoginBtn").classList.toggle("active", !isReg);
      document.getElementById("tabRegisterBtn").classList.toggle("active", isReg);
      document.getElementById("loginPanel").style.display = isReg ? "none" : "flex";
      document.getElementById("registerPanel").style.display = isReg ? "flex" : "none";
    }

    function syncAuthHeader() {
      renderHeaderAccountSlot({ signOutRedirect: "/auth" });

      const nextQ = app.nextUrl && app.nextUrl !== "/dashboard" ? `&next=${encodeParam(app.nextUrl)}` : "";
      document.getElementById("tabLoginBtn").setAttribute("href", `/auth?mode=login${nextQ}`);
      document.getElementById("tabRegisterBtn").setAttribute("href", `/auth?mode=register${nextQ}`);

      const gHref = `/auth/google${app.nextUrl ? "?next=" + encodeParam(app.nextUrl) : ""}`;
      document.getElementById("googleLoginBtn").setAttribute("href", gHref);
      document.getElementById("googleRegisterBtn").setAttribute("href", gHref);

      const w = currentWedding();
      const activeBox = document.getElementById("alreadySignedInBox");
      if (w) {
        activeBox.style.display = "block";
        document.getElementById("activeSessionNames").textContent =
      `Signed in as ${w.couple} (${w.email})`;
        // Already signed in: hide the Sign In / Create Account tabs and both forms
        document.querySelector(".auth-mode-tabs").style.display = "none";
        document.getElementById("loginPanel").style.display = "none";
        document.getElementById("registerPanel").style.display = "none";
      } else {
        activeBox.style.display = "none";
      }
    }

    function syncRegBudgetCurrency() {
      const curr = document.getElementById("regCurrency").value;
      const inp = document.getElementById("regBudget");
      if (curr === "LBP") {
        inp.value = Math.round(35000 * app.lbpRate);
        inp.step = "10000000";
      } else {
        inp.value = 35000;
        inp.step = "500";
      }
    }

    async function setAuthCurrency(curr) {
      const { data } = await apiPost("/preferences/currency", { currency: curr });
      if (data.ok) {
        app.currency = data.currency;
        syncAuthHeader();
      }
    }

    async function submitLogin(e) {
      e.preventDefault();
      const email = document.getElementById("loginEmail").value.trim().toLowerCase();
      const password = document.getElementById("loginPassword").value || "";
      const { data } = await apiPost("/login", { email, password, next: app.nextUrl });
      if (data.ok) {
        window.location.assign(data.redirectUrl || "/dashboard");
      } else {
        toast(data.error || "Invalid email or password.");
      }
    }

    async function submitRegister(e) {
      e.preventDefault();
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
        window.location.assign(data.redirectUrl || "/dashboard");
      } else {
        toast(data.error || "Could not create account.");
      }
    }

    setAuthModeUI(app.authMode);
    syncAuthHeader();
