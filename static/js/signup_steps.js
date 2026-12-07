/*
 * static/js/signup_steps.js -- 3-step couple registration & onboarding wizard (signup_steps.html).
 */
(() => {
  const byId = id => document.getElementById(id);
  const val = id => byId(id).value.trim();
  const capitalise = text => text.trim().toLowerCase().replace(/(^|[\s-])\S/g, ch => ch.toUpperCase());

  const isOnboarding = Boolean(app.onboardingMode);
  const maxStep = isOnboarding ? 2 : 3;
  let step = 1;
  let stage = "";
  let budget = 0;

  function coupleNames() {
    const me = capitalise(val("suFirst"));
    const partner = capitalise(val("suPartnerFirst"));
    return me && partner ? `${me} & ${partner}` : (me || partner || "New Couple");
  }

  function weddingPayload() {
    const undecided = byId("suUndecided").checked;
    return {
      couple_names: coupleNames(),
      account_name: capitalise(`${val("suFirst")} ${val("suLast")}`),
      wedding_date: undecided ? "TBD" : (val("suDate") || "TBD"),
      city: val("suCity") || "All of Lebanon",
      budget_total: budget,
      currency: "USD"
    };
  }

  function syncGoogleSignupHref() {
    const gBtn = byId("suGoogleBtn");
    if (!gBtn) {
      return;
    }
    const p = weddingPayload();
    const params = new URLSearchParams({
      couple_names: p.couple_names,
      wedding_date: p.wedding_date,
      city: p.city,
      budget_total: String(budget)
    });
    if (app.nextUrl) {
      params.set("next", safeInternalPath(app.nextUrl, "/dashboard"));
    }
    if (stage) {
      params.set("stage", stage);
    }
    gBtn.setAttribute("href", safeUrl(`/auth/google?${params.toString()}`));
  }

  function renderStepPhotoCaption(n) {
    const captionEl = byId("suPhotoText");
    if (!captionEl) {
      return;
    }
    if (n === 1) {
      captionEl.replaceChildren("From the first ", domEl("em", null, "yes"), document.createElement("br"), "to the last dabke");
    } else if (n === 2) {
      captionEl.replaceChildren("Two families,", document.createElement("br"), domEl("em", null, "one celebration"));
    } else {
      captionEl.replaceChildren("We're so excited for you,", document.createElement("br"), domEl("em", null, coupleNames()));
    }
  }

  function goToStep(n, focusHeading = false) {
    if (n < 1 || n > maxStep) {
      return;
    }
    step = n;
    [1, 2, 3].forEach(i => {
      byId(`suStep${i}`).hidden = i !== n;
    });

    document.querySelectorAll(".su-progress li").forEach(li => {
      const i = Number(li.dataset.step);
      if (isOnboarding && i === 3) {
        li.hidden = true;
        return;
      }
      li.classList.toggle("done", i < n);
      li.classList.toggle("current", i === n);
      if (i === n) {
        li.setAttribute("aria-current", "step");
      } else {
        li.removeAttribute("aria-current");
      }
      li.querySelector(".su-num").textContent = i < n ? "✓" : String(i);
    });

    byId("suBack").hidden = n === 1;
    byId("suClose").hidden = n !== 1;

    const photoInner = byId("suPhotoInner");
    photoInner.classList.remove("su-photo--step-1", "su-photo--step-2", "su-photo--step-3");
    photoInner.classList.add(`su-photo--step-${n}`);
    byId("suPhoto").classList.toggle("dim", n === 3);
    renderStepPhotoCaption(n);
    if (n === 3) {
      syncGoogleSignupHref();
    }

    window.scrollTo(0, 0);
    if (focusHeading) {
      const heading = document.querySelector(`#suStep${n} h1, #suStep${n} h2`);
      if (heading) {
        heading.focus();
      }
    }
  }

  function bindChoiceGroup(selector, onSelect) {
    const buttons = document.querySelectorAll(selector);
    buttons.forEach(btn => {
      btn.addEventListener("click", () => {
        buttons.forEach(b => b.setAttribute("aria-pressed", "false"));
        btn.setAttribute("aria-pressed", "true");
        onSelect(btn);
      });
    });
  }

  bindChoiceGroup("#suStep1 .su-choice", btn => {
    stage = btn.dataset.stage || "";
    byId("suNext1").disabled = false;
  });

  bindChoiceGroup("#suBudgetChoices .su-choice", btn => {
    budget = Number(btn.dataset.budget) || 0;
  });

  function checkStep2() {
    const undecided = byId("suUndecided").checked;
    byId("suDate").disabled = undecided;
    const namesDone = ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast"].every(id => val(id) !== "");
    byId("suNext2").disabled = !(namesDone && (undecided || val("suDate") !== ""));
  }

  ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast", "suDate", "suUndecided", "suCity"].forEach(id => {
    const el = byId(id);
    if (el) {
      el.addEventListener("input", checkStep2);
      el.addEventListener("change", checkStep2);
    }
  });

  function checkStep3() {
    const emailEl = byId("suEmail");
    byId("suNext3").disabled = !(emailEl.checkValidity() && val("suEmail") !== "" && byId("suPassword").value.length >= 8);
  }
  byId("suEmail").addEventListener("input", checkStep3);
  byId("suPassword").addEventListener("input", checkStep3);

  const resolveDestination = redirectCandidate =>
    stage === "venue" && (!app.nextUrl || app.nextUrl === "/dashboard")
      ? "/map"
      : safeInternalPath(redirectCandidate || app.nextUrl, "/dashboard");

  byId("suBack").addEventListener("click", () => goToStep(step - 1, true));
  byId("suNext1").addEventListener("click", () => goToStep(2, true));
  byId("suNext2").addEventListener("click", async () => {
    if (!isOnboarding) {
      goToStep(3, true);
      return;
    }
    const nextBtn = byId("suNext2");
    nextBtn.disabled = true;
    const { data } = await apiPost("/wedding/update", weddingPayload());
    if (data.ok) {
      window.location.assign(resolveDestination(app.nextUrl));
    } else {
      toast(data.error || "Could not save your wedding details.");
      nextBtn.disabled = false;
    }
  });

  const signupForm = byId("suSignupForm");
  if (signupForm) {
    signupForm.addEventListener("submit", async e => {
      e.preventDefault();
      if (!signupForm.checkValidity()) {
        signupForm.reportValidity();
        return;
      }
      const btn = byId("suNext3");
      btn.disabled = true;
      const { data } = await apiPost("/signup", {
        ...weddingPayload(),
        email: val("suEmail").toLowerCase(),
        password: byId("suPassword").value,
        next: app.nextUrl
      });
      if (data.ok) {
        window.location.assign(resolveDestination(data.redirectUrl));
      } else {
        toast(data.error || "Could not create your account.");
        btn.disabled = false;
      }
    });
  }

  if (isOnboarding) {
    const loginNote = byId("suLoginNote");
    if (loginNote) {
      loginNote.hidden = true;
    }
    const closeLink = byId("suClose");
    if (closeLink) {
      closeLink.setAttribute("href", safeInternalPath(app.nextUrl, "/dashboard"));
      closeLink.setAttribute("aria-label", "Skip for now and go to dashboard");
    }
    byId("suNext2").textContent = "Start planning";
    if (app.prefillFirst) {
      byId("suFirst").value = app.prefillFirst;
    }
    if (app.prefillLast) {
      byId("suLast").value = app.prefillLast;
    }
    checkStep2();
  }

  goToStep(1, false);
})();
