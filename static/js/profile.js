/*
 * static/js/profile.js -- Couple Profile & Security Settings controller (profile.html).
 */
(() => {
  function syncProfBudgetCurrency() {
    const w = currentWedding();
    const baseUsd = w ? Number(w.budgetUsd) || 0 : 0;
    const curr = document.getElementById("profBudgetCurrency").value;
    const inp = document.getElementById("profBudget");
    if (curr === "LBP") {
      inp.value = baseUsd > 0 ? String(Math.round(baseUsd * app.lbpRate)) : "";
      inp.placeholder = "0 (TBD)";
      inp.step = "10000000";
    } else {
      inp.value = baseUsd > 0 ? String(Math.round(baseUsd)) : "";
      inp.placeholder = "0 (TBD)";
      inp.step = "500";
    }
  }

  function renderProfilePage() {
    renderHeaderAccountSlot({ signOutRedirect: "/" });
    const w = currentWedding();
    if (!w) {
      return;
    }

    const dateLabel = w.date && w.date !== "TBD" ? w.date : "Date TBD";
    const cityLabel = w.city || "All of Lebanon";
    document.getElementById("profAvatarInitials").textContent = coupleInitials(w.couple);
    document.getElementById("profHeroName").textContent = w.couple;
    document.getElementById("profHeroSub").textContent = `${w.email} · ${cityLabel} · ${dateLabel}`;

    document.getElementById("profCoupleNames").value = w.couple;
    document.getElementById("profEmailReadonly").value = w.email;
    document.getElementById("profWeddingDate").value = w.date && w.date !== "TBD" ? w.date : "";
    document.getElementById("profRegion").value = w.city || "All of Lebanon";
    document.getElementById("profBudgetCurrency").value = app.currency;
    syncProfBudgetCurrency();

    const fullRsvp = `${window.location.origin}/rsvp/${w.rsvpToken}`;
    document.getElementById("profRsvpUrlInput").value = fullRsvp;

    const gSub = document.getElementById("googleLinkSubtext");
    const gAct = document.getElementById("googleLinkAction");
    if (w.googleLinked) {
      gSub.textContent = "Connected to your Google profile";
      gAct.replaceChildren(domEl("span", { className: "pill pill-green" }, "Connected"));
    } else {
      gSub.textContent = "Connect Google for one-click sign-in";
      gAct.replaceChildren(
        domEl("a", { href: "/auth/google?next=/profile", className: "profile-s26 btn-ghost" }, "Connect")
      );
    }

    const curWrap = document.getElementById("currentPwFieldWrap");
    const newLbl = document.getElementById("profNewPwLabel");
    curWrap.hidden = !w.hasPassword;
    newLbl.textContent = w.hasPassword ? "New Password" : "Set Account Password";
  }

  async function saveProfileDetails(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = document.getElementById("saveProfBtn");
    btn.disabled = true;
    try {
      const payload = {
        couple_names: document.getElementById("profCoupleNames").value.trim(),
        wedding_date: document.getElementById("profWeddingDate").value || "TBD",
        city: document.getElementById("profRegion").value,
        budget_total: Number(document.getElementById("profBudget").value) || 0,
        currency: document.getElementById("profBudgetCurrency").value
      };
      const { data } = await apiPost("/wedding/update", payload);
      if (data.ok && data.couple) {
        app.couple = data.couple;
        app.currency = payload.currency;
        renderProfilePage();
        toast("Profile saved.");
      } else {
        toast(data.error || "Could not update profile.");
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function submitPasswordChange(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = document.getElementById("savePwBtn");
    btn.disabled = true;
    try {
      const { data } = await apiPost("/profile/password", {
        current_password: document.getElementById("profCurrentPw").value,
        new_password: document.getElementById("profNewPw").value
      });
      if (data.ok && data.couple) {
        app.couple = data.couple;
        document.getElementById("profCurrentPw").value = "";
        document.getElementById("profNewPw").value = "";
        renderProfilePage();
        toast("Password updated.");
      } else {
        toast(data.error || "Could not update password.");
      }
    } finally {
      btn.disabled = false;
    }
  }

  function copyRsvpLink() {
    const inp = document.getElementById("profRsvpUrlInput");
    if (navigator.clipboard && inp && inp.value) {
      navigator.clipboard.writeText(inp.value);
      toast("Guest RSVP link copied.");
    }
  }

  window.pageHandlesCurrency = true;
  document.querySelectorAll(".curr-btn[data-curr]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const { data } = await apiPost("/preferences/currency", { currency: btn.dataset.curr });
      if (data.ok) {
        app.currency = data.currency;
        renderProfilePage();
      }
    });
  });

  document.getElementById("profileDetailsForm").addEventListener("submit", saveProfileDetails);
  document.getElementById("profilePasswordForm").addEventListener("submit", submitPasswordChange);
  document.getElementById("profBudgetCurrency").addEventListener("change", syncProfBudgetCurrency);
  document.getElementById("copyRsvpLinkBtn").addEventListener("click", copyRsvpLink);
  document.getElementById("profileSignOutBtn").addEventListener("click", () => signOutEverywhere("/"));

  renderProfilePage();
})();
