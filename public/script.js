// Student side of the examination.
// The server owns the clock, the questions and the marks. This file only shows them.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = "maths-exam";
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: the exam code still works */ } },
    clear() { try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ } },
  };
  let me = store.get();          // { token, code }
  let info = null, paper = null, screen = "";
  const mono = () => performance.now() / 1000;

  // ---------- talking to the server ----------
  class Offline extends Error {}
  async function api(path, body = {}, opts = {}) {
    let res;
    try {
      res = await fetch("/api/" + path, {
        method: "POST", cache: "no-store", keepalive: !!opts.keepalive,
        headers: { "Content-Type": "application/json", "X-Exam-Token": me.token || "" },
        body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
      });
    } catch { throw new Offline(); }
    if (res.status >= 500) throw new Offline();
    try { return await res.json(); } catch { throw new Offline(); }
  }
  const setNet = (ok) => { $("net").hidden = ok; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function insist(path, body) {            // keeps trying while the internet is down
    for (let n = 0; ; n++) {
      try { const r = await api(path, body); setNet(true); return r; }
      catch (e) { if (!(e instanceof Offline)) throw e; setNet(false); await wait(Math.min(8000, 1000 + n * 1000)); }
    }
  }

  // ---------- small helpers ----------
  function h(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const k in props || {}) { if (k === "class") n.className = props[k]; else if (k in n) n[k] = props[k]; else n.setAttribute(k, props[k]); }
    n.append(...kids.filter((k) => k !== null && k !== undefined));
    return n;
  }
  // Shows 1/4 as a proper fraction, one number over the other.
  function maths(text) {
    const m = /^(\d+)\/(\d+)$/.exec(text || "");
    if (!m) return document.createTextNode(text ?? "");
    return h("span", { class: "frac" }, h("span", { class: "sr" }, `${m[1]} over ${m[2]}`), h("span", { class: "n", ariaHidden: "true" }, m[1]), h("span", { class: "d", ariaHidden: "true" }, m[2]));
  }
  const pad = (n) => String(n).padStart(2, "0");
  function clock(sec, hours) {
    sec = Math.max(0, Math.ceil(sec));
    return hours ? `${Math.floor(sec / 3600)}:${pad(Math.floor(sec % 3600 / 60))}:${pad(sec % 60)}` : `${Math.floor(sec / 60)}:${pad(sec % 60)}`;
  }
  function words(sec) {
    const hr = Math.floor(sec / 3600), mi = Math.round(sec % 3600 / 60), a = [];
    if (hr) a.push(hr + (hr === 1 ? " hour" : " hours"));
    if (mi) a.push(mi + (mi === 1 ? " minute" : " minutes"));
    return a.join(" ") || sec + " seconds";
  }
  const spaced = (c) => c ? c.slice(0, 3) + " " + c.slice(3) : "";
  function show(name) {
    screen = name;
    for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== "screen-" + name;
    window.scrollTo(0, 0);
  }
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  function signedOut(msg) {
    store.clear(); me = {}; live = false;
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
    show("register"); $("dlg-resume").showModal();
    $("resume").querySelector(".form-error").textContent = msg || "";
  }

  // ---------- 1. registration ----------
  const nice = { name: "your name", roll: "your roll number", class: "your class", section: "your section", school: "your school" };
  $("register").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, err = f.querySelector(".form-error"), btn = f.querySelector("button");
    const data = Object.fromEntries(new FormData(f));
    let first = null;
    for (const k in nice) { const bad = !data[k].trim(); f.elements[k].setAttribute("aria-invalid", bad); if (bad && !first) first = k; }
    if (first) { err.textContent = `Please write ${nice[first]}.`; f.elements[first].focus(); return; }
    if (!/\d/.test(data.roll)) { err.textContent = "Please check your roll number. It needs a number, like 12 or 3A-12."; f.elements.roll.setAttribute("aria-invalid", true); f.elements.roll.focus(); return; }
    err.textContent = ""; btn.disabled = true;
    try {
      const r = await api("register", data);
      if (r.error) {
        err.textContent = r.message;
        const at = { bad_roll: "roll", duplicate: "roll", not_listed: "roll", bad_name: "name" }[r.error];
        if (at) { f.elements[at].setAttribute("aria-invalid", true); f.elements[at].focus(); }
        return;
      }
      me = { token: r.token, code: r.code }; store.set(me); f.reset(); await route();
    } catch (x) { if (!(x instanceof Offline)) throw x; err.textContent = "No internet. Please check the connection and press Next again."; }
    finally { btn.disabled = false; }
  });

  $("open-resume").addEventListener("click", () => $("dlg-resume").showModal());
  $("resume").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = e.target.querySelector(".form-error"), btn = e.target.querySelector("[type=submit]");
    const roll = $("r-roll").value, code = $("r-code").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!roll.trim() || !code) { err.textContent = "Please write your roll number and exam code."; return; }
    btn.disabled = true; err.textContent = "";
    try {
      const r = await api("resume", { roll, code });
      if (r.error) { err.textContent = r.message; return; }
      me = { token: r.token, code }; store.set(me); $("dlg-resume").close(); e.target.reset(); await route();
    } catch (x) { if (!(x instanceof Offline)) throw x; err.textContent = "No internet. Please try again."; }
    finally { btn.disabled = false; }
  });

  // ---------- 2. instructions ----------
  function showReady() {
    $("my-code").textContent = spaced(me.code); $("code-box").hidden = !me.code;
    if (info) {
      $("r-count").textContent = info.questions + " questions"; $("r-marks").textContent = info.marks + " marks";
      $("r-each").textContent = words(info.questionSeconds); $("r-total").textContent = words(info.questionSeconds * info.questions);
    }
    $("ready-check").checked = false; $("start").disabled = true; $("start-error").textContent = "";
    show("ready");
  }
  $("ready-check").addEventListener("change", (e) => { $("start").disabled = !e.target.checked; });
  $("start").addEventListener("click", async () => {
    $("start").disabled = true; goFull();
    try {
      const st = await api("start");
      if (st.error === "signed_out") return signedOut(st.message);
      if (st.error) { $("start-error").textContent = st.message; $("start").disabled = false; return; }
      await enter(st);
    } catch (x) { if (!(x instanceof Offline)) throw x; $("start-error").textContent = "No internet. Please press Start again."; $("start").disabled = false; }
  });

  // ---------- 3. the exam ----------
  let live = false, cur = 1, limit = 180, t0 = 0, totalLeft = 0, syncing = false;
  let left = {}, vals = {};                 // seconds left and answer for each question
  let unsent = new Map(), want = null;      // answers and a move not yet confirmed by the server
  let warned = false, lastSync = 0;

  const qLeft = (q) => q === cur ? left[q] - (mono() - t0) : left[q];
  const allLeft = () => totalLeft - (mono() - t0);

  async function enter(st) {
    if (st.status === "submitted") return showDone(st);
    if (!paper) { const p = await insist("paper"); if (p.error) return route(); paper = new Map(p.paper.map((x) => [x.q, x])); }
    unsent = new Map(); want = null; cur = st.current; live = true;
    for (const n of document.querySelectorAll("#screen-exam [data-school]")) n.textContent = st.school;
    $("s-name").textContent = st.student.name; $("s-roll").textContent = "Roll number " + st.student.roll;
    $("code-small").textContent = me.code ? "My exam code: " + spaced(me.code) : "";
    buildSquares(st.questions); take(st); show("exam"); draw();
    history.pushState({ exam: 1 }, "");
  }

  // Take the server's word for the time, the open question and saved answers.
  function take(st) {
    if (st.error === "signed_out") { signedOut(st.message); return; }
    if (st.error) return;
    if (st.status === "submitted") { showDone(st); return; }
    const before = cur;
    limit = st.qLimit; totalLeft = st.totalLeft; t0 = mono(); lastSync = t0;
    for (const x of st.questions) { left[x.q] = x.left; if (!unsent.has(x.q)) vals[x.q] = x.v || ""; }
    if (want === null) cur = st.current;
    if (screen === "exam" && cur !== before) draw();
    else squares();
  }

  // One request at a time, in order. Nothing is forgotten if the internet drops.
  async function pump() {
    if (syncing || !live) return;
    syncing = true;
    try {
      while (live && (unsent.size || want !== null)) {
        const body = {}, entry = unsent.size ? unsent.entries().next().value : null, go = want;
        if (entry) body.answer = { q: entry[0], v: entry[1] };
        if (go !== null && unsent.size <= 1) body.goto = go;
        let st;
        try { st = await api("act", body); setNet(true); }
        catch (e) { if (!(e instanceof Offline)) throw e; setNet(false); await wait(2500); continue; }
        if (entry && unsent.get(entry[0]) === entry[1]) unsent.delete(entry[0]);
        if (body.goto !== undefined && want === go) want = null;
        take(st);
        if (!unsent.size && live && !st.error) $("saved").textContent = entry ? "Saved" : "";
      }
    } finally { syncing = false; }
  }
  async function check() {                     // ask the server where we are
    if (syncing || !live) return;
    if (unsent.size || want !== null) return pump();
    syncing = true;
    try { take(await api("state")); setNet(true); } catch (e) { if (!(e instanceof Offline)) throw e; setNet(false); lastSync = mono() - 25; }
    finally { syncing = false; }
    if (unsent.size || want !== null) pump();
  }

  let typing = 0;
  function answer(q, v, now) {
    if (qLeft(q) <= 0) return;
    vals[q] = v; unsent.set(q, v); $("saved").textContent = ""; squares();
    clearTimeout(typing); typing = setTimeout(pump, now ? 0 : 450);
  }
  const canOpen = (q) => paper.has(q) && left[q] > 0.5;
  function go(q) {
    if (q === cur || !canOpen(q)) return;
    const now = mono(), gone = now - t0;
    left[cur] = Math.max(0, left[cur] - gone); totalLeft -= gone; t0 = now;
    cur = q; want = q; draw(); clearTimeout(typing); pump();
  }
  const order = () => [...paper.keys()];
  const nextOpen = (from) => { const o = order(), i = o.indexOf(from); return [...o.slice(i + 1), ...o.slice(0, i)].find(canOpen); };
  const following = () => order().find((q) => q > cur && canOpen(q));
  const previous = () => order().filter((q) => q < cur && canOpen(q)).pop();

  function draw() {
    const p = paper.get(cur); warned = false; stopTalking();
    $("q-num").textContent = cur; $("q-marks").textContent = p.marks + " marks"; $("q-topic").textContent = p.topic;
    $("q-prompt").textContent = p.prompt; $("warn").textContent = ""; $("saved").textContent = ""; $("pencil").classList.remove("short");
    $("q-art").replaceChildren(...(p.art ? [window.drawArt(p.art)].filter(Boolean) : []));
    const box = $("q-answer"), q = cur;
    if (p.kind === "mcq") {
      box.replaceChildren(h("fieldset", { class: "choices" }, h("legend", { class: "sr" }, "Choose one answer"),
        ...p.options.map((o) => h("label", { class: "choice" },
          h("input", { type: "radio", name: "a" + q, value: o.id, checked: vals[q] === o.id, onchange: () => answer(q, o.id, true) }),
          h("span", {}, maths(o.text))))));
    } else {
      const inp = h("input", { id: "typed", class: "typed", type: "text", inputMode: "numeric", maxLength: 12, autocomplete: "off", value: vals[q] || "" });
      inp.setAttribute("aria-labelledby", "q-prompt typed-label");
      inp.addEventListener("input", () => answer(q, inp.value));
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("next").click(); } });
      box.replaceChildren(h("div", { class: "typed-row" }, h("label", { htmlFor: "typed", id: "typed-label" }, "My answer"), inp, p.unit ? h("span", { class: "unit" }, p.unit) : null));
    }
    squares(); tick();
    if (screen === "exam" && !document.querySelector("dialog[open]")) $("q-prompt").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  function buildSquares(list) {
    $("squares").replaceChildren(...list.map(({ q }) => h("li", {}, h("button", { type: "button", class: "sq", id: "sq" + q, onclick: () => go(q) }, String(q)))));
  }
  function squares() {
    if (!paper) return;
    let done = 0;
    for (const q of paper.keys()) {
      const b = $("sq" + q), has = !!String(vals[q] || "").trim(), shut = q !== cur && left[q] <= 0.5;
      if (has) done++;
      b.className = "sq" + (has ? " done" : "") + (shut ? " shut" : "") + (q === cur ? " here" : "");
      b.disabled = shut; b.setAttribute("aria-current", q === cur ? "step" : "false");
      b.setAttribute("aria-label", `Question ${q}, ${has ? "answered" : "empty"}${shut ? ", time over" : ""}`);
    }
    $("progress-text").textContent = `${done} of ${paper.size} answered`;
    $("prev").disabled = previous() === undefined;
    $("next").disabled = following() === undefined;
  }

  function tick() {
    if (!live || screen !== "exam") return;
    const all = allLeft(), ql = Math.min(qLeft(cur), all);
    $("total-clock").textContent = clock(all, true);
    $("total-clock").classList.toggle("low", all <= 300);
    $("q-clock").textContent = clock(ql);
    $("pencil-body").style.width = Math.max(0, Math.min(100, ql / limit * 100)) + "%";
    if (ql <= 30 && ql > 0 && !warned) { warned = true; $("pencil").classList.add("short"); $("warn").textContent = "30 seconds left for this question."; }
    if (all <= 0) {                                         // the whole-exam clock comes first
      for (const i of $("q-answer").querySelectorAll("input")) i.disabled = true;
      $("warn").textContent = "Time is up. Your exam is being submitted.";
      if (mono() - lastSync > 1) { lastSync = mono(); want = null; unsent.size ? pump() : check(); }
    } else if (ql <= 0) {
      left[cur] = 0;
      const n = nextOpen(cur);
      if (n !== undefined) { const old = cur; totalLeft = all; t0 = mono(); cur = n; draw(); $("warn").textContent = `Time was up for question ${old}. This is question ${n}.`; clearTimeout(typing); unsent.size ? pump() : check(); }
      else if (mono() - lastSync > 1) { lastSync = mono(); check(); }
    } else if (mono() - lastSync > 30) { lastSync = mono(); check(); }
  }
  setInterval(tick, 250);

  $("next").addEventListener("click", () => { const q = following(); if (q) go(q); });
  $("prev").addEventListener("click", () => { const q = previous(); if (q) go(q); });

  // ---------- submitting ----------
  $("submit").addEventListener("click", () => {
    const empty = order().filter((q) => !String(vals[q] || "").trim()), still = empty.filter((q) => qLeft(q) > 1);
    $("ds-text").textContent = !empty.length ? "You have answered every question."
      : `You have ${empty.length} empty ${empty.length === 1 ? "question" : "questions"}.` + (still.length ? ` You can still answer ${still.length > 8 ? still.length + " of them" : "number " + still.join(", ")}.` : "");
    $("ds-error").textContent = ""; $("really").disabled = false; $("dlg-submit").showModal();
  });
  let sending = false;
  $("really").addEventListener("click", async () => {
    if (sending) return;
    sending = true; $("really").disabled = true; $("really").textContent = "Submitting";
    try {
      want = null; clearTimeout(typing); await pump();
      while (syncing) await wait(100);
      if (!live) return;
      const st = await insist("submit");
      if (st.error) { $("ds-error").textContent = st.message; $("really").disabled = false; return; }
      showDone(st);
    } finally { sending = false; $("really").textContent = "Submit exam"; }
  });

  // ---------- 4. finished ----------
  function showDone(st) {
    live = false; stopTalking();
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $("done-title").textContent = st.reason === "time_up" ? "Time is up. Your exam is submitted." : "Well done. Your exam is submitted.";
    $("done-who").textContent = `${st.student.name}, roll number ${st.student.roll}`;
    $("done-result").replaceChildren(st.result
      ? h("p", { class: "score" }, h("b", {}, `${st.result.marks}`), ` out of ${st.result.total} marks`, h("span", {}, `${Number(st.result.percentage)}%`))
      : h("p", { class: "later" }, "Your teacher will tell you your marks later."));
    const when = new Date(st.submittedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    $("done-receipt").replaceChildren(...[["Receipt", st.receipt], ["Submitted", when], ["Questions answered", String(st.answered)]].flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, b)]));
    $("done-review").replaceChildren(...(st.review ? [h("h2", {}, "My answers"), h("ol", { class: "review" }, ...st.review.map((r) => h("li", { class: r.correct ? "right" : "wrong", value: r.q },
      h("p", {}, r.prompt), h("p", {}, r.yours ? h("span", {}, "My answer: ", maths(r.yours)) : "No answer", h("b", {}, r.correct ? " Correct" : " Not correct")),
      r.correct ? null : h("p", {}, "Right answer: ", maths(r.answer), r.unit ? " " + r.unit : ""))))] : []));
    show("done"); $("done-title").tabIndex = -1; $("done-title").focus();
  }
  $("finish").addEventListener("click", () => { store.clear(); me = {}; paper = null; vals = {}; left = {}; boot(); });

  // ---------- staying in the exam ----------
  const canFull = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  function goFull() { if (canFull && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }
  function away(text, why) {
    if (!live) return;
    if (why) api("left", { why }, { keepalive: true }).catch(() => {});
    $("da-text").textContent = text;
    if (!$("dlg-away").open) { $("dlg-submit").close(); $("dlg-away").showModal(); }
  }
  $("dlg-away").addEventListener("cancel", (e) => e.preventDefault());
  $("back-in").addEventListener("click", () => { $("dlg-away").close(); goFull(); $("q-prompt").focus(); });
  let leftAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (!live) return;
    if (document.hidden) { leftAt = mono(); away("You left the exam page. The clock did not stop. Please stay here until you finish.", "hidden"); }
    else check();
  });
  document.addEventListener("fullscreenchange", () => {
    if (live && !document.fullscreenElement && !document.hidden && mono() - leftAt > 1) away("The exam must fill the screen. The clock is still running.", "fullscreen");
  });
  window.addEventListener("beforeunload", (e) => { if (live) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("popstate", () => { if (live) { history.pushState({ exam: 1 }, ""); away("The browser's back button is not used in this exam. Use the Back button on the page."); } });
  document.addEventListener("contextmenu", (e) => { if (live) e.preventDefault(); });
  window.addEventListener("online", () => check());

  // ---------- help with reading and seeing ----------
  const synth = window.speechSynthesis;
  const stopTalking = () => { if (synth) synth.cancel(); };
  if (!synth) $("speak").hidden = true;
  $("speak").addEventListener("click", () => {
    if (synth.speaking) { stopTalking(); return; }
    const p = paper.get(cur), say = (t) => t.replace(/_{2,}/g, " blank ").replace(/×/g, " times ").replace(/÷/g, " divided by ").replace(/−/g, " minus ").replace(/\+/g, " plus ")
      .replace(/☐/g, " box ").replace(/=/g, " equals ").replace(/\bRs (\d+)/g, "$1 rupees").replace(/(\d),(\d{3})/g, "$1$2").replace(/^[<>] \((.*)\)$/, "$1").replace(/^(\d+)\/(\d+)$/, "$1 over $2").replace(/equals +\((.*)\)/, "$1");
    const bits = [p.prompt, p.art && p.art.alt, ...(p.options || []).map((o, i) => `Answer ${i + 1}: ${say(o.text)}.`)].filter(Boolean).map(say);
    const u = new SpeechSynthesisUtterance(bits.join(" ")); u.lang = "en-GB"; u.rate = 0.85; synth.speak(u);
  });
  for (const [id, cls] of [["bigger", "big-words"], ["contrast", "strong"]]) $(id).addEventListener("click", (e) => {
    const on = document.documentElement.classList.toggle(cls); e.target.setAttribute("aria-pressed", on);
  });

  // ---------- start ----------
  async function route() {
    if (!me.token) { show("register"); return; }
    const st = await insist("state");
    if (st.error) return signedOut(st.message);
    if (st.status === "registered") return showReady();
    await enter(st);
    if (live && canFull && !document.fullscreenElement) away("Your exam is still open. Press the button to carry on.");
  }
  async function boot() {
    info = await insist("info");
    for (const n of document.querySelectorAll("[data-title]")) n.textContent = info.title;
    document.title = info.title;
    if (info.school && info.school !== "Our School") $("f-school").value = $("f-school").defaultValue = info.school;
    if (!info.open && !me.token) $("register").querySelector(".form-error").textContent = "The exam is not open right now. Please ask your teacher.";
    await route();
  }
  boot();
})();
