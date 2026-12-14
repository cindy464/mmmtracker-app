// send-push: sends a phone/browser alert for MMM pings the caller just created.
// The app inserts rows in public.notifications, then calls this with their ids.
// Push keys: made on first use and kept in the server-only public.app_secrets table.
import { createClient } from "npm:@supabase/supabase-js@2"
import webpush from "npm:web-push@3.6.7"

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } })

// deno-lint-ignore no-explicit-any
async function getKeys(admin: any): Promise<{ publicKey: string; privateKey: string; subject: string }> {
  const read = async () => {
    const { data } = await admin.from("app_secrets").select("name, value").in("name", ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"])
    const v = (n: string) => Deno.env.get(n) || data?.find((r: { name: string }) => r.name === n)?.value || ""
    return { publicKey: v("VAPID_PUBLIC_KEY"), privateKey: v("VAPID_PRIVATE_KEY"), subject: v("VAPID_SUBJECT") || "https://mmmtracker-app.vercel.app" }
  }
  let k = await read()
  if (!k.publicKey || !k.privateKey) {
    const fresh = webpush.generateVAPIDKeys()
    // ignoreDuplicates: if two phones ask at once, the first keys win.
    await admin.from("app_secrets").upsert([
      { name: "VAPID_PUBLIC_KEY", value: fresh.publicKey },
      { name: "VAPID_PRIVATE_KEY", value: fresh.privateKey },
    ], { onConflict: "name", ignoreDuplicates: true })
    k = await read()
  }
  return k
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  try {
    const url = Deno.env.get("SUPABASE_URL")!
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)

    // Who is calling? Only signed-in staff, and only for pings they sent.
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "")
    const { data: userData } = await admin.auth.getUser(jwt)
    const caller = userData?.user?.email?.toLowerCase() || ""
    if (!caller.endsWith("@chezachezadance.org")) return json({ error: "not allowed" }, 401)

    // Push keys are made on the server the first time and kept in the
    // server-only app_secrets table, so the private key never leaves Supabase.
    const keys = await getKeys(admin)
    const input = await req.json().catch(() => ({}))
    if (input?.action === "publicKey") return json({ publicKey: keys.publicKey })

    const ids = input?.ids
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) return json({ sent: 0 })

    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const { data: notes } = await admin.from("notifications")
      .select("id, recipient_email, sender_email, title, body, world")
      .in("id", ids).eq("sender_email", caller).gte("created_at", since)
    if (!notes?.length) return json({ sent: 0 })

    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey)

    const recipients = [...new Set(notes.map(n => n.recipient_email.toLowerCase()))]
    const { data: subs } = await admin.from("push_subscriptions")
      .select("endpoint, user_email, p256dh, auth").in("user_email", recipients)

    let sent = 0
    const gone: string[] = []
    await Promise.all(notes.flatMap(n => (subs || [])
      .filter(s => s.user_email.toLowerCase() === n.recipient_email.toLowerCase())
      .map(async s => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ id: n.id, title: n.title, body: n.body || "", world: n.world || "" }),
            { TTL: 60 * 60 * 24 },
          )
          sent++
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode
          if (code === 404 || code === 410) gone.push(s.endpoint) // phone unsubscribed
        }
      })))
    if (gone.length) await admin.from("push_subscriptions").delete().in("endpoint", gone)
    return json({ sent })
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
