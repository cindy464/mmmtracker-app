// monday-brief: each person's own Monday to-do (the same list as "My to-do" on Home).
// It READS the workspace (app_state) and never changes it. For each person it
// adds one alert to their bell, sends a phone push, and emails them if the
// alerts Gmail is set up (GMAIL_USER / GMAIL_APP_PASSWORD secrets).
//
// Two ways in:
//   { action: "me" }     a signed-in staff member asks for their own summary now
//   { action: "weekly" } the Monday timer (pg_cron). It must send the header
//                        x-brief-key matching app_secrets.BRIEF_CRON_KEY. It goes
//                        to every staff email that owns an open action item,
//                        each with their own list. People with nothing open get nothing.
import { createClient } from "npm:@supabase/supabase-js@2"
import webpush from "npm:web-push@3.6.7"
import nodemailer from "npm:nodemailer@6.9.16"
import { computeMyTodo, myTodoSummary, todoOwners, type NMeeting } from "../_shared/needsYou.ts"

const APP_URL = "https://mmmtracker-app.vercel.app"
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-brief-key",
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } })
const esc = (s: string) => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string))
const STAFF = /^[^\s@]+@chezachezadance\.org$/i

function emailHtml(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#F7F1EE;font-family:'Segoe UI',Arial,sans-serif;">
  <table role="presentation" width="100%" style="max-width:460px;margin:0 auto;"><tr><td>
    <div style="background:#C31C6C;border-radius:24px;padding:28px;border:3px solid #433D7B;box-shadow:6px 6px 0 #433D7B;">
      <div style="color:#fff;font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;opacity:.85;margin-bottom:10px;">ChezaCheza MMM · Monday to-do</div>
      <div style="color:#fff;font-size:26px;font-weight:800;line-height:1.15;margin-bottom:16px;">${esc(title)}</div>
      <div style="background:#fff;border-radius:14px;padding:18px;color:#433D7B;font-size:14px;line-height:1.6;white-space:pre-wrap;border:2px solid #433D7B;">${esc(body)}</div>
      <div style="margin-top:20px;"><a href="${APP_URL}" style="display:inline-block;background:#FDBF21;color:#433D7B;text-decoration:none;font-weight:800;font-size:14px;padding:12px 22px;border-radius:999px;border:2px solid #433D7B;">Open MMM</a></div>
    </div>
  </td></tr></table></body></html>`
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const input = await req.json().catch(() => ({}))
    const { data: secretRows } = await admin.from("app_secrets").select("name, value")
      .in("name", ["BRIEF_CRON_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"])
    const secret = (n: string) => Deno.env.get(n) || secretRows?.find((r: { name: string }) => r.name === n)?.value || ""

    // Who gets it?
    let recipients: string[] = []
    if (input?.action === "weekly") {
      const key = secret("BRIEF_CRON_KEY")
      if (!key || req.headers.get("x-brief-key") !== key) return json({ error: "not allowed" }, 401)
    } else if (input?.action === "me") {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "")
      const { data: u } = await admin.auth.getUser(jwt)
      const me = u?.user?.email?.toLowerCase() || ""
      if (!STAFF.test(me)) return json({ error: "not allowed" }, 401)
      recipients = [me]
    } else return json({ error: "unknown action" }, 400)
    // Read the workspace (read only).
    const { data: row, error } = await admin.from("app_state").select("state").eq("id", 1).maybeSingle()
    if (error || !row?.state?.meetings) return json({ error: "workspace not readable" }, 500)
    const meetings = (row.state.meetings as NMeeting[]).filter(m => !m.deleted)
    const active = meetings.find(m => m.id === row.state.activeMeetingId) || meetings[0]
    if (!active) return json({ ok: true, sent: 0, note: "no weeks" })
    const today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10) // Nairobi date
    if (input?.action === "weekly") recipients = todoOwners(meetings, active).filter(e => STAFF.test(e))
    if (!recipients.length) return json({ ok: true, sent: 0, note: "no recipients" })

    const canPush = !!(secret("VAPID_PUBLIC_KEY") && secret("VAPID_PRIVATE_KEY"))
    if (canPush) webpush.setVapidDetails(secret("VAPID_SUBJECT") || APP_URL, secret("VAPID_PUBLIC_KEY"), secret("VAPID_PRIVATE_KEY"))
    const gUser = Deno.env.get("GMAIL_USER"), gPass = Deno.env.get("GMAIL_APP_PASSWORD")
    const mail = gUser && gPass ? nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: gUser, pass: gPass.replace(/\s+/g, "") } }) : null

    let pushed = 0, emailed = 0
    const gone: string[] = []
    for (const to of recipients) {
      const items = computeMyTodo(meetings, active, to, today)
      if (input?.action === "weekly" && items.length === 0) continue
      const { title, body } = items.length ? myTodoSummary(items, active.weekNumber) : { title: `Your Week ${active.weekNumber} to-do: all done`, body: "Nothing open on your list. Nice work!" }
      const { data: note } = await admin.from("notifications").insert({
        recipient_email: to, sender_email: "mmm-summary", kind: "brief", title, body, world: "hub",
      }).select("id").single()
      if (canPush) {
        const { data: subs } = await admin.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_email", to)
        for (const s of subs || []) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
              JSON.stringify({ id: note?.id || "", title, body: body.split("\n").slice(0, 2).join(" "), world: "hub" }), { TTL: 60 * 60 * 24 })
            pushed++
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode
            if (code === 404 || code === 410) gone.push(s.endpoint)
          }
        }
      }
      if (mail) {
        try {
          await mail.sendMail({ from: `"ChezaCheza MMM" <${gUser}>`, to, subject: `MMM Monday to-do: ${title}`, html: emailHtml(title, body), text: `${title}\n\n${body}\n\nOpen MMM: ${APP_URL}` })
          emailed++
        } catch { /* email is a bonus; the bell alert is already in */ }
      }
    }
    if (gone.length) await admin.from("push_subscriptions").delete().in("endpoint", gone)
    return json({ ok: true, sent: recipients.length, pushed, emailed: emailed > 0 })
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
