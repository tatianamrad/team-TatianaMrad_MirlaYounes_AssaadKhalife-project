/*
 * static/js/profile.js -- Couple Profile & Security Settings controller (profile.html).
 */
(() => {
  const byId = id => document.getElementById(id);

  function syncProfBudgetCurrency() {
    const w = currentWedding();
    const baseUsd = w ? Number(w.budgetUsd) || 0 : 0;
    const lbp = byId("profBudgetCurrency").value === "LBP";
    const inp = byId("profBudget");
    inp.value = baseUsd > 0 ? String(Math.round(lbp ? baseUsd * app.lbpRate : baseUsd)) : "";
    inp.placeholder = "0 (TBD)";
    inp.step = lbp ? "10000000" : "500";
  }

  function renderProfilePage() {
    renderHeaderAccountSlot({ signOutRedirect: "/" });
    const w = currentWedding();
    if (!w) {
      return;
    }

    const dateLabel = w.date && w.date !== "TBD" ? w.date : "Date TBD";
    const cityLabel = w.city || "All of Lebanon";
    byId("profAvatarInitials").textContent = coupleInitials(w.couple);
    byId("profHeroName").textContent = w.couple;
    byId("profHeroSub").textContent = `${w.email} · ${cityLabel} · ${dateLabel}`;

    byId("profCoupleNames").value = w.couple;
    byId("profEmailReadonly").value = w.email;
    byId("profWeddingDate").value = w.date && w.date !== "TBD" ? w.date : "";
    byId("profRegion").value = cityLabel;
    byId("profBudgetCurrency").value = app.currency;
    syncProfBudgetCurrency();

    byId("profRsvpUrlInput").value = `${window.location.origin}/rsvp/${encodeParam(w.rsvpToken)}`;

    const gSub = byId("googleLinkSubtext");
    const gAct = byId("googleLinkAction");
    if (w.googleLinked) {
      gSub.textContent = "Connected to your Google profile";
      gAct.replaceChildren(domEl("span", { className: "pill pill-green" }, "Connected"));
    } else {
      gSub.textContent = "Connect Google for one-click sign-in";
      gAct.replaceChildren(domEl("a", { href: "/auth/google?next=/profile", className: "profile-s26 btn-ghost" }, "Connect"));
    }

    byId("currentPwFieldWrap").hidden = !w.hasPassword;
    byId("profNewPwLabel").textContent = w.hasPassword ? "New Password" : "Set Account Password";
  }

  async function submitForm(e, btnId, path, payload, okMsg, failMsg, onSuccess) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const btn = byId(btnId);
    btn.disabled = true;
    try {
      const { data } = await apiPost(path, payload);
      if (data.ok && data.couple) {
        app.couple = data.couple;
        if (onSuccess) {
          onSuccess();
        }
        renderProfilePage();
        toast(okMsg);
      } else {
        toast(data.error || failMsg);
      }
    } finally {
      btn.disabled = false;
    }
  }

  bindCurrencyButtons(() => renderProfilePage());

  byId("profileDetailsForm").addEventListener("submit", e => {
    const currency = byId("profBudgetCurrency").value;
    submitForm(
      e,
      "saveProfBtn",
      "/wedding/update",
      {
        couple_names: byId("profCoupleNames").value.trim(),
        wedding_date: byId("profWeddingDate").value || "TBD",
        city: byId("profRegion").value,
        budget_total: Number(byId("profBudget").value) || 0,
        currency
      },
      "Profile saved.",
      "Could not update profile.",
      () => {
        app.currency = currency;
      }
    );
  });

  byId("profilePasswordForm").addEventListener("submit", e =>
    submitForm(
      e,
      "savePwBtn",
      "/profile/password",
      {
        current_password: byId("profCurrentPw").value,
        new_password: byId("profNewPw").value
      },
      "Password updated.",
      "Could not update password.",
      () => {
        byId("profCurrentPw").value = "";
        byId("profNewPw").value = "";
      }
    )
  );

  byId("profBudgetCurrency").addEventListener("change", syncProfBudgetCurrency);
  byId("copyRsvpLinkBtn").addEventListener("click", () => {
    const inp = byId("profRsvpUrlInput");
    if (navigator.clipboard && inp && inp.value) {
      navigator.clipboard.writeText(inp.value);
      toast("Guest RSVP link copied.");
    }
  });
  byId("profileSignOutBtn").addEventListener("click", () => signOutEverywhere("/"));

  renderProfilePage();
})();
