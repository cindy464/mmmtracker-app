// MMM bug catcher (in the app).
// 1. Quietly notes problems people hit (screen crashes, errors, failed saves)
//    in the app_errors table, so admins hear about them before staff do.
// 2. A friendly "MMM tripped" screen instead of a blank page if a screen crashes.
// 3. The "App health" card in Admin: lights for each check + problems list.
// If the tables are not there yet, all of this quietly does nothing.
import React, { useEffect, useState, useCallback } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"

const INDIGO = "#433D7B", CREAM = "#F7F1EE", GOLD = "#FDBF21", GREEN = "#A0BB42", RED = "#C53928", TEAL = "#21B8C9", MAGENTA = "#C31C6C"
const FH: React.CSSProperties = { fontFamily: "'Ranchers', cursive", fontWeight: 400, letterSpacing: "0.02em" }
const FB: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif" }
const CHUNK: React.CSSProperties = { border: `3px solid ${INDIGO}`, boxShadow: `5px 5px 0 ${INDIGO}` }
export const APP_VERSION = "2026-12-15"

let client: SupabaseClient | null = null
let currentArea = ""
const sentAt = new Map<string, number>()
let sentThisVisit = 0

// Things browsers say that are not MMM's fault: ignore them.
const NOISE = [/ResizeObserver loop/i, /chrome-extension:|moz-extension:|safari-extension:/i, /^Script error\.?$/i, /AbortError/i, /The operation was aborted/i]

function fingerprintOf(kind: string, message: string): string {
  // Same problem = same fingerprint: drop numbers, ids and long words that change each time.
  const core = message.toLowerCase().replace(/[0-9a-f]{8,}/g, "#").replace(/\d+/g, "#").replace(/\s+/g, " ").slice(0, 160)
  let h = 0
  for (let i = 0; i < core.length; i++) h = (h * 31 + core.charCodeAt(i)) | 0
  return `${kind}:${(h >>> 0).toString(36)}`
}

/** Note a problem. Safe to call anywhere: it never throws and never slows the app. */
export function reportProblem(kind: "crash" | "error" | "save" | "sync" | "test", message: string, detail?: string) {
  try {
    if (!client || !message) return
    if (typeof navigator !== "undefined" && navigator.onLine === false && kind !== "test") return // phone offline: not a bug
    if (NOISE.some(r => r.test(message) || (detail ? r.test(detail) : false))) return
    const fp = kind === "test" ? `test:${Date.now()}` : fingerprintOf(kind, message)
    const last = sentAt.get(fp) || 0
    if (Date.now() - last < 10 * 60 * 1000) return // same problem: once per 10 minutes
    if (sentThisVisit >= 15 && kind !== "test") return // never flood
    sentAt.set(fp, Date.now()); sentThisVisit++
    client.auth.getSession().then(({ data }) => {
      const email = data?.session?.user?.email?.toLowerCase()
      if (!email || !client) return // not signed in: nowhere allowed to write
      client.from("app_errors").insert({
        user_email: email, kind, fingerprint: fp,
        message: message.slice(0, 500), detail: (detail || "").slice(0, 4000) || null,
        area: (currentArea || (typeof location !== "undefined" ? location.pathname : "")).slice(0, 80),
        user_agent: (typeof navigator !== "undefined" ? navigator.userAgent : "").slice(0, 200), app_version: APP_VERSION,
      }).then(() => { }, () => { })
    }, () => { })
  } catch { /* the catcher must never cause a problem itself */ }
}

/** Which part of MMM is open, so a report says where it happened. */
export function setProblemArea(area: string) { currentArea = area }

/** Start listening for problems. Call once, with the app's Supabase client. */
export function installProblemCatcher(c: SupabaseClient) {
  if (client) return
  client = c
  try {
    window.addEventListener("error", (e) => {
      const msg = e?.message || String((e as any)?.error || "")
      reportProblem("error", msg, (e?.error as any)?.stack || `${e?.filename || ""}:${e?.lineno || ""}`)
    })
    window.addEventListener("unhandledrejection", (e) => {
      const r: any = (e as PromiseRejectionEvent).reason
      const msg = r?.message || (typeof r === "string" ? r : "")
      if (msg) reportProblem("error", msg, r?.stack)
    })
  } catch { }
}

