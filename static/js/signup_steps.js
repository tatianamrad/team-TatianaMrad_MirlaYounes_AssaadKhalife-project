/*
 * static/js/signup_steps.js -- 3-step Zola-style couple registration wizard (signup_steps.html).
 */
(() => {
  let step = 1;
  let stage = "";
  let budget = 35000;

  function capitalise(text) {
    return text.trim().toLowerCase().replace(/(^|[\s-])\S/g, letter => letter.toUpperCase());
  }

  const val = id => document.getElementById(id).value.trim();

  function coupleNames() {
    const me = capitalise(val("suFirst"));
    const partner = capitalise(val("suPartnerFirst"));
    return me && partner ? `${me} & ${partner}` : (me || partner || "New Couple");
  }

  function renderStepPhotoCaption(n) {
    const captionEl = document.getElementById("suPhotoText");
    if (!captionEl) {
      return;
    }
    if (n === 1) {
      captionEl.replaceChildren(
        "From the first ",
        domEl("em", null, "yes"),
        document.createElement("br"),
        "to the last dabke"
      );
    } else if (n === 2) {
      captionEl.replaceChildren(
        "Two families,",
        document.createElement("br"),
        domEl("em", null, "one celebration")
      );
    } else {
      captionEl.replaceChildren(
        "We're so excited for you,",
        document.createElement("br"),
        domEl("em", null, coupleNames())
      );
    }
  }

  function goToStep(n, focusHeading = false) {
    if (n < 1 || n > 3) {
      return;
    }
    step = n;
    [1, 2, 3].forEach(i => {
      document.getElementById(`suStep${i}`).hidden = i !== n;
    });

    document.querySelectorAll(".su-progress li").forEach(li => {
      const i = Number(li.dataset.step);
      li.classList.toggle("done", i < n);
      li.classList.toggle("current", i === n);
      if (i === n) {
        li.setAttribute("aria-current", "step");
      } else {
        li.removeAttribute("aria-current");
      }
      li.querySelector(".su-num").textContent = i < n ? "✓" : String(i);
    });

    document.getElementById("suBack").hidden = n === 1;
    document.getElementById("suClose").hidden = n !== 1;

    const photo = document.getElementById("suPhoto");
    const photoInner = document.getElementById("suPhotoInner");
    photoInner.classList.remove("su-photo--step-1", "su-photo--step-2", "su-photo--step-3");
    photoInner.classList.add(`su-photo--step-${n}`);
    photo.classList.toggle("dim", n === 3);
    renderStepPhotoCaption(n);

    window.scrollTo(0, 0);
    if (focusHeading) {
      const heading = document.querySelector(`#suStep${n} h1`);
      if (heading) {
        heading.focus();
      }
    }
  }

  document.querySelectorAll("#suStep1 .su-choice").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#suStep1 .su-choice").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      stage = btn.dataset.stage || "";
      document.getElementById("suNext1").disabled = false;
    });
  });

  document.querySelectorAll("#suBudgetChoices .su-choice").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#suBudgetChoices .su-choice").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      budget = Number(btn.dataset.budget) || 35000;
    });
  });

  function checkStep2() {
    const undecided = document.getElementById("suUndecided").checked;
    document.getElementById("suDate").disabled = undecided;
    const namesDone = ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast"].every(id => val(id) !== "");
    document.getElementById("suNext2").disabled = !(namesDone && (undecided || val("suDate") !== ""));
  }

  ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast", "suDate", "suUndecided"].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener("input", checkStep2);
    el.addEventListener("change", checkStep2);
  });

  function checkStep3() {
    const emailEl = document.getElementById("suEmail");
    const emailOk = emailEl.checkValidity() && val("suEmail") !== "";
    const passOk = document.getElementById("suPassword").value.length >= 8;
    document.getElementById("suNext3").disabled = !(emailOk && passOk);
  }

  document.getElementById("suEmail").addEventListener("input", checkStep3);
  document.getElementById("suPassword").addEventListener("input", checkStep3);

  document.getElementById("suBack").addEventListener("click", () => goToStep(step - 1, true));
  document.getElementById("suNext1").addEventListener("click", () => goToStep(2, true));
  document.getElementById("suNext2").addEventListener("click", () => goToStep(3, true));

  const signupForm = document.getElementById("suSignupForm");
  if (signupForm) {
    signupForm.addEventListener("submit", async e => {
      e.preventDefault();
      if (!signupForm.checkValidity()) {
        signupForm.reportValidity();
        return;
      }
      const btn = document.getElementById("suNext3");
      btn.disabled = true;
      try {
        const undecided = document.getElementById("suUndecided").checked;
        const { data } = await apiPost("/signup", {
          email: val("suEmail").toLowerCase(),
          password: document.getElementById("suPassword").value,
          couple_names: coupleNames(),
          account_name: capitalise(`${val("suFirst")} ${val("suLast")}`),
          wedding_date: undecided ? "" : val("suDate"),
          budget_total: budget,
          currency: "USD",
          next: app.nextUrl
        });
        if (data.ok) {
          const goTo = stage === "venue" && (!app.nextUrl || app.nextUrl === "/dashboard")
            ? "/map"
            : safeInternalPath(data.redirectUrl, "/dashboard");
          window.location.assign(goTo);
        } else {
          toast(data.error || "Could not create your account.");
          btn.disabled = false;
        }
      } catch (_err) {
        btn.disabled = false;
      }
    });
  }

  goToStep(1, false);
})();
