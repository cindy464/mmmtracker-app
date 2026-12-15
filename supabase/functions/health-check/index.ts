// health-check: MMM's bug catcher on the server. Runs every 15 minutes (pg_cron,
// header x-health-key = app_secrets.HEALTH_CRON_KEY), or when an admin taps
// "Check now" in Admin (their sign-in is checked: profiles.role = admin).
//
// It looks at: the website, sign-in, the shared workspace (saving), alerts and
// email helpers, space left on the free plan, the Monday summary timer, and new
// problems people's phones reported (app_errors). Admins get a bell alert and a
// phone alert when something breaks (after 2 failed checks in a row, so a
// one-second blip doesn't wake anyone), and again when it is fine.
// It never reads or changes app_state data beyond one small read.
import { createClient } from "npm:@supabase/supabase-js@2"
import webpush from "npm:web-push@3.6.7"

const APP_URL = "https://mmmtracker-app.vercel.app"
const FREE_DB_MB = 500
const FREE_FILES_MB = 1024
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-health-key",
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } })

type Status = "ok" | "warn" | "down"
interface Result { check_name: string; label: string; status: Status; detail: string }

async function timed(url: string, init: RequestInit = {}, ms = 10000): Promise<Response> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try { return await fetch(url, { ...init, signal: ctl.signal }) } finally { clearTimeout(t) }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  try {
    const SUPA = Deno.env.get("SUPABASE_URL")!
    const ANON = Deno.env.get("SUPABASE_ANON_KEY") || ""
    const admin = createClient(SUPA, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const { data: secretRows } = await admin.from("app_secrets").select("name, value")
      .in("name", ["HEALTH_CRON_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"])
    const secret = (n: string) => Deno.env.get(n) || secretRows?.find((r: { name: string }) => r.name === n)?.value || ""

    // Who may run it: the timer, or a named admin.
    const cronKey = secret("HEALTH_CRON_KEY")
    let byAdmin = false
    if (!(cronKey && req.headers.get("x-health-key") === cronKey)) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "")
      const { data: u } = await admin.auth.getUser(jwt)
      const uid = u?.user?.id
      if (!uid) return json({ error: "not allowed" }, 401)
      const { data: p } = await admin.from("profiles").select("role").eq("id", uid).maybeSingle()
      if (p?.role !== "admin") return json({ error: "not allowed" }, 401)
      byAdmin = true
    }

    const results: Result[] = []
    const add = (check_name: string, label: string, status: Status, detail: string) => results.push({ check_name, label, status, detail })

    // 1. The website opens.
    try {
      const r = await timed(APP_URL, { headers: { "cache-control": "no-cache" } })
      const html = await r.text()
      if (r.ok && html.includes('id="root"')) add("website", "Website opens", "ok", "MMM's page loads.")
      else add("website", "Website opens", "down", `The website answered with code ${r.status}.`)
    } catch (e) { add("website", "Website opens", "down", `The website did not answer (${String(e).slice(0, 80)}).`) }

    // 2. Sign-in codes can be sent.
    try {
      const r = await timed(`${SUPA}/auth/v1/health`, { headers: { apikey: ANON } })
      add("signin", "Sign-in", r.ok ? "ok" : "down", r.ok ? "The sign-in service answers." : `The sign-in service answered with code ${r.status}.`)
    } catch { add("signin", "Sign-in", "down", "The sign-in service did not answer.") }

    // 3. The shared workspace can be read (if this fails, nobody's work saves).
    try {
      const t0 = Date.now()
      const { data, error } = await admin.from("app_state").select("version, updated_at").eq("id", 1).maybeSingle()
      const ms = Date.now() - t0
      if (error || !data) add("workspace", "Saving work", "down", "The shared workspace could not be read.")
      else if (ms > 5000) add("workspace", "Saving work", "warn", `The workspace is slow (${(ms / 1000).toFixed(1)} s to answer).`)
      else add("workspace", "Saving work", "ok", `Last saved ${new Date(data.updated_at).toISOString().slice(0, 16).replace("T", " ")} UTC.`)
    } catch { add("workspace", "Saving work", "down", "The shared workspace did not answer.") }

    // 4. The helpers for alerts, email, Monday summary and AI start up.
    const helpers = ["send-push", "send-flash-card-email", "monday-brief", "ai-assistant"]
    const broken: string[] = []
    await Promise.all(helpers.map(async f => {
      try {
        const r = await timed(`${SUPA}/functions/v1/${f}`, { method: "OPTIONS", headers: { origin: APP_URL, "access-control-request-method": "POST" } })
        await r.body?.cancel()
        if (r.status >= 500) broken.push(f)
      } catch { broken.push(f) }
    }))
    const names: Record<string, string> = { "send-push": "phone alerts", "send-flash-card-email": "email", "monday-brief": "Monday summary", "ai-assistant": "AI helper" }
    add("helpers", "Alerts, email and AI", broken.length ? "down" : "ok",
      broken.length ? `Not starting: ${broken.map(b => names[b]).join(", ")}.` : "Phone alerts, email, Monday summary and AI helper all start.")

    // 5. Space left on the free plan, and the Monday timer.
    try {
      const { data: n } = await admin.rpc("mmm_health_numbers")
      const db = Number(n?.db_mb || 0), files = Number(n?.files_mb || 0)
      const dbPct = Math.round(db / FREE_DB_MB * 100), filePct = Math.round(files / FREE_FILES_MB * 100)
      const worst = Math.max(dbPct, filePct)
      add("space", "Space left", worst >= 90 ? "down" : worst >= 75 ? "warn" : "ok",
        `Data ${db} MB of ${FREE_DB_MB} MB (${dbPct}%). Photos/videos ${files} MB of ${FREE_FILES_MB} MB (${filePct}%).`)
      const c = n?.cron_last
      if (!c) add("monday", "Monday summary timer", "ok", "Has not run yet. First run Monday 07:00 Nairobi.")
      else if (c.status === "failed") add("monday", "Monday summary timer", "down", `Last run failed: ${String(c.msg || "").slice(0, 120)}`)
      else add("monday", "Monday summary timer", "ok", `Last ran ${String(c.at).slice(0, 16)} UTC.`)
    } catch { add("space", "Space left", "warn", "Could not read the size numbers.") }

    // 6. Problems people's phones and computers reported.
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { data: recent } = await admin.from("app_errors")
      .select("fingerprint, kind, message, user_email, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(1000)
    const groups = new Map<string, { kind: string; message: string; people: Set<string>; n: number; last: string }>()
    for (const e of recent || []) {
      const g = groups.get(e.fingerprint) || { kind: e.kind, message: e.message, people: new Set<string>(), n: 0, last: e.created_at }
      g.people.add(e.user_email); g.n++
      groups.set(e.fingerprint, g)
    }
    const people = new Set((recent || []).map(e => e.user_email))
    add("problems", "Problems people hit", groups.size === 0 ? "ok" : (people.size >= 3 || (recent || []).length >= 20) ? "down" : "warn",
      groups.size === 0 ? "No problems in the last hour." : `${(recent || []).length} in the last hour, ${people.size} ${people.size === 1 ? "person" : "people"}, ${groups.size} kind${groups.size === 1 ? "" : "s"}.`)

    // New kinds of problem (never seen, or back after being marked fixed).
    const fresh: { fp: string; kind: string; message: string; people: number; n: number }[] = []
    if (groups.size) {
      const fps = [...groups.keys()]
      const { data: known } = await admin.from("app_error_kinds").select("fingerprint, fixed_at, alerted_at").in("fingerprint", fps)
      for (const [fp, g] of groups) {
        const k = known?.find(x => x.fingerprint === fp)
        const isNew = !k || (k.fixed_at && new Date(k.fixed_at) < new Date(g.last))
        await admin.from("app_error_kinds").upsert({
          fingerprint: fp, kind: g.kind, message: g.message.slice(0, 500), last_seen: g.last,
          ...(k ? {} : { first_seen: g.last }),
          ...(isNew ? { alerted_at: new Date().toISOString(), fixed_at: null } : {}),
        }, { onConflict: "fingerprint" })
        if (isNew) fresh.push({ fp, kind: g.kind, message: g.message, people: g.people.size, n: g.n })
      }
    }

    // Keep 30 days of problem reports.
    await admin.from("app_errors").delete().lt("created_at", new Date(Date.now() - 30 * 86400 * 1000).toISOString())

    // Save results; work out what changed since last time.
    const { data: before } = await admin.from("app_health").select("*")
    const now = new Date().toISOString()
    const toAlert: { title: string; body: string }[] = []
    for (const r of results) {
      const prev = before?.find(b => b.check_name === r.check_name)
      const failCount = r.status === "ok" ? 0 : (prev?.fail_count || 0) + 1
      const changed = !prev || prev.status !== r.status
      let alerted = prev?.alerted || false
      // Tell admins once a problem holds for 2 checks in a row (problems kinds are
      // handled below), and once when it is fine again.
      if (r.check_name !== "problems") {
        if (r.status !== "ok" && failCount >= 2 && !alerted) {
          toAlert.push({ title: r.status === "down" ? `MMM problem: ${r.label}` : `MMM heads-up: ${r.label}`, body: r.detail })
          alerted = true
        }
        if (r.status === "ok" && alerted) {
          toAlert.push({ title: `Fixed: ${r.label}`, body: "Working normally again." })
          alerted = false
        }
      }
      await admin.from("app_health").upsert({
        check_name: r.check_name, label: r.label, status: r.status, detail: r.detail,
        fail_count: failCount, checked_at: now, since: changed ? now : (prev?.since || now), alerted,
      }, { onConflict: "check_name" })
    }
    for (const f of fresh.slice(0, 3)) {
      const what = f.kind === "save" ? "Work did not save" : f.kind === "sync" ? "Workspace did not load" : f.kind === "crash" ? "A screen crashed" : f.kind === "test" ? "Test alarm" : "Something went wrong"
      toAlert.push({ title: `MMM problem spotted: ${what}`, body: `${f.message.slice(0, 160)} (${f.n}x, ${f.people} ${f.people === 1 ? "person" : "people"}). Open Admin > App health.` })
    }

    // Alert the named admins: bell + phone.
    let sent = 0
    if (toAlert.length) {
      const { data: admins } = await admin.from("profiles").select("email").eq("role", "admin")
      const emails = (admins || []).map(a => String(a.email || "").toLowerCase()).filter(e => e.endsWith("@chezachezadance.org"))
      if (emails.length) {
        const rows = toAlert.flatMap(a => emails.map(e => ({ recipient_email: e, sender_email: "mmm-health", kind: "health", title: a.title.slice(0, 140), body: a.body.slice(0, 500), world: "admin" })))
        const { data: ins } = await admin.from("notifications").insert(rows).select("id, recipient_email, title, body, world")
        if (ins?.length && secret("VAPID_PUBLIC_KEY") && secret("VAPID_PRIVATE_KEY")) {
          webpush.setVapidDetails(secret("VAPID_SUBJECT") || APP_URL, secret("VAPID_PUBLIC_KEY"), secret("VAPID_PRIVATE_KEY"))
          const { data: subs } = await admin.from("push_subscriptions").select("endpoint, user_email, p256dh, auth").in("user_email", emails)
          await Promise.all(ins.flatMap(n => (subs || []).filter(s => s.user_email.toLowerCase() === n.recipient_email).map(async s => {
            try {
              await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                JSON.stringify({ id: n.id, title: n.title, body: n.body || "", world: n.world || "" }), { TTL: 60 * 60 * 12 })
              sent++
            } catch { /* the bell still has it */ }
          })))
        }
      }
    }

    return json({ ok: true, byAdmin, results, newProblems: fresh.length, alerts: toAlert.length, pushed: sent })
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