// ─── A screen crashed: show a friendly page, not a blank one ────────────────
export class ProblemBoundary extends React.Component<{ children: React.ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportProblem("crash", error?.message || "Screen crashed", `${error?.stack || ""}\n${info?.componentStack || ""}`)
  }
  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div style={{ ...FB, minHeight: "100vh", background: CREAM, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div style={{ ...CHUNK, background: "#fff", borderRadius: 28, padding: 28, maxWidth: 420, textAlign: "center", color: INDIGO }}>
          <div style={{ width: 64, height: 64, borderRadius: 999, background: GOLD, border: `3px solid ${INDIGO}`, margin: "0 auto 14px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 30 }} aria-hidden>!</div>
          <h1 style={{ ...FH, fontSize: 30, textTransform: "uppercase", margin: 0 }}>MMM tripped</h1>
          <p style={{ fontSize: 16, lineHeight: 1.5, margin: "10px 0 18px" }}>Something on this screen broke. The team has been told. Tap below to open MMM again.</p>
          <button onClick={() => location.reload()} style={{ ...FB, fontWeight: 800, fontSize: 16, background: TEAL, color: INDIGO, border: `2.5px solid ${INDIGO}`, boxShadow: `3px 3px 0 ${INDIGO}`, borderRadius: 999, padding: "12px 24px", minHeight: 44, cursor: "pointer" }}>Open MMM again</button>
        </div>
      </div>
    )
  }
}

// ─── Admin: App health card ──────────────────────────────────────────────────
interface HealthRow { check_name: string; label: string; status: "ok" | "warn" | "down"; detail: string; checked_at: string; since: string }
interface ErrRow { fingerprint: string; kind: string; message: string; detail: string | null; user_email: string; area: string | null; created_at: string; user_agent: string | null }
interface KindRow { fingerprint: string; fixed_at: string | null }

const ORDER = ["website", "signin", "workspace", "helpers", "space", "monday", "problems"]
const LIGHT: Record<string, { bg: string; word: string }> = { ok: { bg: GREEN, word: "OK" }, warn: { bg: GOLD, word: "Watch" }, down: { bg: RED, word: "Problem" } }
const KIND_WORD: Record<string, string> = { crash: "Screen crashed", error: "Error", save: "Did not save", sync: "Did not load", test: "Test alarm" }

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 90) return "just now"
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
function device(ua: string | null): string {
  if (!ua) return ""
  if (/iphone|ipad/i.test(ua)) return "iPhone"
  if (/android/i.test(ua)) return "Android"
  if (/mac os/i.test(ua)) return "Mac"
  if (/windows/i.test(ua)) return "Windows"
  return "Computer"
}

