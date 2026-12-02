    function renderProfilePage() {
      renderHeaderAccountSlot({ signOutRedirect: "/" });
      const w = currentWedding();
      if (!w) return;

      document.getElementById("profAvatarInitials").textContent = coupleInitials(w.couple);
      document.getElementById("profHeroName").textContent = w.couple;
      document.getElementById("profHeroSub").textContent = `${w.email} · ${w.city} · ${w.date}`;

      document.getElementById("profCoupleNames").value = w.couple;
      document.getElementById("profEmailReadonly").value = w.email;
      document.getElementById("profWeddingDate").value = w.date;
      document.getElementById("profRegion").value = w.city;
      document.getElementById("profBudgetCurrency").value = app.currency;
      syncProfBudgetCurrency();

      const fullRsvp = `${window.location.origin}/rsvp/${w.rsvpToken}`;
      document.getElementById("profRsvpUrlInput").value = fullRsvp;

      const gSub = document.getElementById("googleLinkSubtext");
      const gAct = document.getElementById("googleLinkAction");
      if (w.googleLinked) {
        gSub.textContent = "Connected to your Google profile";
        gAct.innerHTML = `<span class="pill pill-green">Connected</span>`;
      } else {
        gSub.textContent = "Connect Google for one-click sign-in";
        gAct.innerHTML = `<a href="/auth/google?next=/profile" class="profile-s26 btn-ghost">Connect</a>`;
      }

      const curWrap = document.getElementById("currentPwFieldWrap");
      const newLbl = document.getElementById("profNewPwLabel");
      if (w.hasPassword) {
        curWrap.style.display = "flex";
        newLbl.textContent = "New Password";
      } else {
        curWrap.style.display = "none";
        newLbl.textContent = "Set Account Password";
      }
    }

    function syncProfBudgetCurrency() {
      const w = currentWedding();
      const baseUsd = w ? w.budgetUsd : 35000;
      const curr = document.getElementById("profBudgetCurrency").value;
      const inp = document.getElementById("profBudget");
      if (curr === "LBP") {
        inp.value = Math.round(baseUsd * app.lbpRate);
        inp.step = "10000000";
      } else {
        inp.value = Math.round(baseUsd);
        inp.step = "500";
      }
    }

    async function setProfileCurrency(curr) {
      const { data } = await apiPost("/preferences/currency", { currency: curr });
      if (data.ok) {
        app.currency = data.currency;
        renderProfilePage();
      }
    }

    async function saveProfileDetails(e) {
      e.preventDefault();
      const btn = document.getElementById("saveProfBtn");
      btn.disabled = true;
      try {
        const payload = {
          couple_names: document.getElementById("profCoupleNames").value.trim(),
          wedding_date: document.getElementById("profWeddingDate").value,
          city: document.getElementById("profRegion").value,
          budget_total: Number(document.getElementById("profBudget").value) || 35000,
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
      if (navigator.clipboard && inp.value) {
        navigator.clipboard.writeText(inp.value);
        toast("Guest RSVP link copied.");
      }
    }

    renderProfilePage();
