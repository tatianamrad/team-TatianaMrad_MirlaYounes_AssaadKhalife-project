  // ---------- what each step shows on the left ----------
  const PHOTOS = {
    1: { img: "/static/img/signup-step1.jpg", text: "From the first <em>yes</em><br>to the last dabke" },
    2: { img: "/static/img/signup-step2.jpg", text: "Two families,<br><em>one celebration</em>" },
    3: { img: "/static/img/signup-step3.jpg", text: "" }    // step 3 shows the couple's names instead
  };

  let step = 1;          // the step on screen now
  let stage = "";        // the answer to step 1
  let budget = 35000;    // optional budget choice in step 2

  // "mirla" -> "Mirla", "el khoury" -> "El Khoury"
  function capitalise(text) {
    return text.trim().toLowerCase().replace(/(^|[\s-])\S/g, letter => letter.toUpperCase());
  }

  // ---------- move between steps ----------
  function goToStep(n) {
    if (n < 1 || n > 3) return;
    step = n;
    // show only the current step
    [1, 2, 3].forEach(i => { document.getElementById("suStep" + i).hidden = i !== n; });
    // progress circles: done (pink), current (dark), later (outline)
    document.querySelectorAll(".su-progress li").forEach(li => {
      const i = Number(li.dataset.step);
      li.classList.toggle("done", i < n);
      li.classList.toggle("current", i === n);
      li.querySelector(".su-num").textContent = i < n ? "✓" : i;   // ✓ is a tick
    });
    // Back on steps 2 and 3, X on step 1
    document.getElementById("suBack").hidden = n === 1;
    document.getElementById("suClose").hidden = n !== 1;
    // the photo on the left
    const photo = document.getElementById("suPhoto");
    document.getElementById("suPhotoInner").style.backgroundImage = `url("${PHOTOS[n].img}")`;
    photo.classList.toggle("dim", n === 3);
    const names = coupleNames();
    document.getElementById("suPhotoText").innerHTML = n === 3
      ? `We're so excited for you,<br><em>${escapeHtml(names)}</em>`
      : PHOTOS[n].text;
    window.scrollTo(0, 0);
  }

  // ---------- step 1: pick one answer ----------
  document.querySelectorAll("#suStep1 .su-choice").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#suStep1 .su-choice").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      stage = btn.dataset.stage;
      document.getElementById("suNext1").disabled = false;
    });
  });

  // ---------- step 2: optional budget choice ----------
  document.querySelectorAll("#suBudgetChoices .su-choice").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#suBudgetChoices .su-choice").forEach(b => b.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      budget = Number(btn.dataset.budget) || 35000;
    });
  });

  // ---------- step 2: names + date ----------
  const val = id => document.getElementById(id).value.trim();

  function coupleNames() {
    const me = capitalise(val("suFirst"));
    const partner = capitalise(val("suPartnerFirst"));
    return me && partner ? `${me} & ${partner}` : (me || partner || "New Couple");
  }

  function checkStep2() {
    const undecided = document.getElementById("suUndecided").checked;
    document.getElementById("suDate").disabled = undecided;      // grey out the date when still deciding
    const namesDone = ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast"].every(id => val(id) !== "");
    document.getElementById("suNext2").disabled = !(namesDone && (undecided || val("suDate") !== ""));
  }
  ["suFirst", "suLast", "suPartnerFirst", "suPartnerLast", "suDate", "suUndecided"].forEach(id => {
    document.getElementById(id).addEventListener("input", checkStep2);
    document.getElementById(id).addEventListener("change", checkStep2);
  });

  // ---------- step 3: email + password ----------
  function checkStep3() {
    const emailOk = document.getElementById("suEmail").checkValidity() && val("suEmail") !== "";
    const passOk = document.getElementById("suPassword").value.length >= 8;
    document.getElementById("suNext3").disabled = !(emailOk && passOk);
  }
  document.getElementById("suEmail").addEventListener("input", checkStep3);
  document.getElementById("suPassword").addEventListener("input", checkStep3);

  async function submitSignup(e) {
    e.preventDefault();
    const btn = document.getElementById("suNext3");
    btn.disabled = true;                                   // stops double clicks
    const undecided = document.getElementById("suUndecided").checked;
    const { data } = await apiPost("/signup", {
      email: val("suEmail").toLowerCase(),
      password: document.getElementById("suPassword").value,
      couple_names: coupleNames(),
      account_name: capitalise(val("suFirst") + " " + val("suLast")),
      wedding_date: undecided ? "" : val("suDate"),
      budget_total: budget,
      currency: "USD",
      next: app.nextUrl
    });
    if (data.ok) {
      // couples still looking for a venue go straight to the venue map
      const goTo = stage === "venue" && (!app.nextUrl || app.nextUrl === "/dashboard") ? "/map" : (data.redirectUrl || "/dashboard");
      window.location.assign(goTo);
    } else {
      toast(data.error || "Could not create your account.");
      btn.disabled = false;
    }
  }

  goToStep(1);