export function AppHealthCard({ supabase, nameFor }: { supabase: SupabaseClient; nameFor?: (email: string) => string }) {
  const [rows, setRows] = useState<HealthRow[] | null>(null)
  const [errs, setErrs] = useState<ErrRow[]>([])
  const [kinds, setKinds] = useState<KindRow[]>([])
  const [busy, setBusy] = useState<"" | "check" | "test">("")
  const [note, setNote] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)

  const load = useCallback(async () => {
    const week = new Date(Date.now() - 7 * 86400 * 1000).toISOString()
    const [h, e, k] = await Promise.all([
      supabase.from("app_health").select("*"),
      supabase.from("app_errors").select("fingerprint, kind, message, detail, user_email, area, created_at, user_agent").gte("created_at", week).order("created_at", { ascending: false }).limit(500),
      supabase.from("app_error_kinds").select("fingerprint, fixed_at"),
    ])
    if (h.error) { setMissing(true); setRows([]); return }
    setMissing(false)
    setRows(((h.data || []) as HealthRow[]).sort((a, b) => ORDER.indexOf(a.check_name) - ORDER.indexOf(b.check_name)))
    setErrs((e.data || []) as ErrRow[])
    setKinds((k.data || []) as KindRow[])
  }, [supabase])
  useEffect(() => { load() }, [load])

  async function checkNow() {
    setBusy("check"); setNote("")
    const { error } = await supabase.functions.invoke("health-check", { body: { action: "check" } })
    setNote(error ? "Could not run the check. Try again in a minute." : "Checked just now.")
    await load(); setBusy("")
  }
  async function testAlarm() {
    setBusy("test"); setNote("")
    reportProblem("test", "Test alarm from App health (not a real problem)")
    await new Promise(r => setTimeout(r, 1500))
    const { error } = await supabase.functions.invoke("health-check", { body: { action: "check" } })
    setNote(error ? "Could not run the test." : "Test sent. Admins should see it in the bell (and on phones with alerts on).")
    await load(); setBusy("")
  }
  async function markFixed(fp: string) {
    const now = new Date().toISOString()
    setKinds(prev => prev.map(k => k.fingerprint === fp ? { ...k, fixed_at: now } : k))
    await supabase.from("app_error_kinds").update({ fixed_at: now }).eq("fingerprint", fp)
  }

  // Group problem reports by kind of problem; hide the ones marked fixed.
  const groups = new Map<string, { kind: string; message: string; detail: string | null; n: number; people: Set<string>; devices: Set<string>; areas: Set<string>; last: string }>()
  for (const e of errs) {
    const fixed = kinds.find(k => k.fingerprint === e.fingerprint)?.fixed_at
    if (fixed && new Date(fixed) >= new Date(e.created_at)) continue
    const g = groups.get(e.fingerprint) || { kind: e.kind, message: e.message, detail: e.detail, n: 0, people: new Set<string>(), devices: new Set<string>(), areas: new Set<string>(), last: e.created_at }
    g.n++; g.people.add(e.user_email); const d = device(e.user_agent); if (d) g.devices.add(d); if (e.area) g.areas.add(e.area)
    groups.set(e.fingerprint, g)
  }
  const list = [...groups.entries()].sort((a, b) => b[1].last.localeCompare(a[1].last))
  const worst = rows?.some(r => r.status === "down") ? "down" : rows?.some(r => r.status === "warn") ? "warn" : "ok"
  const lastChecked = rows?.length ? rows.map(r => r.checked_at).sort().slice(-1)[0] : ""
  const who = (e: string) => (nameFor ? nameFor(e) : e.split("@")[0])

  return (
    <section aria-label="App health" className="relative rounded-3xl" style={{ ...CHUNK, background: "#fff", color: INDIGO, ...FB }}>
      <div className="rounded-t-3xl px-5 py-4 flex items-center gap-3 flex-wrap" style={{ background: worst === "down" ? RED : worst === "warn" ? GOLD : TEAL, color: worst === "down" ? "#fff" : INDIGO, borderBottom: `3px solid ${INDIGO}` }}>
        <span aria-hidden style={{ width: 18, height: 18, borderRadius: 999, background: "#fff", border: `3px solid ${INDIGO}`, display: "inline-block" }} />
        <h2 className="text-[26px] sm:text-4xl uppercase leading-none" style={FH}>App health</h2>
        <span className="text-sm font-bold">{rows === null ? "Loading…" : missing ? "Not switched on yet" : worst === "ok" ? "All good" : worst === "warn" ? "Keep an eye on it" : "Needs attention"}</span>
        <span className="ml-auto text-xs font-semibold opacity-90">{lastChecked ? `Checked ${ago(lastChecked)} · every 15 min` : ""}</span>
      </div>

      <div className="p-5 space-y-5">
        {missing ? (
          <p className="text-sm">The bug catcher isn't switched on in the database yet. Once it is, this card shows a light for each part of MMM and any problems people hit.</p>
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(rows || []).map(r => (
              <li key={r.check_name} className="flex items-start gap-3 rounded-2xl p-3" style={{ border: `2px solid ${INDIGO}`, background: CREAM }}>
                <span aria-hidden className="mt-0.5 shrink-0" style={{ width: 16, height: 16, borderRadius: 999, background: LIGHT[r.status]?.bg, border: `2.5px solid ${INDIGO}` }} />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold leading-tight">{r.label} <span className="font-bold" style={{ color: r.status === "down" ? RED : r.status === "warn" ? "#8a6500" : "#4d6312" }}>· {LIGHT[r.status]?.word}</span></p>
                  <p className="text-xs mt-0.5" style={{ color: "#5b5688" }}>{r.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        )}

        {!missing && (
          <div>
            <h3 className="text-xl uppercase leading-none mb-2" style={FH}>Problems people hit <span className="text-sm" style={FB}>(last 7 days)</span></h3>
            {list.length === 0 ? (
              <p className="text-sm rounded-2xl p-3" style={{ background: CREAM, border: `2px dashed ${INDIGO}` }}>Nothing reported. 🎉</p>
            ) : (
              <ul className="space-y-2">
                {list.map(([fp, g]) => (
                  <li key={fp} className="rounded-2xl p-3" style={{ border: `2px solid ${INDIGO}` }}>
                    <div className="flex items-start gap-2 flex-wrap">
                      <span className="text-[11px] font-extrabold uppercase rounded-full px-2 py-0.5" style={{ background: g.kind === "crash" || g.kind === "save" ? MAGENTA : g.kind === "test" ? TEAL : GOLD, color: g.kind === "crash" || g.kind === "save" ? "#fff" : INDIGO, border: `2px solid ${INDIGO}` }}>{KIND_WORD[g.kind] || "Error"}</span>
                      <p className="text-sm font-bold flex-1 min-w-[12rem] break-words">{g.message}</p>
                      <button className="cc-plain text-xs font-extrabold rounded-full px-3" style={{ border: `2px solid ${INDIGO}`, background: GREEN, color: INDIGO, minHeight: 32 }} onClick={() => markFixed(fp)}>Mark fixed</button>
                    </div>
                    <p className="text-xs mt-1" style={{ color: "#5b5688" }}>
                      {g.n}× · {[...g.people].slice(0, 4).map(who).join(", ")}{g.people.size > 4 ? ` +${g.people.size - 4}` : ""} · {[...g.devices].join(", ")} · last {ago(g.last)}
                    </p>
                    {g.detail && (
                      <button className="cc-plain text-xs underline mt-1" style={{ color: INDIGO, background: "none" }} onClick={() => setOpen(open === fp ? null : fp)}>{open === fp ? "Hide details" : "Details for whoever fixes it"}</button>
                    )}
                    {open === fp && g.detail && <pre className="text-[11px] mt-1 p-2 rounded-xl overflow-auto max-h-48 whitespace-pre-wrap" style={{ background: CREAM, border: `1.5px solid ${INDIGO}` }}>{g.detail}</pre>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!missing && (
          <div className="flex items-center gap-3 flex-wrap">
            <button className="cc-plain text-sm font-extrabold rounded-full px-4" style={{ border: `2.5px solid ${INDIGO}`, boxShadow: `3px 3px 0 ${INDIGO}`, background: TEAL, color: INDIGO, minHeight: 44 }} disabled={!!busy} onClick={checkNow}>{busy === "check" ? "Checking…" : "Check now"}</button>
            <button className="cc-plain text-sm font-bold rounded-full px-4" style={{ border: `2px solid ${INDIGO}`, background: "#fff", color: INDIGO, minHeight: 44 }} disabled={!!busy} onClick={testAlarm}>{busy === "test" ? "Sending…" : "Test the alarm"}</button>
            {note && <span className="text-xs font-semibold">{note}</span>}
          </div>
        )}
      </div>
    </section>
  )
}
