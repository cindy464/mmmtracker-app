import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Copies old save-history rows (app_state_history) into the private
// "history-archive" storage bucket as gzipped files, before they are trimmed.
// Only the health-check key may run it. It never deletes anything.
// Body: { before: ISO time, afterId?: number, maxRows?: number }
// Each file holds up to 20 rows as a JSON array, exactly as the database returns them, gzipped.

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

Deno.serve(async (req) => {
  const admin = createClient(URL_, SR);
  const key = req.headers.get("x-health-key") || "";
  const { data: row } = await admin.from("app_secrets").select("value").eq("name", "HEALTH_CRON_KEY").maybeSingle();
  if (!key || !row?.value || row.value !== key) return json({ error: "not allowed" }, 401);

  const body = await req.json().catch(() => ({}));
  // Check mode: open every file in one month folder and list the row ids it holds,
  // so they can be compared with the database before anything is trimmed.
  if (body.action === "verify") {
    const month = String(body.month || "");
    const { data: list, error } = await admin.storage.from("history-archive").list(`app_state_history/${month}`, { limit: 1000, search: String(body.search || "") });
    if (error) return json({ error: error.message }, 500);
    const ids: number[] = []; let bad = 0; let withState = 0;
    for (const f of list || []) {
      const { data: blob, error: e2 } = await admin.storage.from("history-archive").download(`app_state_history/${month}/${f.name}`);
      if (e2 || !blob) { bad++; continue; }
      const text = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
      for (const m of text.matchAll(/\{"id":(\d+),"created_at"/g)) ids.push(Number(m[1]));
      withState += (text.match(/"state":\{"/g) || []).length;
    }
    return json({ month, files: (list || []).length, bad, rows: ids.length, withState, minId: Math.min(...ids), maxId: Math.max(...ids), idSum: ids.reduce((a, b) => a + b, 0) });
  }
  const before = String(body.before || "");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(before)) return json({ error: "before missing" }, 400);
  let afterId = Number(body.afterId || 0);
  const maxRows = Math.min(Number(body.maxRows || 400), 1000);
  const started = Date.now();
  let rows = 0, files = 0, bytes = 0, done = false;
  const h = { apikey: SR, Authorization: `Bearer ${SR}` };

  while (rows < maxRows && Date.now() - started < 90_000) {
    const filter = `id=gt.${afterId}&created_at=lt.${encodeURIComponent(before)}&order=id.asc&limit=20`;
    const idsRes = await fetch(`${URL_}/rest/v1/app_state_history?select=id,created_at&${filter}`, { headers: h });
    const ids: { id: number; created_at: string }[] = await idsRes.json();
    if (!ids.length) { done = true; break; }
    const first = ids[0], last = ids[ids.length - 1];
    // Raw text straight from the database: no parsing, so it stays exact and cheap.
    const res = await fetch(`${URL_}/rest/v1/app_state_history?select=id,created_at,version,saved_by_email,updated_by_session,state&id=gte.${first.id}&id=lte.${last.id}&order=id.asc`, { headers: h });
    const text = await res.text();
    if (!res.ok) return json({ error: "read failed", status: res.status, afterId }, 500);
    const gz = await gzip(text);
    const day = first.created_at.slice(0, 10);
    const path = `app_state_history/${day.slice(0, 7)}/${day}_${String(first.id).padStart(7, "0")}-${String(last.id).padStart(7, "0")}.json.gz`;
    const up = await admin.storage.from("history-archive").upload(path, gz, { contentType: "application/gzip", upsert: true });
    if (up.error) return json({ error: "upload failed: " + up.error.message, afterId }, 500);
    rows += ids.length; files++; bytes += gz.length; afterId = last.id;
  }
  console.log("history-archive:", rows, "rows", files, "files", bytes, "bytes, up to id", afterId, done ? "(done)" : "");
  return json({ rows, files, bytes, lastId: afterId, done });
});
