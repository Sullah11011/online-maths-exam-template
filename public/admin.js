// Teacher dashboard. Every request is checked on the server; hiding a button here is only for tidiness.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  let token = ""; try { token = sessionStorage.getItem("maths-admin") || ""; } catch { /* sign in each time */ }
  let data = null, timer = 0;

  async function api(path, body = {}) {
    try {
      const r = await fetch("/api/admin/" + path, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Exam-Token": token }, body: JSON.stringify(body) });
      return await r.json();
    } catch { return { error: "offline", message: "No internet, or the server did not answer. Please try again." }; }
  }
  function h(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const k in props || {}) { if (k === "class") n.className = props[k]; else if (k in n) n[k] = props[k]; else n.setAttribute(k, props[k]); }
    n.append(...kids.flat().filter((k) => k !== null && k !== undefined)); return n;
  }
  const flash = (m, bad) => { $("flash").textContent = m; $("flash").className = bad ? "bad" : ""; if (!bad) setTimeout(() => { if ($("flash").textContent === m) $("flash").textContent = ""; }, 5000); };
  const when = (t) => t ? new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
  const took = (s) => { if (!s.submitted) return ""; const t = Math.round((new Date(s.submitted) - new Date(s.started)) / 1000), hr = Math.floor(t / 3600); return (hr ? hr + " h " : "") + Math.floor(t % 3600 / 60) + " min " + t % 60 + " s"; };
  const STATUS = { registered: "Not started", in_progress: "In progress", submitted: "Completed" };
  const REASON = { student: "Submitted by student", time_up: "Submitted when time ended", teacher: "Submitted by teacher" };
  const EVENT = { duplicate_registration: "Tried to register again", duplicate_submission: "Tried to submit again", not_on_list: "Roll number not on the class list", resume_failed: "Wrong exam code", resumed: "Continued the exam", left_page: "Left the exam page", attempt_reset: "New attempt allowed", force_submitted: "Submitted by teacher", new_code: "New exam code made", registered: "Registered", started: "Started", submitted: "Submitted" };

  // ---------- signing in ----------
  async function gate(msg) {
    clearInterval(timer); token = ""; try { sessionStorage.removeItem("maths-admin"); } catch { /* fine */ }
    $("app").hidden = true; $("gate").hidden = false;
    const r = await api("needs-setup"); const first = r.needsSetup === true;
    $("setup").hidden = !first; $("login").hidden = first;
    if (msg || r.error) $(first ? "setup" : "login").querySelector(".form-error").textContent = msg || r.message;
  }
  function signIn(form, path, body) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); const err = form.querySelector(".form-error"), b = form.querySelector("[type=submit]"); err.textContent = ""; b.disabled = true;
      const r = await api(path, body()); b.disabled = false;
      if (r.error) { err.textContent = r.message; if (r.error === "done") gate(r.message); return; }
      token = r.token; try { sessionStorage.setItem("maths-admin", token); } catch { /* fine */ } form.reset(); open();
    });
  }
  signIn($("login"), "login", () => ({ username: $("l-user").value, password: $("l-pass").value }));
  signIn($("setup"), "setup", () => ({ code: $("u-code").value, username: $("u-user").value, password: $("u-pass").value }));
  $("logout").addEventListener("click", async () => { await api("logout"); gate(); });

  async function open() {
    if (!await load(true)) return;
    $("gate").hidden = true; $("app").hidden = false; clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(false); }, 15000);
  }
  async function load(settingsToo) {
    const r = await api("overview");
    if (r.error) { if (r.error === "signed_out") gate(token ? "Please sign in again." : ""); else flash(r.message, true); return false; }
    data = r; draw(); if (settingsToo) drawSettings(); return true;
  }

  // ---------- tabs ----------
  for (const b of document.querySelectorAll("[data-tab]")) b.addEventListener("click", () => {
    for (const o of document.querySelectorAll("[data-tab]")) { o.toggleAttribute("aria-current", o === b); if (o === b) o.setAttribute("aria-current", "page"); $("p-" + o.dataset.tab).hidden = o !== b; }
  });

  // ---------- students ----------
  const list = () => {
    const t = $("search").value.trim().toLowerCase(), f = $("filter").value;
    return data.students.filter((s) => (!t || s.roll.toLowerCase().includes(t) || s.name.toLowerCase().includes(t)) &&
      (f === "all" || s.status === f || (f === "pending" && s.status !== "submitted") || (f === "duplicates" && s.duplicates > 0)))
      .sort((a, b) => a.roll.localeCompare(b.roll, undefined, { numeric: true }));
  };
  function draw() {
    const S = data.students, n = (s) => S.filter((x) => x.status === s).length, st = data.settings, admin = data.me.role === "admin";
    $("title").textContent = st.title; $("school").textContent = st.school; $("who").textContent = data.me.username + (admin ? " (administrator)" : " (view only)"); $("tab-settings").hidden = !admin;
    const c = (v, t) => [h("b", {}, String(v)), " " + t];
    $("counts").replaceChildren(...[...c(S.length, "registered, "), ...c(n("submitted"), "completed, "), ...c(n("in_progress"), "in progress, "), ...c(n("registered"), "not started.")], st.open ? "" : " The exam is closed.");
    const rows = list();
    $("rows").replaceChildren(...(rows.length ? rows.map((s) => h("tr", {}, h("td", {}, s.roll), h("td", {}, s.name), h("td", { class: "nw" }, `${s.class}, ${s.section}`),
      h("td", { class: "nw" }, STATUS[s.status] + (s.status === "in_progress" ? `, question ${s.current}` : "")), h("td", { class: "n" }, String(s.answered)),
      h("td", { class: "n nw" }, s.marks === null ? "" : `${s.marks} / ${s.total}`), h("td", { class: "n" }, s.percentage === null ? "" : Number(s.percentage) + "%"), h("td", { class: "nw" }, took(s)), h("td", { class: "nw" }, when(s.submitted)),
      h("td", { class: "n" + (s.duplicates ? " flag" : "") }, String(s.duplicates)), h("td", { class: "n" }, String(s.left)),
      h("td", { class: s.sheet === "error" ? "flag" : s.sheet === "sent" ? "ok" : "" }, s.status !== "submitted" ? "" : { sent: "Saved", pending: "Waiting", error: "Problem" }[s.sheet]),
      h("td", {}, h("button", { class: "btn plain", onclick: () => detail(s.id), ariaLabel: "Open " + s.name }, "Open")))) : [h("tr", {}, h("td", { colSpan: 13, class: "empty" }, S.length ? "No student matches this search." : "No student has registered yet. Share the exam link to begin."))]));
    $("missing").replaceChildren(...(data.missing.length ? [h("h2", {}, `On the class list but not registered (${data.missing.length})`), h("p", {}, data.missing.map((m) => m.roll + (m.name ? " " + m.name : "")).join("; "))] : []));
    drawStats(); drawEvents();
  }
  $("search").addEventListener("input", draw); $("filter").addEventListener("change", draw);

  async function detail(id) {
    const s = data.students.find((x) => x.id === id), r = await api("student", { id });
    if (r.error) return flash(r.message, true);
    const admin = data.me.role === "admin", act = (t, fn) => h("button", { class: "btn plain", onclick: fn }, t);
    const facts = [["Roll number", s.roll], ["Class", `${s.class}, ${s.section}`], ["School", s.school], ["Registered", when(s.created)], ["Started", when(s.started) || "Not yet"], ["Submitted", when(s.submitted) || "Not yet"]];
    if (s.status === "submitted") facts.push(["Marks", `${s.marks} / ${s.total} (${Number(s.percentage)}%)`], ["How it ended", REASON[s.reason]], ["Time taken", took(s)], ["Receipt", s.receipt], ["Google Sheet", s.sheetError || (s.sheet === "sent" ? "Saved" : "Waiting")]);
    box(s.name, h("dl", { class: "facts" }, facts.flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, b)])),
      admin ? h("div", { class: "acts" }, act("Make a new exam code", () => newCode(s)), s.status === "in_progress" ? act("Submit this exam now", () => ask(s, "force_submit")) : null, act("Allow a new attempt", () => ask(s, "reset"))) : null,
      r.review ? [h("h3", {}, "Answers"), h("ol", { class: "review" }, r.review.map((q) => h("li", { class: q.correct ? "right" : "wrong" }, h("p", {}, q.prompt), h("p", {}, q.yours ? "Answer: " + q.yours : "No answer", h("b", {}, q.correct ? " Correct" : " Not correct. Right answer: " + q.answer), ` (${q.got} of ${q.marks})`))))] : null,
      h("h3", {}, "History"), h("ul", { class: "log" }, r.events.map((e) => h("li", {}, `${when(e.at)}: ${EVENT[e.kind] || e.kind}${e.detail && !["registered"].includes(e.kind) ? ". " + e.detail : ""}`))));
  }
  function box(title, ...kids) { $("dlg-h").textContent = title; $("dlg-body").replaceChildren(...kids.flat().filter(Boolean)); if (!$("dlg").open) $("dlg").showModal(); $("dlg").scrollTop = 0; }
  $("dlg-close").addEventListener("click", () => $("dlg").close());
  async function newCode(s) {
    const r = await api("attempt", { do: "new_code", id: s.id });
    if (r.error) return flash(r.message, true);
    box("New exam code for " + s.name, h("p", { class: "big-code" }, r.code.slice(0, 3) + " " + r.code.slice(3)), h("p", {}, `Give this to the student with roll number ${s.roll}. The old code no longer works. This is shown one time.`));
  }
  function ask(s, what) {
    const reset = what === "reset", err = h("p", { class: "form-error", role: "alert" }), why = h("input", { id: "why", maxLength: 200 });
    box(reset ? "Allow a new attempt?" : "Submit this exam now?", h("p", {}, reset ? `This deletes the present attempt of ${s.name} (roll number ${s.roll}), with its answers and marks. It cannot be undone. The reason and the old marks stay in the activity list.` : `${s.name} will not be able to answer any more questions.`),
      reset ? h("div", { class: "card" }, h("label", { htmlFor: "why" }, "Reason"), why) : null, err,
      h("div", { class: "acts" }, h("button", { class: "btn", onclick: async () => {
        const r = await api("attempt", { do: what, id: s.id, reason: why.value });
        if (r.error) { err.textContent = r.message; return; }
        $("dlg").close(); flash(reset ? `Roll number ${s.roll} can register again.` : "The exam is submitted."); load(false);
      } }, reset ? "Delete and allow a new attempt" : "Submit exam")));
  }

  $("csv").addEventListener("click", () => {
    const head = ["Student Name", "Roll Number", "Class", "Section", "School", "Start Time", "Submission Time", "Time Taken", "Total Marks", "Obtained Marks", "Percentage", "Examination Status", "Attempt Status", "Duplicate Requests", "Left Page", "Receipt"];
    const two = (n) => String(n).padStart(2, "0"), iso = (t) => { if (!t) return ""; const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
    const cell = (v) => { v = String(v ?? ""); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; };
    const rows = list().map((s) => [s.name, s.roll, s.class, s.section, s.school, iso(s.started), iso(s.submitted), took(s), s.total, s.marks, s.percentage, s.status === "submitted" ? REASON[s.reason] : STATUS[s.status], s.status === "submitted" ? "Locked" : "Open", s.duplicates, s.left, s.receipt]);
    const a = h("a", { href: URL.createObjectURL(new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" })), download: "maths-exam-results.csv" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  // ---------- statistics and activity ----------
  function drawStats() {
    const done = data.students.filter((s) => s.status === "submitted"), m = done.map((s) => s.marks);
    if (!done.length) { $("stats").replaceChildren(h("p", {}, "Statistics appear here after the first paper is submitted.")); return; }
    const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10, sorted = [...m].sort((a, b) => a - b), mid = sorted.length >> 1, med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const meter = (t, v, max, out) => [h("span", {}, t), h("progress", { value: v, max, ariaLabel: t }), h("span", {}, out)];
    const bands = [[90, 101, "90 to 100%"], [80, 90, "80 to 89%"], [70, 80, "70 to 79%"], [60, 70, "60 to 69%"], [50, 60, "50 to 59%"], [33, 50, "33 to 49%"], [0, 33, "Below 33%"]];
    $("stats").replaceChildren(
      h("div", { class: "card" }, h("h2", {}, "Marks"), h("dl", { class: "facts" }, [["Papers marked", done.length], ["Average", avg(m)], ["Middle mark", med], ["Highest", Math.max(...m)], ["Lowest", Math.min(...m)], ["Average time taken", Math.round(avg(done.map((s) => (new Date(s.submitted) - new Date(s.started)) / 60000))) + " min"], ["Submitted when time ended", done.filter((s) => s.reason === "time_up").length]].flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, String(b))]))),
      h("div", { class: "card" }, h("h2", {}, "Students in each range"), h("div", { class: "meter" }, bands.flatMap(([lo, hi, t]) => { const n = done.filter((s) => s.percentage >= lo && s.percentage < hi).length; return meter(t, n, done.length, String(n)); }))),
      h("div", { class: "card" }, h("h2", {}, "Marks earned in each topic"), h("div", { class: "meter" }, data.topics.flatMap((t) => meter(t.topic, Number(t.pct), 100, Math.round(t.pct) + "%")))),
      h("div", { class: "card" }, h("h2", {}, "Hardest questions"), h("div", { class: "meter" }, data.hardest.flatMap((q) => meter(`${q.q}. ${q.prompt}`, Number(q.pct), 100, Math.round(q.pct) + "%"))), h("p", { class: "small" }, "The percentage is how many students got it right.")));
  }
  function drawEvents() {
    const f = $("ev-filter").value, e = data.events.filter((x) => x.kind.startsWith(f) || (f === "resum" && x.kind.startsWith("resum")));
    $("events").replaceChildren(...(e.length ? e.map((x) => h("tr", {}, h("td", { class: "nw" }, when(x.at)), h("td", {}, x.roll || ""), h("td", { class: x.kind.startsWith("duplicate") ? "flag" : "" }, EVENT[x.kind] || x.kind), h("td", {}, x.detail || ""))) : [h("tr", {}, h("td", { colSpan: 4, class: "empty" }, "Nothing to show."))]));
  }
  $("ev-filter").addEventListener("change", drawEvents);

  // ---------- settings ----------
  function drawSettings() {
    const s = data.settings; if (data.me.role !== "admin") return;
    $("x-school").value = s.school; $("x-title").value = s.title; $("x-open").checked = s.open; $("x-roster-only").checked = s.rosterOnly; $("x-roster").value = s.roster;
    $("x-mode").value = s.resultsMode; $("x-answers").checked = s.showAnswers; $("x-url").value = s.sheetUrl || ""; $("x-key").value = s.sheetKey; $("c-user").value = data.me.username;
    const done = data.students.filter((x) => x.status === "submitted"), sent = done.filter((x) => x.sheet === "sent").length, bad = done.find((x) => x.sheet === "error");
    $("sheet-state").textContent = !s.sheetUrl ? "Not connected yet. Results are safe in the database and will be sent when you connect." : `Connected. ${sent} of ${done.length} results are in the sheet.` + (bad ? " Problem: " + bad.sheetError : "");
    $("staff").replaceChildren(...s.staff.map((p) => h("li", {}, `${p.username}, ${p.role === "admin" ? "can change everything" : "can only look"}`, p.username === data.me.username ? null : h("button", { class: "btn plain", type: "button", onclick: async () => done_(await api("staff", { do: "remove", username: p.username }), p.username + " can no longer sign in.") }, "Remove"))));
  }
  async function done_(r, ok, form) {
    if (r.error) { if (r.error === "signed_out") return gate("Please sign in again."); if (form) form.querySelector(".form-error").textContent = r.message; else flash(r.message, true); return false; }
    if (form) form.querySelector(".form-error").textContent = ""; flash(ok); await load(true); window.scrollTo(0, 0); return true;
  }
  const on = (id, fn) => $(id).addEventListener("submit", (e) => { e.preventDefault(); fn(e.target); });
  on("set", async (f) => done_(await api("settings", { school: $("x-school").value, title: $("x-title").value, open: $("x-open").checked, rosterOnly: $("x-roster-only").checked, roster: $("x-roster").value, resultsMode: $("x-mode").value, showAnswers: $("x-answers").checked }), "Settings saved.", f));
  on("sheet", async (f) => done_(await api("settings", { sheetUrl: $("x-url").value }), "Sheet link saved.", f));
  on("add-staff", async (f) => { if (await done_(await api("staff", { do: "add", username: $("a-user").value, password: $("a-pass").value, role: $("a-role").value }), "Person added.", f)) f.reset(); });
  on("change-pass", async (f) => { if (await done_(await api("staff", { do: "password", old: $("c-old").value, password: $("c-new").value }), "Password changed.", f)) { $("c-old").value = $("c-new").value = ""; } });
  $("copy-key").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("x-key").value); flash("Key copied."); } catch { $("x-key").type = "text"; $("x-key").select(); flash("Select the key and copy it."); } });
  $("sync").addEventListener("click", async (e) => {
    e.target.disabled = true; const r = await api("sync"); e.target.disabled = false;
    if (r.error) return flash(r.message, true);
    await load(true); flash(r.failed ? `${r.failed} could not be sent. ${r.lastError}` : r.sent ? `${r.sent} results sent to the sheet.` : "Nothing is waiting right now.", !!r.failed);
  });

  token ? open() : gate();
})();
