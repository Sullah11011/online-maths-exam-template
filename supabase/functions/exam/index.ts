// Examination API (Supabase Edge Function).
// The browser calls /api/... on Vercel, which forwards here. This file checks the
// request and passes it to one database function; the exam rules are in
// supabase/migrations/003_functions.sql.
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase itself, so
// there is no secret to copy into Vercel, GitHub or the browser.

const ROUTES: Record<string, string> = {
  "info": "exam_info",
  "register": "exam_register",
  "resume": "exam_resume",
  "state": "exam_state",
  "start": "exam_start",
  "paper": "exam_paper",
  "act": "exam_act",
  "submit": "exam_submit",
  "left": "exam_left",
  "admin/needs-setup": "admin_needs_setup",
  "admin/setup": "admin_setup",
  "admin/login": "admin_login",
  "admin/logout": "admin_logout",
  "admin/overview": "admin_overview",
  "admin/student": "admin_student",
  "admin/settings": "admin_settings",
  "admin/attempt": "admin_attempt",
  "admin/staff": "admin_staff",
};

const STATUS: Record<string, number> = {
  signed_out: 401, bad_login: 401, forbidden: 403, duplicate: 409, exists: 409, done: 409, wait: 429,
};

type Json = Record<string, unknown>;
type Rpc = (fn: string, args: Json) => Promise<Json>;

const restRpc: Rpc = async (fn, args) => {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p: args }),
  });
  if (!res.ok) throw new Error(`${fn} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return await res.json();
};

function reply(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

// Sends finished results to the Apps Script web app. Safe to call at any time:
// the database gives each unsent row to only one caller, and the script ignores repeats.
export async function syncSheet(rpc: Rpc, args: Json = {}): Promise<Json> {
  const batch = await rpc("sheet_claim", args);
  if (batch.error) return batch;
  const rows = (batch.rows ?? []) as Json[];
  let sent = 0, failed = 0, lastError = "";
  for (const row of rows) {
    let ok = false, error = "";
    try {
      const res = await fetch(String(batch.url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: batch.key, record: row }),
        signal: AbortSignal.timeout(25000),
      });
      const text = await res.text();
      let out: Json = {};
      try { out = JSON.parse(text); } catch { error = "Google did not reply as expected. Check that the web app is deployed for Anyone."; }
      if (out.ok === true) ok = true;
      else if (!error) error = String(out.error ?? "The sheet refused the record.");
    } catch (e) {
      error = e instanceof Error && e.name === "TimeoutError" ? "Google took too long to reply." : "Could not reach Google.";
    }
    await rpc("sheet_done", { id: row.attemptId as string, ok, error: ok ? null : error });
    if (ok) sent++; else { failed++; lastError = error; }
  }
  return { sent, failed, lastError };
}

function inBackground(job: Promise<unknown>) {
  const safe = job.catch((e) => console.error("background:", e instanceof Error ? e.message : e));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(safe);
}

export async function handle(req: Request, rpc: Rpc): Promise<Response> {
  const route = new URL(req.url).pathname.replace(/^.*?\/exam\/?/, "").replace(/\/+$/, "");
  if (req.method !== "POST") return reply({ error: "method", message: "Use POST." }, 405);
  try {
    // Called every minute by the database so results reach Google Sheets on their own.
    if (route === "sync") { inBackground(syncSheet(rpc)); return reply({ ok: true }); }

    const fn = ROUTES[route];
    if (!fn && route !== "admin/sync") return reply({ error: "not_found", message: "Not found." }, 404);

    const raw = await req.text();
    if (raw.length > 250_000) return reply({ error: "too_big", message: "That is too much text." }, 413);
    let body: Json = {};
    if (raw) {
      try { body = JSON.parse(raw); } catch { return reply({ error: "bad_request", message: "Bad request." }, 400); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "bad_request", message: "Bad request." }, 400);
    }
    body.token = (req.headers.get("x-exam-token") ?? "").slice(0, 100);

    if (route === "admin/sync") {
      const out = await syncSheet(rpc, { token: body.token });
      return reply(out, out.error ? STATUS[String(out.error)] ?? 400 : 200);
    }
    const out = await rpc(fn, body);
    if (route === "submit" && out.status === "submitted" && !out.already) inBackground(syncSheet(rpc));
    return reply(out, out.error ? STATUS[String(out.error)] ?? 400 : 200);
  } catch (e) {
    console.error(route, e instanceof Error ? e.message : e);
    return reply({ error: "server", message: "Something went wrong. Please try again." }, 500);
  }
}

if (import.meta.main || !Deno.env.get("EXAM_LOCAL")) Deno.serve((req) => handle(req, restRpc));
