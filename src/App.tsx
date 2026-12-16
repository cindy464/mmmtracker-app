import React, { useState, useEffect, useRef, useCallback } from "react"
import { createClient, Session } from "@supabase/supabase-js"
import logoImg from "@/imports/Screenshot_2026-06-09_151556-1.png"
import heartIcon from "@/imports/icons/heart.png"
import fistIcon from "@/imports/icons/fist.png"
import mouthIcon from "@/imports/icons/mouth.png"
import lightbulbIcon from "@/imports/icons/lightbulb.png"
import sunIcon from "@/imports/icons/sun.png"
import dancerIcon from "@/imports/icons/dancer.png"
import { useMeetingMedia, DeptMedia, PresentMode, buildSlides, type PresentDept } from "./media"
import { PeopleContext, usePeople, usePeopleDirectory, nameFor, PersonPicker, MentionComposer, mentionEmails, highlightMentions, OrgEmailInput, completeOrgEmail, rememberLoginEmail, predictLoginEmail } from "./people"
import { DeptJumpMenu, type DeptMenuItem, type AreaMenuItem } from "./deptmenu"
import { installProblemCatcher, reportProblem, setProblemArea, AppHealthCard } from "./health"
import { computeNeedsYou, computeMyTodo, type NeedsYou, type NeedsOverdue } from "../supabase/functions/_shared/needsYou"

// ─── Brand Theme ─────────────────────────────────────────────────────────────
const B = {
  cream:      "#F7F1EE",
  indigo:     "#433D7B",
  teal:       "#21B8C9",
  green:      "#A0BB42",
  gold:       "#FDBF21",
  goldLight:  "#FCC559",
  red:        "#C53928",
  magenta:    "#C31C6C",
  text:       "#1E1E1E",
}

// Supabase Cloud Configuration
const SUPABASE_URL = "https://mtadbfenjfrdajibcejc.supabase.co";
const SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im10YWRiZmVuamZyZGFqaWJjZWpjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcyMjU2NDMsImV4cCI6MjEwMjgwMTY0M30.uu84lV3fwOSLP8HCqYR_zH5eGAq3Z_wnmPyNvNtshoc";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)
// Bug catcher: quietly tells admins about problems before staff notice.
installProblemCatcher(supabase)

async function sendFlashCardEmail(opts: { to: string; heading: string; body: string; footer?: string; accentColor?: string; subject?: string }): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("send-flash-card-email", { body: opts })
    if (error) return false
    return !!data?.success
  } catch {
    return false
  }
}

// ─── Alerts: in-app bell + phone push ───────────────────────────────────────
// Alerts live in their own "notifications" table, never in app_state. If that
// table is not there yet, these quietly do nothing and the app works as before.

interface MmmAlert { id: string; recipient_email: string; sender_email: string; kind: string; title: string; body: string | null; world: string | null; created_at: string; read_at: string | null }

async function sendAlerts(list: { to: string; kind: string; title: string; body: string; world: string }[]): Promise<boolean> {
  try {
    const rows = list.map(a => ({ recipient_email: a.to.trim().toLowerCase(), kind: a.kind, title: a.title.slice(0, 140), body: a.body.slice(0, 500), world: a.world }))
    const { data, error } = await supabase.from("notifications").insert(rows).select("id")
    if (error || !data) return false
    // Phone push is a bonus: if it fails, the bell still shows the alert.
    supabase.functions.invoke("send-push", { body: { ids: data.map((r: { id: string }) => r.id) } }).catch(() => { })
    return true
  } catch {
    return false
  }
}

// "ok" = this phone/browser can get alerts. "ios-home" = iPhone, but MMM must be
// added to the Home Screen first (Apple's rule). "none" = not supported here.
function phoneAlertSupport(): "ok" | "ios-home" | "none" {
  try {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true
    if (ios && !standalone) return "ios-home"
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "none"
    return "ok"
  } catch { return "none" }
}

function base64UrlToBytes(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

async function turnOnPhoneAlerts(email: string): Promise<"on" | "denied" | "error"> {
  try {
    const perm = await Notification.requestPermission()
    if (perm !== "granted") return "denied"
    const reg = await navigator.serviceWorker.register("/sw.js")
    await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      // The server holds the push keys; we only need its public half.
      const { data } = await supabase.functions.invoke("send-push", { body: { action: "publicKey" } })
      if (!data?.publicKey) return "error"
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(data.publicKey) as BufferSource })
    }
    const j = sub.toJSON() as { keys?: { p256dh?: string; auth?: string } }
    const { error } = await supabase.from("push_subscriptions").upsert({
      endpoint: sub.endpoint, user_email: email.toLowerCase(), p256dh: j.keys?.p256dh || "", auth: j.keys?.auth || "", user_agent: navigator.userAgent.slice(0, 200),
    }, { onConflict: "endpoint" })
    return error ? "error" : "on"
  } catch {
    return "error"
  }
}

async function phoneAlertsAreOn(): Promise<boolean> {
  try {
    if (phoneAlertSupport() !== "ok" || Notification.permission !== "granted") return false
    const reg = await navigator.serviceWorker.getRegistration("/sw.js")
    return !!(await reg?.pushManager.getSubscription())
  } catch { return false }
}

const FH: React.CSSProperties = { fontFamily: "'Ranchers', cursive", fontWeight: 400, letterSpacing: "0.02em" }
const FB: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif" }
const FM: React.CSSProperties = { fontFamily: "monospace" }
const FN: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif", fontWeight: 800 }

const FONT_IMPORT = `@import url('https://fonts.googleapis.com/css2?family=Ranchers&family=Baloo+2:wght@400;500;600;700;800&family=Noto+Sans:wght@400;500;600;700;800;900&family=Quicksand:wght@400;500;600;700&family=Comic+Neue:wght@400;700&display=swap'); .rich-text-edit:empty::before{content:attr(data-placeholder);color:#9ca3af;pointer-events:none;} .rich-text-edit ol{list-style:decimal;margin-left:1.2em;padding-left:0.5em;} .rich-text-edit ul{list-style:disc;margin-left:1.2em;padding-left:0.5em;} .rich-text-edit li{display:list-item;} @keyframes cc-shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}} .cc-shake{animation:cc-shake .4s ease-in-out;} @keyframes cc-float{0%,100%{transform:translate(0,0) scale(1)}50%{transform:translate(12px,-16px) scale(1.06)}} .cc-float{animation:cc-float 9s ease-in-out infinite;} .cc-float-slow{animation:cc-float 13s ease-in-out infinite reverse;} @keyframes cc-pop{0%{transform:scale(.6);opacity:0}100%{transform:scale(1);opacity:1}} .cc-pop{animation:cc-pop .25s ease-out;} @keyframes cc-calm-in{0%{opacity:0;transform:translateY(-4px)}100%{opacity:1;transform:none}} .cc-calm-in{animation:cc-calm-in .2s ease-out;} @media (prefers-reduced-motion: reduce){.cc-calm-in{animation:none;}} .cc-chips::-webkit-scrollbar{display:none;} .cc-chips{scrollbar-width:none;} .cc-tile{transition:transform .15s ease, box-shadow .15s ease;} button.cc-tile:not(:disabled):hover{transform:translate(-3px,-3px);box-shadow:9px 9px 0 #433D7B !important;} button.cc-tile:not(:disabled):active{transform:translate(3px,3px);box-shadow:2px 2px 0 #433D7B !important;} .cc-tile:focus-visible{outline:3px solid #C31C6C;outline-offset:4px;} @media (prefers-reduced-motion: reduce){.cc-tile{transition:none;} button.cc-tile:hover{transform:none;}} .cc-app input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range]),.cc-app textarea,.cc-app select{border:2.5px solid #433D7B;border-radius:14px;} .cc-app input:not([type=checkbox]):not([type=radio]):focus,.cc-app textarea:focus,.cc-app select:focus,.cc-app .rich-text-edit:focus{outline:none;box-shadow:3px 3px 0 #21B8C9;} .cc-app input[type=checkbox]{accent-color:#C31C6C;width:16px;height:16px;} .cc-app button[class*="bg-"][class*="text-white"]:not(.cc-tile):not(.cc-plain){border:2.5px solid #433D7B;border-radius:999px;box-shadow:3px 3px 0 #433D7B;font-weight:800;transition:transform .12s ease,box-shadow .12s ease;} .cc-app button[class*="bg-"][class*="text-white"]:not(.cc-tile):not(.cc-plain):not(:disabled):hover{transform:translate(-1px,-1px);box-shadow:4px 4px 0 #433D7B;} .cc-app button[class*="bg-"][class*="text-white"]:not(.cc-tile):not(.cc-plain):not(:disabled):active{transform:translate(2px,2px);box-shadow:1px 1px 0 #433D7B;} .cc-app main .rounded-xl.border,.cc-app main .rounded-2xl.border,.cc-app main .rounded-lg.border,.cc-app main .rounded-xl.border-2,.cc-app main .rounded-2xl.border-2,.cc-app .cc-panel .rounded-xl.border,.cc-app .cc-panel .rounded-2xl.border{border:2.5px solid #433D7B;box-shadow:3px 3px 0 #433D7B;} .cc-panel{border:3px solid #433D7B;box-shadow:8px 8px 0 #433D7B !important;} .cc-app button[class*="bg-emerald-"],.cc-app button[class*="bg-green-"],.cc-app button[class*="bg-lime-"]{background-color:#A0BB42 !important;color:#433D7B !important;} .cc-app button[class*="bg-rose-"],.cc-app button[class*="bg-red-"]{background-color:#C53928 !important;color:#fff !important;} .cc-app button[class*="bg-pink-"],.cc-app button[class*="bg-fuchsia-"]{background-color:#C31C6C !important;color:#fff !important;} .cc-app button[class*="bg-indigo-"][class*="text-white"],.cc-app button[class*="bg-blue-"][class*="text-white"],.cc-app button[class*="bg-violet-"][class*="text-white"],.cc-app button[class*="bg-purple-"][class*="text-white"]{background-color:#433D7B !important;color:#fff !important;} .cc-app button[class*="bg-orange-"][class*="text-white"],.cc-app button[class*="bg-amber-"][class*="text-white"],.cc-app button[class*="bg-yellow-"][class*="text-white"]{background-color:#FDBF21 !important;color:#433D7B !important;} .cc-app button[class*="bg-teal-"][class*="text-white"],.cc-app button[class*="bg-cyan-"][class*="text-white"],.cc-app button[class*="bg-sky-"][class*="text-white"]{background-color:#21B8C9 !important;color:#433D7B !important;} .cc-app main [class*="text-emerald-9"],.cc-app main [class*="text-rose-9"],.cc-app main [class*="text-indigo-9"],.cc-app main [class*="text-gray-9"]{color:#433D7B;} @media (prefers-reduced-motion: reduce){.cc-float,.cc-float-slow,.cc-shake,.cc-pop{animation:none;}} .cc-app .text-gray-400,.cc-app .text-gray-300{color:#6b6790 !important;} .cc-app .text-gray-500{color:#5b5688 !important;} .cc-app input::placeholder,.cc-app textarea::placeholder{color:#77739a;opacity:1;} .cc-app button[class*="bg-teal-"][class*="text-white"],.cc-app button[class*="bg-cyan-"][class*="text-white"],.cc-app button[class*="bg-sky-"][class*="text-white"],.cc-app button[class*="bg-emerald-"],.cc-app button[class*="bg-green-"],.cc-app button[class*="bg-lime-"]{color:#2B2659 !important;} @keyframes cc-shimmer{0%{background-position:-400px 0}100%{background-position:400px 0}} .cc-shimmer{background:linear-gradient(90deg,#ece5e1 0%,#f9f5f3 40%,#ece5e1 80%);background-size:800px 100%;animation:cc-shimmer 1.3s linear infinite;border-radius:16px;} @media (prefers-reduced-motion: reduce){.cc-shimmer{animation:none;}} @media (max-width: 639px){.cc-app main p:not([class*="text-xs"]):not([class*="text-[1"]),.cc-app .rich-text-edit,.cc-app main li{font-size:16px;line-height:1.5;} .cc-app [class*="text-[10px]"],.cc-app [class*="text-[11px]"]{font-size:12px !important;} .cc-app button:not(.cc-no-tap){min-height:44px;} .cc-app main button.p-1,.cc-app main button.p-1\.5,.cc-app main button.p-2{min-width:44px;display:inline-flex;align-items:center;justify-content:center;} .cc-app nav.cc-chips button{min-height:44px;} .cc-app main .rounded-xl.border,.cc-app main .rounded-2xl.border,.cc-app main .rounded-lg.border,.cc-app main .rounded-xl.border-2,.cc-app main .rounded-2xl.border-2{border-width:2px;box-shadow:2px 2px 0 #433D7B;} .cc-app main .border .rounded-xl.border,.cc-app main .border .rounded-2xl.border,.cc-app main .border .rounded-lg.border{box-shadow:none;border-width:1.5px;} .cc-app input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range]),.cc-app textarea,.cc-app select{border-width:2px;font-size:16px;} .cc-app input[type=date]{-webkit-appearance:none;appearance:none;min-height:38px;min-width:165px;text-align:left;display:inline-flex;align-items:center;padding-left:34px !important;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23433D7B' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='3' y='5' width='18' height='16' rx='3'/%3E%3Cpath d='M3 10h18M8 3v4M16 3v4'/%3E%3C/svg%3E\");background-repeat:no-repeat;background-position:10px center;background-size:17px 17px;} .cc-app input[type=date]::-webkit-date-and-time-value{text-align:left;} .cc-login-card{box-shadow:5px 5px 0 #433D7B !important;} .cc-login-btn:not(:active){box-shadow:3px 3px 0 #433D7B !important;} .cc-panel{box-shadow:5px 5px 0 #433D7B !important;} .cc-app button.cc-tile:not(.cc-login-btn):not(:active){box-shadow:4px 4px 0 #433D7B !important;}}`

// Make any text safe to show as page code (so a chat message can never run code).
function escapeHtml(s: string): string {
  return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

// Turn a rich-text update into plain text (for previews and CSV export).
function htmlToPlain(html: string): string {
  return (html || "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

const NARRATION_FONTS = [
  { label: "Noto Sans", value: "'Noto Sans', sans-serif" },
  { label: "Baloo 2", value: "'Baloo 2', cursive" },
  { label: "Quicksand", value: "'Quicksand', sans-serif" },
  { label: "Comic Neue", value: "'Comic Neue', cursive" },
]

// Helper utilities
function uid(): string { return Math.random().toString(36).slice(2) + Date.now().toString(36) }
function sessionId(): string {
  let s = ""
  try { s = sessionStorage.getItem("chezacheza_session") || "" } catch { }
  if (!s) { s = uid(); try { sessionStorage.setItem("chezacheza_session", s) } catch { } }
  return s
}

function getISOWeek(dateStr: string): number {
  if (!dateStr) return 1
  const d = new Date(dateStr + "T00:00:00")
  d.setDate(d.getDate() + 4 - (d.getDay() || 7))
  const yearStart = new Date(d.getFullYear(), 0, 1)
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

function isLastWeekOfMonth(dateStr: string): boolean {
  if (!dateStr) return false
  const d = new Date(dateStr + "T00:00:00")
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return (lastDay - d.getDate()) < 7
}

function meetingsInSameMonth(meetings: Meeting[], dateStr: string): Meeting[] {
  const d = new Date(dateStr + "T00:00:00")
  return meetings.filter(m => {
    const md = new Date(m.date + "T00:00:00")
    return md.getFullYear() === d.getFullYear() && md.getMonth() === d.getMonth()
  })
}

interface Hub {
  id: string
  name: string
  junior: string
  senior: string
  signedConsent: string
  missingConsent: string
  newStudents: string
}

interface Community {
  id: string
  name: string
  color: string
  hubs: Hub[]
}

interface ActionItem {
  id: string
  text: string
  owner: string
  deadline: string
  status: string
  department: string
  weekId: string
}

interface Dept {
  id: string
  name: string
  iconKey: string
  category: string
  update: string
  actionItems: ActionItem[]
  expanded: boolean
  reported: boolean
  updatedBy: string
  sticker: string
  isLocked: boolean
  lockPin: string
}

interface Staffing {
  entrants: string[]
  exits: string[]
  onLeave: { id: string; name: string; startDate: string; endDate: string }[]
  mathareOffice: string[]
}

interface Announcement {
  id: string
  text: string
  postedBy: string
  date: string
  isUrgent: boolean
  ts?: number
}

interface ChatMessage {
  id: string
  sender: string
  text: string
  timestamp: string
  mentionedEmails: string[]
  heartedBy: string[]
}

interface ActivityEntry {
  id: string
  user: string
  action: string
  ts: number
}

interface Meeting {
  id: string
  weekNumber: number
  date: string
  status: string
  impactData: Community[]
  departments: Dept[]
  staffing: Staffing
  announcements: Announcement[]
  createdAt: string
  numbersLocked: boolean
  gcCounters: { oneOnOnesParents: string; oneOnOnesChildren: string; groupTherapy: string; familyTherapy: string }
  happySchoolsStudents: string
  beatMathare: string
  beatKibera: string
  chatMessages: ChatMessage[]
  deleted: boolean
  activityLog?: ActivityEntry[]
}

interface Root {
  meetings: Meeting[]
  activeMeetingId: string
  settings: { departments: Dept[] }
  lastEditedBy?: string
  lastEditedAt?: string
}

function emptyHub(name: string): Hub {
  return { id: uid(), name, junior: "", senior: "", signedConsent: "", missingConsent: "", newStudents: "" }
}

const DEFAULT_IMPACT: Omit<Community, "id" | "hubs"> & { hubs: Hub[] }[] = [
  { name: "Mathare",      color: B.magenta, hubs: ["St.Lwang'a", "MathareNorth", "T.Area", "Dandora 2"].map(emptyHub) },
  { name: "Kibera North", color: B.indigo,  hubs: ["Vuma", "Ayany", "Rongai", "Ruiru", "Dagoretti"].map(emptyHub) },
  { name: "Kibera South", color: B.teal,    hubs: ["Kambi Muru", "Kisumu Ndogo", "Gatwekera", "Mashimoni", "DC"].map(emptyHub) },
  { name: "Eastlands",    color: B.gold,  hubs: ["Korogocho", "LungaLunga", "Mukuru kwa Rueben", "Dandora 4", "Dandora 5"].map(emptyHub) },
]

const DEFAULT_DEPTS: Omit<Dept, "update" | "actionItems" | "expanded" | "reported" | "updatedBy" | "sticker" | "isLocked" | "lockPin">[] = [
  { id: "comm-kn",   name: "Community Kibera North",                 iconKey: "👥",   category: "programs" },
  { id: "comm-ks",   name: "Community Kibera South",                 iconKey: "👥",   category: "programs" },
  { id: "comm-mt",   name: "Community Mathare",                      iconKey: "👥",   category: "programs" },
  { id: "comm-el",   name: "Community Eastlands",                    iconKey: "👥",   category: "programs" },
  { id: "comm-lead", name: "Community Leadership",                   iconKey: "🧭",   category: "programs" },
  { id: "happy",     name: "Happy Schools",                          iconKey: "⭐",   category: "programs" },
  { id: "beat",      name: "The BEAT",                               iconKey: "🏆",   category: "programs" },
  { id: "allstars",  name: "AllStars",                               iconKey: "🌿",   category: "programs" },
  { id: "strat",     name: "Strategic Comms & Partnerships",         iconKey: "📢",   category: "departmental" },
  { id: "gc",        name: "Guidance & Counseling / Safeguarding",   iconKey: "🛡️",   category: "departmental" },
  { id: "finance",   name: "Finance",                                iconKey: "💰",   category: "departmental" },
  { id: "hr",        name: "HR",                                     iconKey: "👥",   category: "departmental" },
  { id: "procure",   name: "Procurement",                            iconKey: "🔧",   category: "departmental" },
]

const REGION_COMMUNITY_MAP: Record<string, string> = {
  "comm-kn": "Kibera North",
  "comm-ks": "Kibera South",
  "comm-mt": "Mathare",
  "comm-el": "Eastlands",
}

const DEPT_COLORS: Record<string, string> = {
  "comm-lead": B.red,
  "happy":     B.magenta,
  "beat":      B.green,
  "allstars":  B.teal,
  "strat":     B.gold,
  "gc":        B.indigo,
  "finance":   B.goldLight,
  "hr":        B.magenta,
  "procure":   B.teal,
}

const DEPT_ILLUSTRATED_ICONS: Record<string, string> = {
  "comm-lead": fistIcon,
  "happy":     sunIcon,
  "strat":     lightbulbIcon,
  "allstars":  dancerIcon,
}

const STORAGE_KEY = "chezacheza_mmm_v13"
const VERSION_KEY = "chezacheza_mmm_v13_version"
const AUTO_SAVE_DEBOUNCE_MS = 600
const SESSION_ID = sessionId()

const MOOD_KEY = "chezachezadance_mood_v1"
const MOODS = [
  { id: "calm",      emoji: "😌", label: "Calm",        color: B.teal },
  { id: "terrific",  emoji: "🤩", label: "Terrific",    color: B.green },
  { id: "good",      emoji: "😊", label: "Good",        color: B.magenta },
  { id: "notsowell", emoji: "😔", label: "Not So Well", color: B.gold },
]
const MOOD_REPLY: Record<string, string> = {
  calm:      "Calm and steady. Love that. Let's keep the rhythm.",
  terrific:  "Yes! Bring that energy to the team today.",
  good:      "Good vibes. Let's make this week count.",
  notsowell: "Thanks for telling us. Go gently today, and lean on the team if you need to.",
}
const TEXT_COLORS = [B.indigo, B.teal, B.magenta, B.red, B.green, B.gold, B.goldLight]
const HIGHLIGHT_COLORS = ["#fff59d", "#a7f3d0", "#bae6fd", "#fbcfe8", "#fed7aa", "#ddd6fe", "#fecaca", "#e5e7eb"]

const SC: Record<string, { label: string; bg: string; border: string; text: string; icon: string }> = {
  pending:      { label: "Pending",      bg: "#FFF1C7", border: "#FDBF21", text: "#433D7B", icon: "🕒" },
  hazard:       { label: "At Risk",      bg: "#FBE1DD", border: "#C53928", text: "#C53928", icon: "⚠️" },
  accomplished: { label: "Accomplished", bg: "#EDF3D6", border: "#A0BB42", text: "#55691A", icon: "✅" },
  protected:    { label: "Protected",    bg: "#DDF4F7", border: "#21B8C9", text: "#0F6E79", icon: "🛡️" },
}

type AIPromptCtx = { meeting: Meeting; meetings: Meeting[]; monthLabel: string; currentUser: string; deptId?: string; who?: (v: string) => string; today?: string }

// Shared rules that keep AI summaries accurate, specific and easy to read in the panel.
const AI_WRITING_RULES = `Rules:
- Use only the facts in the data above. Never invent numbers, names, events or dates. If something is missing, say so briefly (for example "No update yet").
- Be specific: name the department, the person and the date. Prefer concrete facts over general praise.
- Write in clear, warm, professional British English, the way a Kenyan programme manager would brief their leadership.
- Plain text only: no asterisks, no # symbols, no tables. Put each section title on its own line in capital letters, and start list lines with "- ".`

// One department (or all of them) as plain text for the AI, with people's names instead of emails.
function aiDeptBlock(d: Dept, who: (v: string) => string, today: string, flagOverdue = true): string {
  const plainUpdate = (d.update || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
  const acts = (d.actionItems || []).filter(a => (a.text || "").replace(/<[^>]+>/g, "").trim()).map(a => {
    const late = flagOverdue && a.status !== "accomplished" && /^\d{4}-\d{2}-\d{2}$/.test(a.deadline || "") && a.deadline < today ? " (OVERDUE)" : ""
    return `    - [${(a.status || "pending").toUpperCase()}] ${(a.text || "").replace(/<[^>]+>/g, " ").trim()}; owner: ${a.owner ? who(a.owner) : "unassigned"}; due: ${a.deadline || "no date"}${late}`
  }).join("\n")
  return `${d.name} (status: ${SC[d.sticker || "pending"]?.label || "Pending"})${d.updatedBy ? `; update typed by ${who(d.updatedBy)}` : ""}\n  Update: ${plainUpdate || "(no update yet)"}\n  Action items:\n${acts || "    (none)"}`
}
function aiAttendance(m: Meeting): string {
  const parts = (m.impactData || []).map(c => {
    const t = c.hubs.reduce((acc, h) => { const x = sumHub(h); return { total: acc.total + x.total, ns: acc.ns + x.ns } }, { total: 0, ns: 0 })
    return t.total ? `${c.name} ${t.total}${t.ns ? ` (${t.ns} new)` : ""}` : ""
  }).filter(Boolean)
  const total = (m.impactData || []).reduce((acc, c) => acc + c.hubs.reduce((h, hub) => h + sumHub(hub).total, 0), 0)
  return total ? `Hub attendance: ${total} in total (${parts.join(", ")})` : "Hub attendance: not entered yet"
}
function aiPick(m: Meeting, deptId?: string): Dept[] {
  return deptId && deptId !== "all" ? m.departments.filter(d => d.id === deptId) : m.departments
}

// Follow-up questions about the same data the summary used (this week, or the month's weeks).
function aiChatPrompt(ctx: AIPromptCtx, kind: string, summary: string, history: { q: string; a: string }[], question: string): string {
  const who = ctx.who || ((v: string) => v)
  const today = ctx.today || new Date().toISOString().slice(0, 10)
  const one = !!ctx.deptId && ctx.deptId !== "all"
  let data = ""
  if (kind === "monthly") {
    const weeks = [...ctx.meetings].filter(m => !m.deleted).sort((a, b) => (a.date < b.date ? -1 : 1))
    data = weeks.map(m => `WEEK ${m.weekNumber} (${m.date})${one ? "" : "\n" + aiAttendance(m)}\n${aiPick(m, ctx.deptId).map(d => aiDeptBlock(d, who, today, m === weeks[weeks.length - 1])).join("\n\n") || "(no data for this week)"}`).join("\n\n")
  } else {
    data = `WEEK ${ctx.meeting.weekNumber} (${ctx.meeting.date})${one ? "" : "\n" + aiAttendance(ctx.meeting)}\n${aiPick(ctx.meeting, ctx.deptId).map(d => aiDeptBlock(d, who, today)).join("\n\n")}`
  }
  const past = history.slice(-4).map(h => `Question: ${h.q}\nAnswer: ${h.a}`).join("\n\n")
  return `You answer questions from ${firstNameOf(ctx.currentUser)} at ChezaCheza Dance Foundation, a youth dance and community organisation in Mathare, Kibera and Eastlands, Nairobi, about their MMM (weekly management meeting) records. Today is ${today}.

Records (${kind === "monthly" ? ctx.monthLabel : "Week " + ctx.meeting.weekNumber}):
${data}
${summary ? `\nSummary already written:\n${summary}\n` : ""}${past ? `\nEarlier in this chat:\n${past}\n` : ""}
New question: ${question}

How to answer:
- Answer the new question directly, like a helpful colleague in a chat, in under 120 words. No headings or section titles.
- Use only the records above. Never invent numbers, names or dates. If the records don't say, say so plainly and suggest who to ask.
- "Update typed by" only shows who wrote the update, not who did the work.
- When asked for a list, use short lines starting with "- ". Otherwise write plain sentences.
- When asked to draft a message, write only the message, ready to paste, warm and specific, thanking or mentioning only real achievements in the records.
- Clear, warm British English. Plain text only: no asterisks, no # symbols, no tables.`
}

function firstNameOf(email: string): string {
  const raw = (email || "").split("@")[0].split(".")[0]
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "there"
}

function plainDeptLines(meeting: Meeting): string {
  return meeting.departments.map(d => {
    const acts = (d.actionItems || []).map(a => `    - [${a.status.toUpperCase()}] ${a.text || "(untitled)"}, owner: ${a.owner || "unassigned"}, due: ${a.deadline || "no date"}`).join("\n")
    const plainUpdate = (d.update || "").replace(/<[^>]+>/g, " ").trim()
    return `${d.name} (${(d.sticker || "pending").toUpperCase()})\n  Update: ${plainUpdate || "(no update)"}\n  Actions:\n${acts || "    (none)"}`
  }).join("\n\n")
}

const AI_CATEGORIES = [
  {
    key: "wellness", label: "🌿 Wellness Tips", tagline: "Staff wellbeing and self-care ideas", color: B.green,
    buildPrompt: (ctx: AIPromptCtx) => `Share 3 meaningful wellness and self-care tips for ${firstNameOf(ctx.currentUser)}, who works as community development staff in challenging environments in Nairobi. Include one physical, one mental, and one social tip. Address them warmly by name, keep it practical and encouraging.`,
  },
  {
    key: "management", label: "💡 Management Tips", tagline: "Practical leadership ideas for coordinators", color: B.indigo,
    buildPrompt: (ctx: AIPromptCtx) => `Give 3 practical, specific management tips for ${firstNameOf(ctx.currentUser)}, a leader of youth dance and community development programmes in informal urban settlements in Nairobi. Make them immediately actionable and grounded in the realities of NGO/community programme work. Address them by name, write in clear, warm, professional English.`,
  },
  {
    key: "nutrition", label: "🥗 Nutrition Tips", tagline: "Healthy eating for active staff", color: B.gold,
    buildPrompt: (ctx: AIPromptCtx) => `Give 3 practical, affordable nutrition tips for ${firstNameOf(ctx.currentUser)}, an active community programme worker in Nairobi. Consider local foods, budget constraints, and busy schedules. Address them by name, keep it positive and realistic.`,
  },
  {
    key: "weekly", label: "📋 Weekly Summary", tagline: "A clear brief of this week's updates", color: B.teal,
    buildPrompt: (ctx: AIPromptCtx) => {
      const who = ctx.who || ((v: string) => v)
      const today = ctx.today || new Date().toISOString().slice(0, 10)
      const depts = aiPick(ctx.meeting, ctx.deptId)
      const one = depts.length === 1 && ctx.deptId && ctx.deptId !== "all"
      const data = depts.map(d => aiDeptBlock(d, who, today)).join("\n\n")
      const scope = one ? `the ${depts[0].name} department` : "all departments"
      const shape = one
        ? `Write a weekly summary of ${depts[0].name} with these sections:
HEADLINE: one sentence on how the week went.
WHAT HAPPENED: 2 to 4 lines with the most important facts from the update.
ACTION ITEMS: every open item with owner and due date, overdue ones first. Say which are done.
NEEDS ATTENTION: anything at risk, overdue, vague or missing, with one suggested next step. Write "Nothing urgent" if so.
Keep it under 200 words.`
        : `Write a weekly summary for leadership with these sections:
HEADLINE: one sentence on the overall week.
WINS: 2 or 3 of the strongest, most specific achievements, each naming the department.
NEEDS ATTENTION: departments marked At Risk, missing updates, and overdue action items (with owner and due date). Write "Nothing urgent" if so.
NUMBERS: the attendance line below in one sentence, if it was entered.
NEXT STEPS: the 3 most important things to follow up, each with the person responsible.
Keep it under 300 words.`
      return `You are preparing the Week ${ctx.meeting.weekNumber} summary of the MMM (weekly management meeting) of ChezaCheza Dance Foundation, a youth dance and community organisation in Mathare, Kibera and Eastlands, Nairobi. It covers ${scope} and is for ${firstNameOf(ctx.currentUser)}. Today is ${today}.

Week ${ctx.meeting.weekNumber} (${ctx.meeting.date}) data:
${one ? "" : aiAttendance(ctx.meeting) + "\n\n"}${data}

${shape}

${AI_WRITING_RULES}`
    },
  },
  {
    key: "monthly", label: "🗓️ Monthly Report", tagline: "Every week of this month in one report", color: B.red,
    buildPrompt: (ctx: AIPromptCtx) => {
      const who = ctx.who || ((v: string) => v)
      const today = ctx.today || new Date().toISOString().slice(0, 10)
      const weeks = [...ctx.meetings].filter(m => !m.deleted).sort((a, b) => (a.date < b.date ? -1 : 1))
      const one = !!ctx.deptId && ctx.deptId !== "all"
      const deptName = one ? (ctx.meeting.departments.find(d => d.id === ctx.deptId)?.name || "this department") : ""
      const data = weeks.map(m => {
        const depts = aiPick(m, ctx.deptId)
        // Only the latest week marks late items: older weeks show where things stood then.
        const latest = m === weeks[weeks.length - 1]
        return `WEEK ${m.weekNumber} (${m.date})${one ? "" : "\n" + aiAttendance(m)}\n${depts.map(d => aiDeptBlock(d, who, today, latest)).join("\n\n") || "(no data for this week)"}`
      }).join("\n\n")
      const shape = one
        ? `Write a monthly report on ${deptName} with these sections:
OVERVIEW: 2 or 3 sentences on the month.
PROGRESS WEEK BY WEEK: one line per week with what changed.
ACHIEVEMENTS: the most specific wins.
STILL OPEN: action items not yet done, with owner and due date, overdue first.
RECOMMENDATIONS: 2 practical next steps.
Keep it under 350 words.`
        : `Write a monthly report for the board with these sections:
OVERVIEW: 3 or 4 sentences on the month as a whole.
ATTENDANCE: the trend across the weeks, using only the numbers given.
HIGHLIGHTS: the 3 to 5 strongest achievements, each naming the department.
CHALLENGES: departments that were At Risk, repeated problems, and missing updates.
STILL OPEN: overdue or unfinished action items, with owner and due date.
RECOMMENDATIONS: 3 practical priorities for next month.
Keep it under 500 words.`
      return `You are preparing the ${ctx.monthLabel} monthly report of ChezaCheza Dance Foundation, a youth dance and community organisation in Mathare, Kibera and Eastlands, Nairobi, from its weekly MMM logs (${weeks.length} week${weeks.length === 1 ? "" : "s"} so far). It covers ${one ? deptName : "all departments"} and is for ${firstNameOf(ctx.currentUser)}. Today is ${today}.

${data}

${shape}

${AI_WRITING_RULES}`
    },
  },
  {
    key: "donor", label: "💌 Donor Update Email", tagline: "Funder-ready update drafted from this week's data", color: B.magenta,
    buildPrompt: (ctx: AIPromptCtx) => `Draft a warm, professional donor/funder update email for ChezaCheza Dance Foundation, from ${firstNameOf(ctx.currentUser)}. Base it on this week's real programme data below — use specific numbers and wins, not generic language.\n\nWeek ${ctx.meeting.weekNumber} department updates:\n\n${plainDeptLines(ctx.meeting)}\n\nWrite a complete email: greeting, 2-3 short paragraphs of real impact and momentum, and a warm closing. Keep it under 250 words, no bullet points, ready to send with minimal editing.`,
  },
  {
    key: "agenda", label: "🗂️ Meeting Agenda", tagline: "Turn this week's updates into a ready-to-run agenda", color: B.teal,
    buildPrompt: (ctx: AIPromptCtx) => `Turn this week's department updates into a ready-to-run Monthly Management Meeting agenda for ChezaCheza Dance Foundation, for ${firstNameOf(ctx.currentUser)} to lead.\n\nWeek ${ctx.meeting.weekNumber} department updates:\n\n${plainDeptLines(ctx.meeting)}\n\nWrite a numbered agenda: lead with any at-risk departments first, then wins, then open action items needing discussion, then any other business. Give a rough time allocation per item assuming a 45-minute meeting.`,
  },
  {
    key: "atrisk", label: "⚠️ At-Risk Flag", tagline: "Which departments need attention before the meeting", color: B.red,
    buildPrompt: (ctx: AIPromptCtx) => `Review this week's department data for ChezaCheza Dance Foundation and flag what actually needs attention, for ${firstNameOf(ctx.currentUser)} ahead of the meeting.\n\nWeek ${ctx.meeting.weekNumber} department updates:\n\n${plainDeptLines(ctx.meeting)}\n\nList only departments with a genuine concern — an "At Risk" sticker, an overdue-sounding or vague action item, or a missing update. For each, say specifically what looks off and one suggested question to ask in the meeting. If nothing looks concerning, say so plainly rather than inventing a concern.`,
  },
  {
    key: "recognition", label: "🌟 Recognition Message", tagline: "Draft a thank-you for a standout update", color: B.gold,
    buildPrompt: (ctx: AIPromptCtx) => `Look at this week's department updates for ChezaCheza Dance Foundation and find the most genuine win or standout effort worth recognizing. Written for ${firstNameOf(ctx.currentUser)} to send.\n\nWeek ${ctx.meeting.weekNumber} department updates:\n\n${plainDeptLines(ctx.meeting)}\n\nDraft a short, warm recognition message (3-4 sentences) to the team or person behind that update, specific to what they actually did — not generic praise. If nothing stands out clearly, say so rather than inventing one.`,
  },
  {
    key: "followup", label: "🔔 Overdue Follow-Up", tagline: "One list of everything that needs chasing", color: B.indigo,
    buildPrompt: (ctx: AIPromptCtx) => `Review this week's action items across all departments for ChezaCheza Dance Foundation and build one consolidated follow-up list, for ${firstNameOf(ctx.currentUser)} to send out.\n\nWeek ${ctx.meeting.weekNumber} department updates:\n\n${plainDeptLines(ctx.meeting)}\n\nList every action item that is not marked accomplished, grouped by owner, with its department and deadline. Write it as a short, direct message ready to paste into chat — one line per item, no preamble.`,
  },
]

async function callAIAssistant(category: string, prompt: string): Promise<{ text: string; truncated: boolean }> {
  const { data, error } = await supabase.functions.invoke("ai-assistant", { body: { category, prompt } })
  if (error) throw new Error(error.message || "AI request failed")
  if (data?.error) throw new Error(data.error)
  return { text: data?.text || "", truncated: !!data?.truncated }
}

// ─── 3-WAY MERGE (co-working conflict resolution) ────────────────────────────
// When two people edit within the same sync window, the old code let the later
// save lose to the earlier one and then REPLACED the loser's screen with the
// winner's data — that is exactly how a freshly-typed action item disappeared.
// Instead of discarding, we merge: keep every change THIS device made since it
// last synced, and accept every change the OTHER device made to anything this
// device did not touch. Nobody's work is thrown away.
function jsonEq(a: any, b: any): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// If the local side changed a value since the shared base, keep the local edit;
// otherwise accept whatever is on the server now.
function pickLeaf<T>(base: T | undefined, local: T, remote: T): T {
  if (base === undefined) return local !== undefined ? local : remote
  return !jsonEq(local, base) ? local : remote
}

// Merge two id-keyed lists (departments, action items, hubs, messages, …)
// honouring adds, edits and deletes from BOTH sides.
function mergeById<T extends { id: string }>(
  base: T[] | undefined,
  local: T[] | undefined,
  remote: T[] | undefined,
  mergeItem: (b: T | undefined, l: T, r: T) => T
): T[] {
  const baseArr = base || [], localArr = local || [], remoteArr = remote || []
  const baseMap = new Map(baseArr.map(x => [x.id, x]))
  const localMap = new Map(localArr.map(x => [x.id, x]))
  const remoteMap = new Map(remoteArr.map(x => [x.id, x]))
  const order: string[] = []
  const seen = new Set<string>()
  for (const x of remoteArr) if (!seen.has(x.id)) { order.push(x.id); seen.add(x.id) }
  for (const x of localArr) if (!seen.has(x.id)) { order.push(x.id); seen.add(x.id) }
  const out: T[] = []
  for (const id of order) {
    const b = baseMap.get(id), l = localMap.get(id), r = remoteMap.get(id)
    if (l && r) { out.push(mergeItem(b, l, r)); continue }
    if (l && !r) {
      // Missing on server. If local left it untouched since base, the other
      // side deleted it → honour the delete. If local edited/added it, keep it.
      if (b && jsonEq(l, b)) continue
      out.push(l); continue
    }
    if (!l && r) {
      // Missing locally. If base had it and remote is unchanged, local deleted
      // it → honour. Otherwise remote added/edited it → keep.
      if (b && jsonEq(r, b)) continue
      out.push(r); continue
    }
  }
  return out
}

function mergeActionItem(b: ActionItem | undefined, l: ActionItem, r: ActionItem): ActionItem {
  return !jsonEq(l, b) ? l : r
}

function mergeDept(b: Dept | undefined, l: Dept, r: Dept): Dept {
  return {
    ...r,
    update:    pickLeaf(b?.update, l.update, r.update),
    sticker:   pickLeaf(b?.sticker, l.sticker, r.sticker),
    isLocked:  pickLeaf(b?.isLocked, l.isLocked, r.isLocked),
    lockPin:   pickLeaf(b?.lockPin, l.lockPin, r.lockPin),
    reported:  pickLeaf(b?.reported, l.reported, r.reported),
    updatedBy: pickLeaf(b?.updatedBy, l.updatedBy, r.updatedBy),
    // "expanded" is a per-person view preference — keep the local choice so the
    // server never yanks someone's panel open or closed under them.
    expanded:  l.expanded,
    actionItems: mergeById(b?.actionItems, l.actionItems, r.actionItems, mergeActionItem),
  }
}

function mergeHub(b: Hub | undefined, l: Hub, r: Hub): Hub {
  return {
    ...r,
    junior:         pickLeaf(b?.junior, l.junior, r.junior),
    senior:         pickLeaf(b?.senior, l.senior, r.senior),
    signedConsent:  pickLeaf(b?.signedConsent, l.signedConsent, r.signedConsent),
    missingConsent: pickLeaf(b?.missingConsent, l.missingConsent, r.missingConsent),
    newStudents:    pickLeaf(b?.newStudents, l.newStudents, r.newStudents),
  }
}

function mergeCommunity(b: Community | undefined, l: Community, r: Community): Community {
  return { ...r, hubs: mergeById(b?.hubs, l.hubs, r.hubs, mergeHub) }
}

function mergeMeeting(b: Meeting | undefined, l: Meeting, r: Meeting): Meeting {
  return {
    ...r,
    status:               pickLeaf(b?.status, l.status, r.status),
    date:                 pickLeaf(b?.date, l.date, r.date),
    weekNumber:           pickLeaf(b?.weekNumber, l.weekNumber, r.weekNumber),
    numbersLocked:        pickLeaf(b?.numbersLocked, l.numbersLocked, r.numbersLocked),
    deleted:              pickLeaf(b?.deleted, l.deleted, r.deleted),
    happySchoolsStudents: pickLeaf(b?.happySchoolsStudents, l.happySchoolsStudents, r.happySchoolsStudents),
    beatMathare:          pickLeaf(b?.beatMathare, l.beatMathare, r.beatMathare),
    beatKibera:           pickLeaf(b?.beatKibera, l.beatKibera, r.beatKibera),
    // Merged field-by-field so two people editing DIFFERENT G&C counters at the
    // same time never overwrite each other.
    gcCounters: {
      oneOnOnesParents:  pickLeaf(b?.gcCounters?.oneOnOnesParents,  l.gcCounters.oneOnOnesParents,  r.gcCounters.oneOnOnesParents),
      oneOnOnesChildren: pickLeaf(b?.gcCounters?.oneOnOnesChildren, l.gcCounters.oneOnOnesChildren, r.gcCounters.oneOnOnesChildren),
      groupTherapy:      pickLeaf(b?.gcCounters?.groupTherapy,      l.gcCounters.groupTherapy,      r.gcCounters.groupTherapy),
      familyTherapy:     pickLeaf(b?.gcCounters?.familyTherapy,     l.gcCounters.familyTherapy,     r.gcCounters.familyTherapy),
    },
    staffing:             pickLeaf(b?.staffing, l.staffing, r.staffing),
    departments:          mergeById(b?.departments, l.departments, r.departments, mergeDept),
    impactData:           mergeById(b?.impactData, l.impactData, r.impactData, mergeCommunity),
    // Chat and announcements are append-only from a person's view — union them
    // by id so no message is ever lost when two people post at the same time.
    chatMessages:  mergeById(b?.chatMessages, l.chatMessages, r.chatMessages, (bb, ll, rr) => !jsonEq(ll, bb) ? ll : rr),
    announcements: mergeById(b?.announcements, l.announcements, r.announcements, (bb, ll, rr) => !jsonEq(ll, bb) ? ll : rr),
    // Audit trail — union by id so no "who did what when" entry is ever lost.
    activityLog: mergeById(b?.activityLog, l.activityLog, r.activityLog, (bb, ll, rr) => !jsonEq(ll, bb) ? ll : rr),
  }
}

function mergeRoots(base: Root | null, local: Root, remote: Root): Root {
  const b = base || undefined
  // Keep the most recent "last edited by / at" stamp (ISO strings compare in
  // time order), so the Save History always shows the genuinely latest editor.
  const newer = (local.lastEditedAt || "") >= (remote.lastEditedAt || "") ? local : remote
  return {
    // activeMeetingId is which week YOU are looking at — keep your own so a
    // teammate switching weeks never drags your screen to a different log.
    activeMeetingId: local.activeMeetingId,
    settings: pickLeaf(b?.settings, local.settings, remote.settings),
    meetings: mergeById(b?.meetings, local.meetings, remote.meetings, mergeMeeting),
    lastEditedBy: newer.lastEditedBy,
    lastEditedAt: newer.lastEditedAt,
  }
}

function createMeeting(wk: number, defs: typeof DEFAULT_DEPTS, dateStr?: string): Meeting {
  return {
    id: uid(),
    weekNumber: wk,
    date: dateStr || new Date().toISOString().split("T")[0],
    status: "draft",
    impactData: DEFAULT_IMPACT.map(c => ({ ...c, id: uid(), hubs: c.hubs.map(h => ({ ...h, id: uid() })) })),
    departments: defs.map(d => ({ ...d, update: "", actionItems: [], expanded: true, reported: false, updatedBy: "", sticker: "pending", isLocked: false, lockPin: "" })),
    staffing: { entrants: [], exits: [], onLeave: [], mathareOffice: [] },
    announcements: [],
    createdAt: new Date().toISOString(),
    numbersLocked: false,
    gcCounters: { oneOnOnesParents: "", oneOnOnesChildren: "", groupTherapy: "", familyTherapy: "" },
    happySchoolsStudents: "",
    beatMathare: "",
    beatKibera: "",
    chatMessages: [],
    deleted: false,
    activityLog: [],
  }
}

// Friendly label for the Activity Log, derived from which part of a meeting a
// save touched. Returns null for changes we don't want to log (chat has its own
// attribution; the activity log itself must not log itself).
function activityLabel(u: Partial<Meeting>): string | null {
  const keys = Object.keys(u)
  if (keys.length === 1 && (keys[0] === "chatMessages" || keys[0] === "activityLog")) return null
  if ("numbersLocked" in u) return u.numbersLocked ? "locked the attendance numbers" : "unlocked the attendance numbers"
  if ("departments" in u) return "Departmental updates & action items"
  if ("impactData" in u) return "Hub attendance numbers"
  if ("announcements" in u) return "Announcements"
  if ("staffing" in u) return "Staffing log"
  if ("happySchoolsStudents" in u || "beatMathare" in u || "beatKibera" in u || "gcCounters" in u) return "Program counters"
  if ("chatMessages" in u) return null
  return "Workspace update"
}

function loadRoot(): Root {
  try {
    const r = localStorage.getItem(STORAGE_KEY)
    if (r) {
      const parsed = JSON.parse(r) as Root
      parsed.meetings = parsed.meetings.map(ensureMeetingFields)
      return parsed
    }
  } catch { /* sandbox may block localStorage */ }
  const initialMeeting = createMeeting(29, DEFAULT_DEPTS as any)
  return { meetings: [initialMeeting], activeMeetingId: initialMeeting.id, settings: { departments: DEFAULT_DEPTS as any } }
}

function ensureMeetingFields(m: Meeting): Meeting {
  const existingDeptsById = new Map((m.departments || []).map((d: Dept) => [d.id, d]))
  const departments = DEFAULT_DEPTS.map(def => {
    const existing = existingDeptsById.get(def.id)
    if (existing) return { ...existing, lockPin: existing.lockPin ?? "", isLocked: existing.isLocked ?? false }
    return { ...def, update: "", actionItems: [], expanded: true, reported: false, updatedBy: "", sticker: "pending", isLocked: false, lockPin: "" }
  })

  return {
    ...m,
    numbersLocked: m.numbersLocked ?? false,
    gcCounters: m.gcCounters ?? { oneOnOnesParents: "", oneOnOnesChildren: "", groupTherapy: "", familyTherapy: "" },
    happySchoolsStudents: (m as any).happySchoolsStudents ?? "",
    beatMathare: (m as any).beatMathare ?? "",
    beatKibera: (m as any).beatKibera ?? "",
    chatMessages: ((m as any).chatMessages ?? []).map((msg: ChatMessage) => ({ ...msg, heartedBy: msg.heartedBy ?? [] })),
    deleted: (m as any).deleted ?? false,
    activityLog: (m as any).activityLog ?? [],
    departments,
    impactData: (m.impactData || []).map((c: Community) => ({ ...c, hubs: (c.hubs || []).map((h: Hub) => ({ ...h })) })),
  }
}

function saveRoot(s: Root) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)) } catch { /* sandbox */ }
}

function loadSyncedVersion(): number {
  try { return parseInt(localStorage.getItem(VERSION_KEY) || "0", 10) || 0 } catch { return 0 }
}

function saveSyncedVersion(v: number) {
  try { localStorage.setItem(VERSION_KEY, String(v)) } catch { /* sandbox */ }
}

function sumHub(h: Hub) {
  const j = Math.max(0, parseInt(h.junior) || 0)
  const s = Math.max(0, parseInt(h.senior) || 0)
  const sc = Math.max(0, parseInt(h.signedConsent) || 0)
  const mc = Math.max(0, parseInt(h.missingConsent) || 0)
  const ns = Math.max(0, parseInt(h.newStudents) || 0)
  return { total: j + s, j, s, sc, mc, ns }
}

// ─── CSV EXPORT ─────────────────────────────────────────────────────────────
function exportMeetingToCSV(meeting: Meeting) {
  const csvRows: string[] = []
  csvRows.push(["Category", "Department / Region", "Hub / Detail", "Owner / Info", "Status / Total", "Extra Notes"].join(","))

  meeting.impactData.forEach(c => {
    c.hubs.forEach(h => {
      const s = sumHub(h)
      csvRows.push(["HUB Attendance", `"${c.name}"`, `"${h.name}"`, `"Junior: ${s.j} | Senior: ${s.s}"`, `"Total: ${s.total}"`, `"Signed: ${s.sc} | Missing: ${s.mc} | New: ${s.ns}"`].join(","))
    })
  })

  meeting.departments.forEach(d => {
    csvRows.push(["Department Narrative", `"${d.name}"`, `"Status Sticker: ${d.sticker || 'pending'}"`, `"${(htmlToPlain(d.update) || 'No update logged').replace(/"/g, '""')}"`, `"Locked: ${d.isLocked ? 'Yes' : 'No'}"`, ""].join(","))
    d.actionItems?.forEach(a => {
      csvRows.push(["Action Item", `"${d.name}"`, `"${(a.text || '').replace(/"/g, '""')}"`, `"Owner: ${(a.owner || 'Unassigned').replace(/"/g, '""')}"`, `"Status: ${a.status}"`, `"Deadline: ${a.deadline || 'None'}"`].join(","))
    })
  })

  const csvString = csvRows.join("\n")
  const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `ChezaCheza_MMM_Week_${meeting.weekNumber}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ─── UI COMPONENTS ─────────────────────────────────────────────────────────

function Section({ id, title, subtitle, icon, color, badge, expanded, onToggle, children }: {
  id?: string; title: string; subtitle?: string; icon: React.ReactNode; color: string; badge?: string; expanded: boolean; onToggle: () => void; children: React.ReactNode
}) {
  return (
    <div id={id} className="rounded-3xl overflow-hidden mb-7 bg-white" style={{ scrollMarginTop: 180, border: `3px solid ${B.indigo}`, boxShadow: `6px 6px 0 ${B.indigo}` }}>
      <button onClick={onToggle} className="w-full flex items-center gap-3 px-5 py-4 hover:brightness-105 transition-all text-left" style={{ backgroundColor: color, backgroundImage: PATTERN, borderBottom: expanded ? `3px solid ${B.indigo}` : "none" }}>
        <span className="flex items-center justify-center w-9 h-9 rounded-xl flex-none" style={{ background: "#fff", border: `2.5px solid ${B.indigo}` }}>{icon}</span>
        <span className="flex-1 min-w-0" style={{ ...([B.gold, B.goldLight, B.teal, B.green].includes(color) ? { color: B.indigo } : { color: "#fff" }) }}>
          <span className="block text-xl sm:text-2xl leading-none uppercase" style={{ ...FH, ...([B.gold, B.goldLight, B.teal, B.green].includes(color) ? {} : { textShadow: `2px 2px 0 ${B.indigo}` }) }}>{title}</span>
          {subtitle && <span className="block text-xs italic font-semibold mt-1" style={{ ...FB }}>{subtitle}</span>}
        </span>
        {badge != null && <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-white" style={{ ...FN, color: B.indigo, border: `2px solid ${B.indigo}` }}>{badge}</span>}
        <span className="w-8 h-8 rounded-full bg-white flex items-center justify-center flex-none" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name={expanded ? "up" : "down"} size={16} stroke={3} /></span>
      </button>
      {expanded && <div className="px-5 py-4 space-y-4 bg-white">{children}</div>}
    </div>
  )
}

// Messages that are warnings or "couldn't do that" notes, not successes.
const WARNING_TOAST_RE = /(cannot|can't|couldn't|incorrect|unavailable|nothing to|unlock it first|add the owner|didn't work|not sent)/i

// Routine "you typed something" confirmations. Instead of a pop-up on every
// keystroke, these just flash a small "Saved ✓" sign in the header.
const QUIET_TOAST_RE = /^(Attendance figures recorded|Consent log updated|New joiners count updated|Department report updated|Action item updated|Happy Schools counter updated|BEAT (Mathare|Kibera) updated|1:1s \((Parents|Children)\) counter updated|Group therapy counter updated|Family therapy counter updated|Locked\. Edits are paused for now|Open again\. Edit away|PIN saved and locked|New PIN saved and locked|PIN removed\. Open for everyone)\.?$/

function SuccessToast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onClose(), 2800)
    return () => clearTimeout(timer)
  }, [onClose, message])

  const isWarning = WARNING_TOAST_RE.test(message)
  const accent = isWarning ? B.gold : B.teal

  return (
    <div className="cc-pop fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-white px-4 py-3 rounded-2xl max-w-sm" style={{ border: `3px solid ${B.indigo}`, boxShadow: `5px 5px 0 ${B.indigo}` }} role="status" aria-live="polite">
      <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-none" style={{ background: accent, color: B.indigo, border: `2.5px solid ${B.indigo}` }}>
        <Ico name={isWarning ? "bulb" : "check"} size={18} stroke={2.8} />
      </div>
      <div className="min-w-0">
        <p className="text-base uppercase" style={{ ...FH, color: B.indigo }}>{isWarning ? "Heads up" : "Done"}</p>
        <p className="text-[11px] text-gray-600 font-medium" style={{ ...FB }}>{message}</p>
      </div>
      <button onClick={onClose} className="ml-1 text-gray-400 hover:text-gray-700" aria-label="Close"><Ico name="close" size={16} /></button>
    </div>
  )
}

// Animated number that counts up smoothly whenever its value changes.
function CountUp({ value, duration = 700 }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(value)
  const fromRef = useRef(value)
  const shownRef = useRef(value)
  useEffect(() => {
    const from = fromRef.current
    if (from === value) return
    let reduce = false
    try { reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches } catch { }
    if (reduce) { fromRef.current = value; shownRef.current = value; setShown(value); return }
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      const v = Math.round(from + (value - from) * eased)
      shownRef.current = v
      setShown(v)
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = value
    }
    raf = requestAnimationFrame(tick)
    // If interrupted, the next animation starts from what's on screen now.
    return () => { cancelAnimationFrame(raf); fromRef.current = shownRef.current }
  }, [value, duration])
  return <>{shown.toLocaleString()}</>
}

// Small brand-colour ring showing a share of the total (0–1).
function Ring({ fraction, color, size = 44 }: { fraction: number; color: string; size?: number }) {
  const stroke = 5
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const f = Math.max(0, Math.min(1, isFinite(fraction) ? fraction : 0))
  return (
    <svg width={size} height={size} className="block mx-auto" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color + "22"} strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - f)} transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: "stroke-dashoffset .8s ease-out" }} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={size * 0.26} fontWeight={700} fill={color} style={{ fontFamily: "'Noto Sans', sans-serif", fontWeight: 800 }}>{Math.round(f * 100)}%</text>
    </svg>
  )
}

// A button that asks "Sure?" on the first tap and only acts on the second.
function ConfirmButton({ onConfirm, className, style, children, confirmLabel = "Tap again to confirm", title }: {
  onConfirm: () => void; className?: string; style?: React.CSSProperties; children: React.ReactNode; confirmLabel?: string; title?: string
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      type="button"
      title={title}
      onClick={() => { if (armed) { setArmed(false); onConfirm() } else setArmed(true) }}
      className={className}
      style={armed ? { ...style, background: B.red, color: "white", borderColor: B.red } : style}
    >
      {armed ? confirmLabel : children}
    </button>
  )
}

// Six separate boxes for the login code, with paste and backspace support.
function OtpBoxes({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || "")
  function setAt(i: number, d: string) {
    const arr = digits.slice()
    arr[i] = d
    onChange(arr.join("").replace(/\D/g, "").slice(0, 6))
  }
  return (
    <div className="flex justify-between gap-2">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={el => { refs.current[i] = el }}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1}`}
          maxLength={6}
          disabled={disabled}
          autoFocus={i === 0}
          className="w-11 sm:w-12 text-2xl text-center rounded-2xl text-gray-900 focus:outline-none font-extrabold transition-all"
          style={{ border: `3px solid ${B.indigo}`, background: d ? "#E3F7F9" : "#fff", height: 56, ...FN }}
          value={d}
          onFocus={e => { e.target.select(); e.target.style.boxShadow = `4px 4px 0 ${B.teal}` }}
          onBlur={e => { e.target.style.boxShadow = "none" }}
          onChange={e => {
            const raw = e.target.value.replace(/\D/g, "")
            if (raw.length > 1) {
              // Pasted or autofilled the whole code.
              onChange(raw.slice(0, 6))
              refs.current[Math.min(5, raw.length - 1)]?.focus()
              return
            }
            setAt(i, raw)
            if (raw && i < 5) refs.current[i + 1]?.focus()
          }}
          onKeyDown={e => {
            if (e.key === "Backspace" && !digits[i] && i > 0) { refs.current[i - 1]?.focus(); setAt(i - 1, "") }
            if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus()
            if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus()
          }}
        />
      ))}
    </div>
  )
}

function GreetingScreen({ userName, onCheckIn }: {
  userName: string; onCheckIn: (moodId: string) => void
}) {
  const rawName = userName.split("@")[0].split(".")[0]
  const firstName = rawName.charAt(0).toUpperCase() + rawName.slice(1)
  const [selectedMood, setSelectedMood] = useState<string | null>(null)

  function handleContinue() {
    if (selectedMood) {
      try { sessionStorage.setItem(MOOD_KEY, selectedMood) } catch {}
      onCheckIn(selectedMood)
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-12 relative overflow-hidden" style={{ background: B.cream }}>
      <PortalBackdrop />
      <div className="cc-pop cc-login-card bg-white p-7 sm:p-10 rounded-3xl max-w-lg w-full text-center relative z-10 space-y-6" style={{ border: `3px solid ${B.indigo}`, boxShadow: `10px 10px 0 ${B.indigo}` }}>
        <div className="flex flex-col items-center gap-3">
          <img src={logoImg} alt="ChezaCheza Dance Foundation" className="h-8 sm:h-10 max-w-full w-auto object-contain" />
          <h1 className="leading-none uppercase mt-2" style={{ ...FH, color: B.indigo, fontSize: 54 }}>
            Hi {firstName}
          </h1>
          <p className="text-base font-semibold" style={{ ...FB, color: B.indigo }}>Where can we pick up from today?</p>
        </div>

        <div className="space-y-3">
          <p className="text-lg uppercase" style={{ ...FH, color: B.indigo }}>How are you feeling today</p>
          <div className="grid grid-cols-2 gap-4">
            {MOODS.map(mood => {
              const on = selectedMood === mood.id
              return (
                <button
                  key={mood.id}
                  type="button"
                  onClick={() => setSelectedMood(mood.id)}
                  aria-pressed={on}
                  className="cc-tile flex flex-col items-center gap-1.5 p-4 rounded-2xl"
                  style={{ border: `3px solid ${B.indigo}`, background: on ? mood.color : "#fff", boxShadow: on ? `5px 5px 0 ${B.indigo}` : `3px 3px 0 ${B.indigo}`, transform: on ? "rotate(-2deg) scale(1.04)" : undefined }}
                >
                  <span key={on ? "on" : "off"} className={`text-4xl ${on ? "cc-pop" : ""}`} style={{ display: "inline-block", transform: on ? "scale(1.25)" : undefined, transition: "transform .2s ease" }}>{mood.emoji}</span>
                  <span className="text-lg" style={{ ...FH, color: on ? "#fff" : B.indigo, textShadow: on ? `2px 2px 0 ${B.indigo}` : "none" }}>{mood.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={handleContinue}
          disabled={!selectedMood}
          className="cc-tile w-full rounded-full py-3.5 text-lg tracking-wide disabled:opacity-50 disabled:cursor-not-allowed"
          style={{ ...FH, background: selectedMood ? (MOODS.find(m => m.id === selectedMood)?.color || B.teal) : "#fff", color: selectedMood && [B.magenta, B.red, B.indigo].includes(MOODS.find(m => m.id === selectedMood)?.color || "") ? "#fff" : B.indigo, textShadow: selectedMood === "good" ? `2px 2px 0 ${B.indigo}` : "none", border: `3px solid ${B.indigo}`, boxShadow: `5px 5px 0 ${B.indigo}`, transition: "background .2s ease" }}
        >
          {selectedMood ? "Let's Get Started!" : "Pick a mood to continue"}
        </button>
      </div>
    </div>
  )
}

// Lookbook shapes shared by the sign-in and check-in screens (sun, zigzags,
// movement triangles, spiral). No colour strips.
// Safari says "Load failed" and Chrome "Failed to fetch" when the server can't be reached.
function friendlyAuthError(msg: string | undefined, fallback: string) {
  if (!msg) return fallback
  if (/load failed|failed to fetch|network|fetch/i.test(msg)) return "Can't reach the MMM server right now. Check your internet, wait a minute, then try again."
  return msg
}

function PortalBackdrop() {
  const I = B.indigo
  return (
    <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
      <svg className="cc-float absolute -top-24 -right-24 w-[230px] sm:-top-16 sm:-right-16 sm:w-[400px]" viewBox="0 0 300 300">
        <SunMark cx={160} cy={140} r={78} fill={B.gold} stroke={I} />
      </svg>
      <svg className="absolute top-10 left-4 w-40 sm:w-64" viewBox="0 0 260 40">
        <polyline points={zigzag(6, 32, 10, 24, 20)} fill="none" stroke={B.magenta} strokeWidth="7" strokeLinejoin="round" />
      </svg>
      <svg className="cc-float-slow absolute -bottom-6 -left-6 w-[200px] sm:w-[300px]" viewBox="0 0 300 200">
        <polygon points="10,196 80,70 150,196" fill={B.teal} stroke={I} strokeWidth="4" strokeLinejoin="round" />
        <polygon points="150,196 190,124 230,196" fill={B.green} stroke={I} strokeWidth="4" strokeLinejoin="round" />
      </svg>
      <svg className="absolute bottom-10 right-6 w-28 sm:w-36 hidden sm:block" viewBox="0 0 100 100" overflow="visible">
        <path d={spiralPath(50, 50, 3.2, 13)} fill="none" stroke={B.red} strokeWidth="5" strokeLinecap="round" />
      </svg>
      <svg className="absolute top-1/2 left-[6%] w-14 hidden lg:block" viewBox="0 0 40 60">
        <g fill={I}><rect x="2" y="0" width="7" height="60" rx="2" /><rect x="16" y="0" width="7" height="60" rx="2" /><rect x="30" y="0" width="7" height="60" rx="2" /></g>
      </svg>
    </div>
  )
}

function RichTextEditor({ value, onChange, disabled, placeholder, draftKey }: {
  value: string; onChange: (html: string) => void; disabled: boolean; placeholder: string; draftKey: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const isFocusedRef = useRef(false)
  const hasCheckedDraftRef = useRef(false)
  const [showColors, setShowColors] = useState(false)
  const [showHighlights, setShowHighlights] = useState(false)
  const [showFonts, setShowFonts] = useState(false)
  const [isDirty, setIsDirty] = useState(false)

  function saveDraft(html: string) {
    try { localStorage.setItem(`draft_${draftKey}`, html) } catch { /* sandbox */ }
  }
  function clearDraft() {
    try { localStorage.removeItem(`draft_${draftKey}`) } catch { /* sandbox */ }
  }

  useEffect(() => {
    if (!ref.current || isFocusedRef.current) return
    if (!hasCheckedDraftRef.current) {
      hasCheckedDraftRef.current = true
      let draft: string | null = null
      try { draft = localStorage.getItem(`draft_${draftKey}`) } catch { /* sandbox */ }
      if (draft && draft !== value) {
        ref.current.innerHTML = draft
        setIsDirty(true)
        return
      }
    }
    if (!isDirty && ref.current.innerHTML !== value) {
      ref.current.innerHTML = value || ""
    }
  }, [value, disabled])

  function exec(cmd: string, val?: string) {
    ref.current?.focus()
    document.execCommand(cmd, false, val)
    setIsDirty(true)
    if (ref.current) saveDraft(ref.current.innerHTML)
    setShowColors(false)
    setShowHighlights(false)
    setShowFonts(false)
  }

  function submit() {
    if (ref.current) onChange(ref.current.innerHTML)
    setIsDirty(false)
    clearDraft()
  }

  const btnBase = "px-2 py-1 rounded text-xs font-bold border border-gray-200 hover:bg-indigo-50 transition-colors"

  return (
    <div className="w-full">
      {!disabled && (
        <div className="flex items-center gap-1 mb-1.5 pb-1.5 border-b border-gray-100 flex-wrap">
          <button type="button" onMouseDown={e => { e.preventDefault(); exec("bold") }} className={btnBase} style={{ fontWeight: 800 }}>B</button>
          <button type="button" onMouseDown={e => { e.preventDefault(); exec("italic") }} className={btnBase} style={{ fontStyle: "italic" }}>I</button>
          <button type="button" onMouseDown={e => { e.preventDefault(); exec("underline") }} className={btnBase} style={{ textDecoration: "underline" }}>U</button>
          <button type="button" onMouseDown={e => { e.preventDefault(); exec("insertOrderedList") }} className={btnBase}>1.</button>
          <button type="button" onMouseDown={e => { e.preventDefault(); exec("insertUnorderedList") }} className={btnBase}>•</button>
          <div className="relative">
            <button type="button" onMouseDown={e => { e.preventDefault(); setShowFonts(!showFonts); setShowColors(false); setShowHighlights(false) }} className={btnBase}><span className="inline-flex items-center gap-1"><Ico name="font" size={13} /> Font</span></button>
            {showFonts && (
              <div className="absolute z-30 top-full left-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-xl p-1.5 flex flex-col gap-1 w-40">
                {NARRATION_FONTS.map(f => (
                  <button key={f.value} type="button" onMouseDown={e => { e.preventDefault(); exec("fontName", f.value) }} className="text-left px-2 py-1.5 rounded hover:bg-indigo-50 text-xs" style={{ fontFamily: f.value }}>{f.label}</button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" onMouseDown={e => { e.preventDefault(); setShowColors(!showColors); setShowHighlights(false); setShowFonts(false) }} className={btnBase}><span className="inline-flex items-center gap-1"><Ico name="palette" size={13} /> Color</span></button>
            {showColors && (
              <div className="absolute z-30 top-full left-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-xl p-2 flex gap-1 flex-wrap w-48">
                {TEXT_COLORS.map(c => (
                  <button key={c} type="button" onMouseDown={e => { e.preventDefault(); exec("foreColor", c) }} className="w-6 h-6 rounded border border-gray-200 hover:scale-110 transition-transform" style={{ background: c }} />
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" onMouseDown={e => { e.preventDefault(); setShowHighlights(!showHighlights); setShowColors(false); setShowFonts(false) }} className={btnBase}><span className="inline-flex items-center gap-1"><Ico name="marker" size={13} /> Highlight</span></button>
            {showHighlights && (
              <div className="absolute z-30 top-full left-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-xl p-2 flex gap-1 flex-wrap w-48">
                {HIGHLIGHT_COLORS.map(c => (
                  <button key={c} type="button" onMouseDown={e => { e.preventDefault(); exec("hiliteColor", c) }} className="w-6 h-6 rounded border border-gray-200 hover:scale-110 transition-transform" style={{ background: c }} />
                ))}
                <button type="button" onMouseDown={e => { e.preventDefault(); exec("hiliteColor", "transparent") }} className="w-6 h-6 rounded border border-gray-300 hover:scale-110 transition-transform flex items-center justify-center text-[9px] text-gray-500 bg-white">off</button>
              </div>
            )}
          </div>
        </div>
      )}
      <div
        ref={ref}
        contentEditable={!disabled}
        onInput={() => { setIsDirty(true); if (ref.current) saveDraft(ref.current.innerHTML) }}
        onFocus={() => { isFocusedRef.current = true }}
        onBlur={() => { isFocusedRef.current = false }}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        className={`w-full text-sm border rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${disabled ? "bg-[#FBF8F6]" : "bg-white"} min-h-[120px] rich-text-edit`}
        style={{ borderColor: "#d1d5db", ...FB }}
      />
      {!disabled && (
        <div className="flex items-center justify-between mt-2">
          <span className="text-[11px] font-medium" style={{ color: isDirty ? "#b45309" : "#9ca3af" }}>
            {isDirty ? "⚠ Unsubmitted draft, teammates won't see this yet" : "✓ Saved"}
          </span>
          <button
            type="button"
            onClick={submit}
            disabled={!isDirty}
            className="text-xs font-bold px-4 py-1.5 rounded-lg transition-all"
            style={isDirty
              ? { background: B.magenta, color: "white", cursor: "pointer" }
              : { background: "#D6EEF5", color: "#2f5e69", cursor: "default" }
            }
          >
            {isDirty ? "Submit Update" : "✓ Submitted"}
          </button>
        </div>
      )}
    </div>
  )
}

function LockModal({ deptName, lockPin, isLocked, onClose, onUnlock, onSetPin, onLock }: {
  deptName: string; lockPin: string; isLocked: boolean; onClose: () => void; onUnlock: () => void; onSetPin: (pin: string) => void; onLock: () => void
}) {
  type Mode = "unlock" | "setpin" | "removepin" | "changepin" | "confirmlock"
  const initialMode: Mode = !lockPin ? "setpin" : isLocked ? "unlock" : "confirmlock"
  const [pin, setPin] = useState("")
  const [mode, setMode] = useState<Mode>(initialMode)
  const [confirmPin, setConfirmPin] = useState("")
  const [newPin, setNewPin] = useState("")
  const [error, setError] = useState("")
  const [shakeKey, setShakeKey] = useState(0)

  // Calm version: a wrong PIN shows a soft hint line only (no shaking window).
  function fail(msg: string) { setError(msg); setShakeKey(0) }
  function switchMode(m: Mode) { setMode(m); setError(""); setPin(""); setConfirmPin(""); setNewPin("") }

  // Unlocking opens by itself as soon as the right PIN is typed.
  useEffect(() => {
    if (mode === "unlock" && lockPin && pin === lockPin) { onUnlock(); onClose() }
  }, [mode, pin, lockPin])

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (mode === "confirmlock") { onLock(); onClose(); return }
    if (mode === "unlock") {
      if (pin === lockPin) { onUnlock(); onClose() }
      else fail("Not that one. Try again, or ask your team lead for the PIN.")
    } else if (mode === "setpin") {
      if (pin.length < 3) { fail("Use 3 or more digits."); return }
      if (pin !== confirmPin) { fail("The two PINs are different. Type them again."); return }
      onSetPin(pin); onClose()
    } else if (mode === "removepin") {
      if (pin === lockPin) { onSetPin(""); onClose() }
      else fail("Not that one, so the PIN stays. Try again.")
    } else if (mode === "changepin") {
      if (pin !== lockPin) { fail("The current PIN is not that one. Try again."); return }
      if (newPin.length < 3) { fail("Use 3 or more digits for the new PIN."); return }
      if (newPin !== confirmPin) { fail("The two new PINs are different. Type them again."); return }
      onSetPin(newPin); onClose()
    }
  }

  const pinInputCls = "w-full text-lg border-2 rounded-xl px-4 py-2.5 text-center font-bold tracking-[0.4em] focus:outline-none transition-colors"
  const pinInputStyle: React.CSSProperties = { borderColor: "#e4e2f4", ...FN }
  const focusOn = (e: React.FocusEvent<HTMLInputElement>) => { e.target.style.borderColor = B.teal }
  const focusOff = (e: React.FocusEvent<HTMLInputElement>) => { e.target.style.borderColor = "#e4e2f4" }

  const heading =
    mode === "confirmlock" ? "Lock for now?" :
    mode === "unlock" ? "Type the PIN to edit" :
    mode === "setpin" ? "Choose a PIN" :
    mode === "changepin" ? "Change the PIN" : "Remove the PIN"

  const primaryLabel =
    mode === "confirmlock" ? "Lock" :
    mode === "unlock" ? "Unlock" :
    mode === "setpin" ? "Save & lock" :
    mode === "changepin" ? "Save new PIN" : "Remove PIN"

  return (
    <div className="cc-calm-in">
      <form key={shakeKey} onSubmit={handleSubmit} className="rounded-2xl max-w-md w-full" style={{ background: B.cream, border: `2px solid ${B.indigo}33` }} aria-label={`${heading}: ${deptName}`}>
        <div className="p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-none" style={{ background: "#fff", color: B.indigo, border: `2px solid ${B.indigo}33` }}>
              <Ico name={mode === "unlock" ? "unlock" : mode === "confirmlock" ? "lock" : "key"} size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-base leading-tight" style={{ ...FH, color: B.indigo }}>{heading}</h3>
              <p className="text-xs text-gray-500 truncate" style={{ ...FB }}>{deptName}</p>
            </div>
            <button type="button" onClick={onClose} className="cc-no-tap p-1 rounded-lg text-gray-400 hover:text-gray-700" aria-label="Close"><Ico name="close" size={16} /></button>
          </div>

          {mode === "confirmlock" && (
            <p className="text-xs text-gray-600 leading-relaxed" style={{ ...FB }}>
              Edits pause for the team until someone types the PIN. Everything already written stays as it is.
            </p>
          )}
          {mode === "setpin" && (
            <p className="text-xs text-gray-600 leading-relaxed" style={{ ...FB }}>
              A short number you'll remember (3 or more digits). Share it with your team lead.
            </p>
          )}
          {mode === "unlock" && <p className="text-xs text-gray-500" style={{ ...FB }}>It opens by itself once the PIN is right.</p>}
          {mode === "removepin" && <p className="text-xs text-gray-500" style={{ ...FB }}>Enter the current PIN to remove the lock completely.</p>}
          {mode === "changepin" && <p className="text-xs text-gray-500" style={{ ...FB }}>Enter the current PIN, then choose a new one.</p>}

          {mode !== "confirmlock" && (
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              placeholder={mode === "changepin" ? "Current PIN" : "PIN"}
              aria-label={mode === "changepin" ? "Current PIN" : "PIN"}
              className={pinInputCls}
              style={pinInputStyle}
              onFocus={focusOn}
              onBlur={focusOff}
              value={pin}
              onChange={e => { setPin(e.target.value); setError("") }}
            />
          )}
          {mode === "changepin" && (
            <input
              type="password"
              inputMode="numeric"
              placeholder="New PIN"
              aria-label="New PIN"
              className={pinInputCls}
              style={pinInputStyle}
              onFocus={focusOn}
              onBlur={focusOff}
              value={newPin}
              onChange={e => { setNewPin(e.target.value); setError("") }}
            />
          )}
          {(mode === "setpin" || mode === "changepin") && (
            <input
              type="password"
              inputMode="numeric"
              placeholder={mode === "changepin" ? "Confirm new PIN" : "Confirm PIN"}
              aria-label="Confirm PIN"
              className={pinInputCls}
              style={pinInputStyle}
              onFocus={focusOn}
              onBlur={focusOff}
              value={confirmPin}
              onChange={e => { setConfirmPin(e.target.value); setError("") }}
            />
          )}

          {error && <p className="text-xs font-semibold" style={{ color: B.indigo, ...FB }} role="status">{error}</p>}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="flex-1 bg-white hover:bg-gray-50 text-gray-700 font-bold py-2 rounded-xl text-xs uppercase tracking-wider transition-colors" style={{ border: `2px solid ${B.indigo}33` }}>Not now</button>
            <button type="submit" className="cc-plain flex-1 text-white font-bold py-2 rounded-xl text-xs uppercase tracking-wider transition-all hover:brightness-110" style={{ background: B.indigo }}>
              {primaryLabel}
            </button>
          </div>

          {lockPin && (mode === "unlock" || mode === "confirmlock") && (
            <div className="flex items-center justify-center gap-3 text-[11px] font-medium text-gray-400">
              <button type="button" onClick={() => switchMode("changepin")} className="hover:text-gray-700 underline-offset-2 hover:underline">Change PIN</button>
              <span>·</span>
              <button type="button" onClick={() => switchMode("removepin")} className="hover:text-gray-700 underline-offset-2 hover:underline">Remove PIN</button>
            </div>
          )}
          {lockPin && (mode === "removepin" || mode === "changepin") && (
            <button type="button" onClick={() => switchMode(initialMode)} className="w-full text-[11px] text-gray-400 hover:text-gray-700 font-medium">
              ← Back
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

function RegionNumbersBlock({ community, onChange, numbersLocked, triggerToast }: {
  community: Community; onChange: (c: Community) => void; numbersLocked: boolean; triggerToast: (m: string) => void
}) {
  const total = community.hubs.reduce((acc, h) => acc + sumHub(h).total, 0)

  function updateHub(hubId: string, field: keyof Hub, value: string) {
    onChange({ ...community, hubs: community.hubs.map(h => h.id !== hubId ? h : { ...h, [field]: value }) })
  }

  return (
    <div className="rounded-xl border overflow-hidden bg-white shadow-sm" style={{ borderColor: community.color + "33" }}>
      <div className="px-4 py-2.5 flex items-center justify-between" style={{ background: community.color + "12" }}>
        <span className="font-bold text-sm tracking-wide" style={{ ...FH, color: community.color }}>Hub Attendance Numbers<span className="sm:hidden block text-[10px] font-semibold italic" style={{ ...FB, color: "#6b6790" }}>Swipe the table for more columns</span></span>
        <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border" style={{ color: community.color, borderColor: community.color + "33", ...FM }}>Total: {total}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: community.color + "08" }}>
              {["Hub / Venue", "Junior", "Senior", "Total", "Signed Consent", "Missing Consent", "New Students"].map((h, i) => (
                <th key={i} className={`px-3 py-2 text-left font-bold uppercase tracking-wider whitespace-nowrap ${i === 0 ? "sticky left-0 z-10" : ""}`} style={{ color: community.color + "dd", ...FB, ...(i === 0 ? { background: "#fff" } : {}) }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {community.hubs.map((hub, idx) => {
              const s = sumHub(hub)
              const inputCls = "w-16 text-xs rounded px-2 py-1 border border-gray-300 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-100 disabled:text-gray-400"
              return (
                <tr key={hub.id} style={{ background: idx % 2 === 0 ? "#fff" : "#fafaf9" }}>
                  <td className="px-3 py-2 font-bold text-gray-800 sticky left-0 z-10 whitespace-nowrap" style={{ ...FB, background: idx % 2 === 0 ? "#fff" : "#fafaf9", boxShadow: "2px 0 0 #433D7B22" }}>{hub.name}</td>
                  <td className="px-3 py-2"><input type="number" min="0" disabled={numbersLocked} className={inputCls} style={{ ...FB }} value={hub.junior} onChange={e => { updateHub(hub.id, "junior", e.target.value); triggerToast("Attendance figures recorded.") }} /></td>
                  <td className="px-3 py-2"><input type="number" min="0" disabled={numbersLocked} className={inputCls} style={{ ...FB }} value={hub.senior} onChange={e => { updateHub(hub.id, "senior", e.target.value); triggerToast("Attendance figures recorded.") }} /></td>
                  <td className="px-3 py-2 font-bold text-center text-gray-900">{s.total}</td>
                  <td className="px-3 py-2"><input type="number" min="0" disabled={numbersLocked} className={inputCls} style={{ ...FB }} value={hub.signedConsent} onChange={e => { updateHub(hub.id, "signedConsent", e.target.value); triggerToast("Consent log updated.") }} /></td>
                  <td className="px-3 py-2"><input type="number" min="0" disabled={numbersLocked} className={inputCls} style={{ ...FB }} value={hub.missingConsent} onChange={e => { updateHub(hub.id, "missingConsent", e.target.value); triggerToast("Consent log updated.") }} /></td>
                  <td className="px-3 py-2"><input type="number" min="0" disabled={numbersLocked} className={inputCls} style={{ ...FB }} value={hub.newStudents} onChange={e => { updateHub(hub.id, "newStudents", e.target.value); triggerToast("New joiners count updated.") }} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ImpactSection({ impactData, numbersLocked }: {
  impactData: Community[]; numbersLocked: boolean
}) {
  let grandTotal = 0, grandJunior = 0, grandSenior = 0, grandSC = 0, grandMC = 0, grandNS = 0
  impactData.forEach(c => {
    c.hubs.forEach(h => {
      const s = sumHub(h)
      grandTotal += s.total; grandJunior += s.j; grandSenior += s.s
      grandSC += s.sc; grandMC += s.mc; grandNS += s.ns
    })
  })

  const tiles = [
    { label: "Junior",          value: grandJunior, color: B.indigo },
    { label: "Senior",          value: grandSenior, color: B.indigo },
    { label: "Signed Consent",  value: grandSC,      color: B.green },
    { label: "Missing Consent", value: grandMC,      color: B.red },
    { label: "New Joiners",     value: grandNS,      color: B.gold },
  ]

  return (
    <div className="rounded-2xl overflow-hidden shadow-md mb-5 bg-white">
      <div className="px-5 py-3.5 text-white" style={{ background: B.magenta }}>
        <div className="flex items-center gap-3">
          <img src={heartIcon} className="w-5 h-5 object-contain" alt="" />
          <span className="flex-1 font-bold text-sm uppercase tracking-wider" style={{ ...FH }}>Total Community Numbers Reached</span>
        </div>
      </div>
      <div className="bg-white px-5 py-5 space-y-4">
        <div className={`flex items-center justify-between rounded-xl p-2.5 border text-xs ${numbersLocked ? "bg-amber-50 border-amber-300" : "bg-emerald-50 border-emerald-200"}`}>
          <span className="font-bold flex items-center gap-2" style={{ ...FB, color: numbersLocked ? B.gold : B.green }}>
            <span className="inline-flex items-center gap-1.5"><Ico name={numbersLocked ? "lock" : "unlock"} size={14} />{numbersLocked ? "Attendance numbers are LOCKED. Editing disabled" : "Attendance numbers are editable"}</span>
          </span>
        </div>
        <div className="text-center pb-3 border-b border-gray-100">
          <p className="text-[11px] font-extrabold uppercase tracking-widest text-gray-400" style={{ ...FB }}>Registered Participants Across All Regions</p>
          <h2 className="text-5xl mt-2" style={{ ...FH, color: B.text }}><CountUp value={grandTotal} /></h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {tiles.map(t => (
            <div key={t.label} className="rounded-xl p-3 border text-center" style={{ background: t.color + "10", borderColor: t.color + "33" }}>
              <div className="text-2xl font-bold" style={{ ...FH, color: t.color }}><CountUp value={t.value} /></div>
              <div className="text-[10px] font-bold uppercase tracking-wider mt-1" style={{ ...FB, color: t.color + "dd" }}>{t.label}</div>
            </div>
          ))}
        </div>
        <p className="text-[10px] text-gray-400 text-center font-medium" style={{ ...FB }}>Each region's own numbers are entered inside that region's card under Departmental Updates above.</p>
      </div>
    </div>
  )
}

function MainCounterSection({ meeting, impactData }: {
  meeting: Meeting; impactData: Community[]
}) {
  const communityTotal = impactData.reduce((acc, c) => acc + c.hubs.reduce((h, hub) => h + sumHub(hub).total, 0), 0)
  const happyTotal = Math.max(0, parseInt(meeting.happySchoolsStudents) || 0)
  const beatTotal = (Math.max(0, parseInt(meeting.beatMathare) || 0)) + (Math.max(0, parseInt(meeting.beatKibera) || 0))
  const gcTotal =
    (Math.max(0, parseInt(meeting.gcCounters.oneOnOnesParents) || 0)) +
    (Math.max(0, parseInt(meeting.gcCounters.oneOnOnesChildren) || 0)) +
    (Math.max(0, parseInt(meeting.gcCounters.groupTherapy) || 0)) +
    (Math.max(0, parseInt(meeting.gcCounters.familyTherapy) || 0))
  const grandTotal = communityTotal + happyTotal + beatTotal + gcTotal

  const segments = [
    { label: "Community HUB Attendance", value: communityTotal, color: B.magenta, ink: "#FFFFFF", icon: "👥" },
    { label: "Happy Schools Students",    value: happyTotal,    color: B.gold,    ink: "#433D7B", icon: "⭐" },
    { label: "The BEAT Students",         value: beatTotal,     color: B.teal,    ink: "#433D7B", icon: "🏆" },
    { label: "G&C / Safeguarding Reach",  value: gcTotal,       color: B.green,   ink: "#433D7B", icon: "🛡️" },
  ]

  return (
    <div id="sec-numbers" className="rounded-3xl overflow-hidden mb-6 bg-white" style={{ scrollMarginTop: 180, border: `3px solid ${B.indigo}`, boxShadow: `6px 6px 0 ${B.indigo}` }}>
      <div className="px-5 py-4 text-white flex items-center gap-3" style={{ backgroundColor: B.indigo, backgroundImage: PATTERN, borderBottom: `3px solid ${B.indigo}` }}>
        <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-none" style={{ background: "#fff", color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name="chart" size={18} /></span>
        <span className="flex-1 text-xl sm:text-2xl leading-none uppercase" style={{ ...FH, textShadow: `2px 2px 0 ${B.magenta}` }}>Total Impact Numbers</span>
      </div>
      <div className="bg-white px-5 py-6 space-y-5">
        <div className="relative text-center pb-4" style={{ borderBottom: `2px dashed ${B.indigo}33` }}>
          <p className="text-base uppercase" style={{ ...FH, color: B.indigo }}>People reached this week</p>
          <h2 className="leading-none mt-1" style={{ ...FH, color: B.indigo, fontSize: "clamp(56px, 9vw, 88px)" }}><CountUp value={grandTotal} /></h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {segments.map(seg => (
            <div key={seg.label} className="cc-tile rounded-2xl p-4 text-center" style={{ backgroundColor: seg.color, backgroundImage: PATTERN, color: seg.ink, border: `3px solid ${B.indigo}`, boxShadow: `4px 4px 0 ${B.indigo}` }}>
              <Ring fraction={grandTotal > 0 ? seg.value / grandTotal : 0} color={seg.ink} size={50} />
              <div className="text-4xl leading-none mt-2" style={{ ...FH, ...(seg.ink === "#FFFFFF" ? { textShadow: `2px 2px 0 ${B.indigo}` } : {}) }}><CountUp value={seg.value} /></div>
              <div className="text-[11px] font-extrabold uppercase tracking-wide mt-2 leading-tight" style={{ ...FB }}>{seg.label}</div>
            </div>
          ))}
        </div>
        <p className="text-xs italic font-semibold text-center" style={{ ...FB, color: B.indigo }}>Adds itself up from the Community HUBs, Happy Schools, The BEAT and Guidance & Counseling entries.</p>
      </div>
    </div>
  )
}

const AVATAR_COLORS = [B.indigo, B.teal, B.magenta, B.red, B.green, B.gold]
function avatarColorFor(email: string): string {
  let hash = 0
  for (let i = 0; i < email.length; i++) hash = (hash * 31 + email.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}
function initialsFor(email: string): string {
  const name = (email || "").split("@")[0].split(".")[0]
  return name.slice(0, 2).toUpperCase() || "?"
}
function Avatar({ email, size = 28 }: { email: string; size?: number }) {
  return (
    <div
      className="rounded-full flex items-center justify-center text-white font-bold flex-none"
      style={{ width: size, height: size, background: avatarColorFor(email), fontSize: size * 0.4, ...FH }}
      title={email}
    >
      {initialsFor(email)}
    </div>
  )
}

function TeamChatSection({ messages, onChange, currentUser, triggerToast }: {
  messages: ChatMessage[]; onChange: (msgs: ChatMessage[]) => void; currentUser: string; triggerToast: (m: string) => void
}) {
  const [exp, setExp] = useState(true)
  const [text, setText] = useState("")
  const scrollRef = useRef<HTMLDivElement>(null)
  const people = usePeople()

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages])

  // @Kelvin (picked from the list) or an old-style @kelvin@chezachezadance.org.
  function extractMentions(t: string): string[] {
    return mentionEmails(t, people)
  }

  async function send() {
    if (!text.trim()) return
    const mentioned = extractMentions(text)
    const msg: ChatMessage = { id: uid(), sender: currentUser, text: text.trim(), timestamp: new Date().toISOString(), mentionedEmails: mentioned, heartedBy: [] }
    onChange([...messages, msg])
    setText("")
    if (mentioned.length === 0) {
      triggerToast("Message posted to team chat.")
      return
    }
    const pingNames = mentioned.map(e => nameFor(people, e)).join(", ")
    triggerToast(`Pinging ${pingNames}...`)
    const alerted = await sendAlerts(mentioned.map(email => ({
      to: email, kind: "mention", world: "chat",
      title: `${firstNameOf(currentUser)} mentioned you in Team Chat`,
      body: text.trim(),
    })))
    const results = await Promise.all(mentioned.map(email => sendFlashCardEmail({
      to: email,
      subject: `ChezaCheza MMM: You were mentioned by ${currentUser}`,
      heading: `${currentUser} mentioned you`,
      body: `"${text.trim()}"`,
      footer: "Open the MMM workspace to see the full conversation.",
      accentColor: B.indigo,
    })))
    if (results.every(r => r)) {
      triggerToast(`Pinged ${pingNames} by email.`)
    } else if (alerted) {
      triggerToast(`Pinged ${pingNames} in MMM.`)
    } else {
      const subject = encodeURIComponent(`ChezaCheza MMM: You were mentioned by ${currentUser}`)
      const body = encodeURIComponent(`${currentUser} mentioned you in the workspace chat:\n\n"${text.trim()}"\n\nOpen the MMM workspace to see the full conversation.`)
      window.location.href = `mailto:${mentioned.join(",")}?subject=${subject}&body=${body}`
      triggerToast("Automated send unavailable for some pings. Opening Gmail instead.")
    }
  }

  function formatTime(ts: string) {
    try { return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) } catch { return "" }
  }

  function toggleHeart(msgId: string) {
    onChange(messages.map(m => {
      if (m.id !== msgId) return m
      const hearted = m.heartedBy.includes(currentUser)
      return { ...m, heartedBy: hearted ? m.heartedBy.filter(e => e !== currentUser) : [...m.heartedBy, currentUser] }
    }))
  }

  function deleteMessage(msgId: string) {
    onChange(messages.filter(m => m.id !== msgId))
    triggerToast("Message deleted.")
  }

  const rawName = currentUser.split("@")[0].split(".")[0]
  const firstName = rawName.charAt(0).toUpperCase() + rawName.slice(1)

  return (
    <Section id="sec-chat" title="Team Chat & Pings" icon={<img src={mouthIcon} className="w-5 h-5 object-contain" alt="" />} color={B.indigo} badge={`${messages.length} messages`} expanded={exp} onToggle={() => setExp(!exp)}>
      <div className="bg-white rounded-xl p-2.5 mb-3 text-[11px] text-indigo-700 font-medium flex items-center gap-2 border border-indigo-100" style={{ ...FB }}>
        <Ico name="bulb" size={15} /> Type @ and pick a name to ping them.
      </div>
      <div ref={scrollRef} className="space-y-2 max-h-72 overflow-y-auto bg-white rounded-xl p-3 border border-gray-200">
        {messages.length === 0 ? (
          <p className="text-center text-xs text-gray-400 py-6" style={{ ...FB }}>No messages yet. Say hi to the team, {firstName}!</p>
        ) : messages.map(msg => {
          const senderDisplay = nameFor(people, msg.sender)
          const isMe = msg.sender === currentUser
          const renderedText = highlightMentions(escapeHtml(msg.text), people)
          const hearted = msg.heartedBy.includes(currentUser)
          return (
            <div key={msg.id} className={`flex items-end gap-2 ${isMe ? "flex-row-reverse" : "flex-row"}`}>
              <Avatar email={msg.sender} size={26} />
              <div className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                <div className={`max-w-[85%] rounded-xl px-3 py-2 text-xs ${isMe ? "bg-indigo-700 text-white" : "bg-gray-50 border border-gray-200 text-gray-900"}`} style={{ ...FB }}>
                  {!isMe && <div className="text-[10px] font-bold text-indigo-600 mb-0.5">{senderDisplay}</div>}
                  <div dangerouslySetInnerHTML={{ __html: renderedText }} />
                  <div className={`text-[9px] mt-1 ${isMe ? "text-indigo-300" : "text-gray-400"}`}>{formatTime(msg.timestamp)}{msg.mentionedEmails.length > 0 && " · pinged"}</div>
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  <button onClick={() => toggleHeart(msg.id)} className="flex items-center gap-1 px-1.5 py-0.5 rounded-full hover:bg-rose-50 transition-all">
                    <img src={heartIcon} className="w-3.5 h-3.5 object-contain transition-transform" style={{ opacity: hearted ? 1 : 0.35, transform: hearted ? "scale(1.15)" : "scale(1)" }} alt="heart" />
                    {msg.heartedBy.length > 0 && <span className="text-[9px] font-bold text-rose-500">{msg.heartedBy.length}</span>}
                  </button>
                  {isMe && (
                    <button onClick={() => deleteMessage(msg.id)} className="text-gray-300 hover:text-red-500 px-1 py-0.5 rounded-full hover:bg-red-50 transition-all text-[11px]" title="Delete message"><Ico name="trash" size={13} /></button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <MentionComposer value={text} onChange={setText} onSend={send} placeholder="Message... type @ to ping" />
    </Section>
  )
}

function AISummaryPanel({ meeting, root, currentUser, onClose }: { meeting: Meeting; root: Root; currentUser: string; onClose: () => void }) {
  const [activeKey, setActiveKey] = useState("weekly")
  const [response, setResponse] = useState("")
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  // Only the two summaries the team uses: weekly and monthly, for one department or all.
  const visibleCategories = AI_CATEGORIES.filter(c => c.key === "weekly" || c.key === "monthly")
  const [deptId, setDeptId] = useState("all")
  const [copied, setCopied] = useState(false)
  // Follow-up chat: questions and answers about the same records, each answer with its own Copy icon.
  const [chat, setChat] = useState<{ q: string; a: string; err?: boolean }[]>([])
  const [question, setQuestion] = useState("")
  const [asking, setAsking] = useState(false)
  const [copiedIdx, setCopiedIdx] = useState(-1)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const people = usePeople()
  const who = (v: string) => (v && v.includes("@") ? nameFor(people, v) : v)
  const activeCat = visibleCategories.find(c => c.key === activeKey) || visibleCategories[0]
  const inMonthMeetings = meetingsInSameMonth(root.meetings, meeting.date)
  const monthLabel = new Date(meeting.date + "T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" })

  async function generate() {
    setLoading(true); setResponse(""); setError(""); setTruncated(false); setCopied(false)
    try {
      const today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10) // Nairobi date
      const prompt = activeCat.buildPrompt({ meeting, meetings: inMonthMeetings, monthLabel, currentUser, deptId, who, today })
      const { text, truncated: wasTruncated } = await callAIAssistant(activeCat.key, prompt)
      // Tidy any stray formatting marks so the text reads cleanly and pastes well.
      setResponse(text.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim()); setTruncated(wasTruncated)
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  async function ask(q?: string) {
    const text = (q ?? question).trim()
    if (!text || asking) return
    setQuestion(""); setAsking(true)
    const history = chat.filter(c => !c.err)
    setChat(c => [...c, { q: text, a: "" }])
    try {
      const today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
      const prompt = aiChatPrompt({ meeting, meetings: inMonthMeetings, monthLabel, currentUser, deptId, who, today }, activeCat.key, response, history, text)
      const { text: ans } = await callAIAssistant("chat", prompt)
      const clean = ans.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim() || "No answer came back. Please try again."
      setChat(c => c.map((m, i) => (i === c.length - 1 ? { ...m, a: clean } : m)))
    } catch (err: any) {
      setChat(c => c.map((m, i) => (i === c.length - 1 ? { ...m, a: err?.message || "Something went wrong. Please try again.", err: true } : m)))
    } finally {
      setAsking(false)
    }
  }
  function copyText(text: string, idx: number) {
    navigator.clipboard?.writeText(text).then(() => { setCopiedIdx(idx); setTimeout(() => setCopiedIdx(-1), 1500) }, () => {})
  }
  useEffect(() => { chatEndRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }) }, [chat.length, asking])

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = prevOverflow }
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="cc-panel rounded-3xl overflow-hidden bg-white max-w-lg w-full my-8 flex flex-col max-h-[85vh]" onClick={e => e.stopPropagation()}>
      <div className="w-full flex items-center gap-3 px-5 py-3.5 text-left text-white flex-none" style={{ background: B.red }}>
        <span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: B.gold, color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name="spark" size={18} /></span>
        <span className="flex-1 text-2xl leading-none uppercase" style={{ ...FH, textShadow: `2px 2px 0 ${B.indigo}` }}>AI Assistant</span>
        {response && !loading && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/25">Ready</span>}
        <button onClick={onClose} className="w-8 h-8 rounded-full bg-white flex items-center justify-center" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }} aria-label="Close"><Ico name="close" size={15} stroke={3} /></button>
      </div>

      {(
        <div className="px-5 py-4 space-y-4 bg-white overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            {visibleCategories.map(cat => (
              <button
                key={cat.key}
                onClick={() => { setActiveKey(cat.key); setResponse(""); setError(""); setChat([]) }}
                className="text-xs font-bold px-3.5 py-1.5 rounded-full border transition-all"
                style={activeKey === cat.key ? { background: cat.color, color: "white", borderColor: cat.color } : { background: "white", color: "#555", borderColor: "#e0dff5" }}
              >
                <span className="inline-flex items-center gap-1.5"><Ico name={cat.key === "monthly" ? "calendar" : "clock"} size={14} />{cat.label.replace(/^[^A-Za-z]+/, "")}</span>
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs font-bold" style={{ color: B.indigo }}>
            Department
            <select
              value={deptId}
              onChange={e => { setDeptId(e.target.value); setResponse(""); setError(""); setChat([]) }}
              className="flex-1 min-w-0 text-sm font-semibold rounded-xl px-3 py-2 bg-white"
              style={{ border: `2px solid ${B.indigo}`, color: B.indigo }}
            >
              <option value="all">All departments</option>
              {meeting.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>

          <p className="text-[11px] text-gray-500 italic -mt-1">
            {activeCat.tagline}{activeCat.key === "monthly" ? ` (combining ${inMonthMeetings.length} week${inMonthMeetings.length === 1 ? "" : "s"} from ${monthLabel})` : ""}
          </p>

          <div className="flex items-center gap-3">
            <button
              onClick={generate}
              disabled={loading}
              className="text-xs font-bold px-5 py-2.5 rounded-xl text-white flex items-center gap-2 transition-all disabled:opacity-60"
              style={{ background: loading ? activeCat.color + "88" : activeCat.color }}
            >
              {loading ? <span className="inline-flex items-center gap-1.5"><span className="animate-spin inline-flex"><Ico name="refresh" size={14} /></span> Thinking…</span> : <span className="inline-flex items-center gap-1.5"><Ico name="spark" size={14} /> Generate</span>}
            </button>
            {response && !loading && (
              <button onClick={generate} className="text-xs underline" style={{ color: activeCat.color }}>Regenerate</button>
            )}
            {response && !loading && (
              <button
                onClick={() => { navigator.clipboard?.writeText(response).then(() => setCopied(true), () => setCopied(false)) }}
                className="text-xs font-bold px-3 py-1.5 rounded-full ml-auto inline-flex items-center gap-1.5"
                style={{ border: `2px solid ${B.indigo}`, color: B.indigo, background: copied ? B.goldLight : "white" }}
                aria-label="Copy summary"
              >
                <Ico name={copied ? "check" : "copy"} size={14} />{copied ? "Copied" : "Copy"}
              </button>
            )}
          </div>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 font-medium">{error}</div>
          )}

          {(response || loading) && (
            <div className="rounded-xl p-4 text-sm leading-relaxed border bg-white whitespace-pre-wrap space-y-1" style={{ borderColor: activeCat.color + "30", color: "#1a2340", ...FB }}>
              {response
                ? response.split("\n").map((line, i) => /^[A-Z][A-Z &/,'-]{2,}:?$/.test(line.trim())
                    ? <div key={i} className="font-extrabold tracking-wide text-xs mt-3 first:mt-0" style={{ color: activeCat.color === B.gold ? B.indigo : activeCat.color }}>{line.trim().replace(/:$/, "")}</div>
                    : line.trim() ? <div key={i}>{line}</div> : null)
                : <span className="text-gray-400 italic text-xs">Writing…</span>}
            </div>
          )}
          {truncated && !loading && (
            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 font-medium">Response was cut short for length. Click Regenerate for a tighter version, or ask again to continue.</div>
          )}

          <div className="rounded-2xl p-3 space-y-2.5" style={{ background: B.cream, border: `2px solid ${B.indigo}` }}>
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide" style={{ color: B.indigo }}><Ico name="chat" size={15} /> Ask about {activeCat.key === "monthly" ? monthLabel : `Week ${meeting.weekNumber}`}</div>
            {chat.length === 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(deptId === "all"
                  ? ["Which departments need help most?", "What is overdue, and who owns it?", "Draft a thank-you message to the team"]
                  : ["What is still open here?", "What should we discuss in the meeting?", "Draft a short update for the team"]
                ).map(s => (
                  <button key={s} onClick={() => ask(s)} disabled={asking} className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white disabled:opacity-60" style={{ border: `1.5px solid ${B.indigo}`, color: B.indigo }}>{s}</button>
                ))}
              </div>
            )}
            {chat.map((m, i) => (
              <div key={i} className="space-y-1.5">
                <div className="ml-8 rounded-2xl rounded-br-md px-3 py-2 text-sm text-white" style={{ background: B.indigo, ...FB }}>{m.q}</div>
                <div className={`mr-4 rounded-2xl rounded-bl-md px-3 py-2 text-sm bg-white whitespace-pre-wrap ${m.err ? "text-red-700" : ""}`} style={{ border: "1.5px solid #e0dff5", color: m.err ? undefined : "#1a2340", ...FB }}>
                  {m.a
                    ? <>
                        {m.a.split("\n").filter(l => l.trim()).map((l, j) => <div key={j}>{l}</div>)}
                        {!m.err && (
                          <button onClick={() => copyText(m.a, i)} className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold" style={{ color: B.indigo }} aria-label="Copy answer">
                            <Ico name={copiedIdx === i ? "check" : "copy"} size={13} />{copiedIdx === i ? "Copied" : "Copy"}
                          </button>
                        )}
                      </>
                    : <span className="text-gray-400 italic text-xs">Thinking…</span>}
                </div>
              </div>
            ))}
            <div ref={chatEndRef} />
            <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); ask() }}>
              <input
                value={question}
                onChange={e => setQuestion(e.target.value)}
                placeholder="Type a question…"
                maxLength={500}
                className="flex-1 min-w-0 rounded-xl px-3 py-2 bg-white"
                style={{ border: `2px solid ${B.indigo}`, color: "#1a2340", fontSize: 16 }}
              />
              <button type="submit" disabled={asking || !question.trim()} className="w-10 h-10 rounded-xl flex items-center justify-center text-white flex-none disabled:opacity-50" style={{ background: B.teal, border: `2px solid ${B.indigo}` }} aria-label="Send question">
                <Ico name="send" size={17} />
              </button>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}

function DepartmentSection({ departments, onChange, onViewChange, currentUser, triggerToast, meeting, onCounterChange, impactData, onImpactChange }: {
  departments: Dept[]; onChange: (d: Dept[]) => void; onViewChange: (d: Dept[]) => void; currentUser: string; triggerToast: (m: string) => void; meeting: Meeting; onCounterChange: (u: Partial<Meeting>) => void; impactData: Community[]; onImpactChange: (c: Community[]) => void
}) {
  const [exp, setExp] = useState(true)
  const [lockModalDept, setLockModalDept] = useState<Dept | null>(null)
  // Photos & videos for the meeting (own table, never app_state).
  const media = useMeetingMedia(supabase, meeting.id)
  const [present, setPresent] = useState<{ deptId?: string; mediaId?: string } | null>(null)
  const presentDepts: PresentDept[] = departments.map(d => {
    const rn = REGION_COMMUNITY_MAP[d.id]
    const cm = rn ? impactData.find(c => c.name === rn) : null
    return { id: d.id, name: d.name, color: cm ? cm.color : (DEPT_COLORS[d.id] || B.indigo), updateHtml: d.update || "" }
  })
  const slides = present ? buildSlides(presentDepts, media) : []
  const presentStart = present ? Math.max(0, slides.findIndex(sl => present.mediaId ? (sl.type === "media" && sl.item.id === present.mediaId) : present.deptId ? sl.dept.id === present.deptId : true)) : 0
  // Per-department Undo/Redo history. It lives on THIS device only (a personal
  // "take that back" safety net), but an undo/redo still saves and syncs like
  // any normal edit, so teammates end up seeing the corrected version too.
  const [histories, setHistories] = useState<Record<string, { undo: Dept[]; redo: Dept[] }>>({})
  const lastSnapRef = useRef<Record<string, number>>({})
  const skipHistSaveRef = useRef(false)

  // Persist Undo/Redo history on THIS device so it survives page reloads and
  // stays usable (kept per week log, in this browser only — never synced).
  useEffect(() => {
    let loaded: Record<string, { undo: Dept[]; redo: Dept[] }> = {}
    try { const raw = localStorage.getItem(`undohist_${meeting.id}`); loaded = raw ? JSON.parse(raw) : {} } catch { loaded = {} }
    skipHistSaveRef.current = true
    setHistories(loaded)
    lastSnapRef.current = {}
  }, [meeting.id])
  useEffect(() => {
    if (skipHistSaveRef.current) { skipHistSaveRef.current = false; return }
    try { localStorage.setItem(`undohist_${meeting.id}`, JSON.stringify(histories)) } catch { /* quota/sandbox — in-memory history still works */ }
  }, [histories, meeting.id])

  // Snapshot a department's state onto its undo stack right BEFORE a change.
  // Rapid edits within ~1.2s (e.g. typing) collapse into a single undo step so
  // Undo doesn't rewind one character at a time.
  function snapshot(deptId: string) {
    const now = Date.now()
    const last = lastSnapRef.current[deptId] || 0
    lastSnapRef.current[deptId] = now
    if (now - last < 1200) return
    const cur = departments.find(d => d.id === deptId)
    if (!cur) return
    setHistories(h => {
      const entry = h[deptId] || { undo: [], redo: [] }
      return { ...h, [deptId]: { undo: [...entry.undo, cur].slice(-25), redo: [] } }
    })
  }

  function undoDept(deptId: string) {
    const dept = departments.find(d => d.id === deptId)
    if (dept?.isLocked) { setLockModalDept(dept); return }
    const entry = histories[deptId]
    if (!entry || entry.undo.length === 0) { triggerToast("Nothing to undo yet. Make a change here and Undo will bring it back."); return }
    const prev = entry.undo[entry.undo.length - 1]
    const cur = departments.find(d => d.id === deptId)
    lastSnapRef.current[deptId] = 0
    // Undo brings back the WORDS and action items only: it never changes the
    // lock, the PIN or whether the card is open.
    onChange(departments.map(d => d.id === deptId ? { ...prev, isLocked: d.isLocked, lockPin: d.lockPin, expanded: d.expanded, updatedBy: currentUser } : d))
    setHistories(h => {
      const e = h[deptId] || { undo: [], redo: [] }
      return { ...h, [deptId]: { undo: e.undo.slice(0, -1), redo: cur ? [...e.redo, cur] : e.redo } }
    })
    triggerToast("Undid the last change in this department.")
  }

  function redoDept(deptId: string) {
    const dept = departments.find(d => d.id === deptId)
    if (dept?.isLocked) { setLockModalDept(dept); return }
    const entry = histories[deptId]
    if (!entry || entry.redo.length === 0) { triggerToast("Nothing to redo. Redo becomes available right after you Undo something."); return }
    const next = entry.redo[entry.redo.length - 1]
    const cur = departments.find(d => d.id === deptId)
    lastSnapRef.current[deptId] = 0
    onChange(departments.map(d => d.id === deptId ? { ...next, isLocked: d.isLocked, lockPin: d.lockPin, expanded: d.expanded, updatedBy: currentUser } : d))
    setHistories(h => {
      const e = h[deptId] || { undo: [], redo: [] }
      return { ...h, [deptId]: { undo: cur ? [...e.undo, cur] : e.undo, redo: e.redo.slice(0, -1) } }
    })
    triggerToast("Redid the change in this department.")
  }

  function updateDept(id: string, updates: Partial<Dept>) {
    // Don't clutter Undo history with pure view toggles (expand/collapse).
    // Opening or closing a card is just viewing: it is not an edit, so it is not
    // logged, not stamped with your name and shows no "updated" message.
    const isViewOnly = Object.keys(updates).length === 1 && "expanded" in updates
    if (isViewOnly) {
      onViewChange(departments.map(d => d.id === id ? { ...d, ...updates } : d))
      return
    }
    snapshot(id)
    onChange(departments.map(d => d.id === id ? { ...d, ...updates, updatedBy: currentUser } : d))
    triggerToast("Department report updated.")
  }

  function addActionItem(deptId: string) {
    snapshot(deptId)
    const newItem: ActionItem = { id: uid(), text: "", owner: currentUser, deadline: "", status: "pending", department: deptId, weekId: "" }
    onChange(departments.map(d => d.id === deptId ? { ...d, actionItems: [...(d.actionItems || []), newItem] } : d))
    triggerToast("Action item added.")
  }

  function updateActionItem(deptId: string, itemId: string, updates: Partial<ActionItem>) {
    snapshot(deptId)
    onChange(departments.map(d => d.id !== deptId ? d : { ...d, actionItems: d.actionItems.map(a => a.id === itemId ? { ...a, ...updates } : a) }))
    triggerToast("Action item updated.")
  }

  function deleteActionItem(deptId: string, itemId: string) {
    snapshot(deptId)
    onChange(departments.map(d => d.id !== deptId ? d : { ...d, actionItems: d.actionItems.filter(a => a.id !== itemId) }))
    triggerToast("Action item removed.")
  }

  async function notifyOwner(item: ActionItem, deptName: string) {
    const email = item.owner.trim()
    if (!email.includes("@")) {
      triggerToast("Pick an owner first, then tap the bell to ping them.")
      return
    }
    triggerToast("Sending ping...")
    const alerted = await sendAlerts([{
      to: email, kind: "action", world: "departments",
      title: `New action item in ${deptName}`,
      body: `${item.text || "(untitled)"}${item.deadline ? ` · due ${item.deadline}` : ""}`,
    }])
    const sent = await sendFlashCardEmail({
      to: email,
      subject: `ChezaCheza MMM: Action item assigned to you in ${deptName}`,
      heading: `New action item in ${deptName}`,
      body: `Task: ${item.text || "(untitled)"}\nDeadline: ${item.deadline || "Not set"}`,
      footer: "Open the MMM workspace for full details.",
      accentColor: B.magenta,
    })
    if (sent) {
      triggerToast(`Pinged ${firstNameOf(email)} by email.`)
    } else if (alerted) {
      triggerToast(`Pinged ${firstNameOf(email)} in MMM.`)
    } else {
      const subject = encodeURIComponent(`ChezaCheza MMM: Action item assigned to you in ${deptName}`)
      const body = encodeURIComponent(`You've been assigned an action item in ${deptName}.\n\nTask: ${item.text || "(untitled)"}\nDeadline: ${item.deadline || "Not set"}\n\nOpen the MMM workspace for full details.`)
      window.location.href = `mailto:${email}?subject=${subject}&body=${body}`
      triggerToast("Automated send unavailable. Opening Gmail instead.")
    }
  }

  // Every lock or unlock now goes through one calm window that says what will
  // happen, instead of locking instantly on a single tap.
  function handleLockToggle(dept: Dept) {
    // A department that already has a PIN locks in one tap, with no question
    // box. Change PIN / Remove PIN stay in the small PIN box shown when unlocking.
    if (!dept.isLocked && dept.lockPin) {
      setLockModalDept(null)
      updateDept(dept.id, { isLocked: true })
      triggerToast("Locked. Edits are paused for now.")
      return
    }
    // Tapping the lock again closes the PIN box.
    setLockModalDept(cur => cur?.id === dept.id ? null : dept)
  }

  function handleLockNow() {
    if (lockModalDept) {
      updateDept(lockModalDept.id, { isLocked: true })
      triggerToast("Locked. Edits are paused for now.")
    }
  }

  function handleSetPin(pin: string) {
    if (lockModalDept) {
      if (pin === "") {
        updateDept(lockModalDept.id, { isLocked: false, lockPin: "" })
        triggerToast("PIN removed. Open for everyone.")
      } else {
        updateDept(lockModalDept.id, { isLocked: true, lockPin: pin })
        triggerToast(lockModalDept.lockPin ? "New PIN saved and locked." : "PIN saved and locked.")
      }
    }
  }

  function handleUnlock() {
    if (lockModalDept) {
      updateDept(lockModalDept.id, { isLocked: false })
      triggerToast("Open again. Edit away.")
    }
  }

  const anyCollapsed = departments.some(d => d.expanded === false)

  // The Present button now sits in the Departments banner; it sends this event.
  const startPresent = () => {
    if (!media.available) { triggerToast("Present isn't ready yet. Try again in a moment."); return }
    if (buildSlides(presentDepts, media).length) setPresent({}); else triggerToast("Nothing to present yet: add an update, photo or video first.")
  }
  const startPresentRef = useRef(startPresent)
  startPresentRef.current = startPresent
  useEffect(() => {
    const h = () => startPresentRef.current()
    window.addEventListener("mmm-present", h)
    return () => window.removeEventListener("mmm-present", h)
  }, [])

  return (
    <Section id="sec-departments" title="Departmental Updates & Action Items" icon={<img src={sunIcon} className="w-5 h-5 object-contain" alt="" />} color={B.indigo} expanded={exp} onToggle={() => setExp(!exp)}>
      {present && slides.length > 0 && (
        <PresentMode slides={slides} store={media} start={presentStart} weekLabel={`Week ${meeting.weekNumber} MMM`} onClose={() => setPresent(null)} sb={supabase} currentUser={currentUser} />
      )}
      <div className="flex justify-end gap-2 flex-wrap">
        <button
          onClick={() => onViewChange(departments.map(d => ({ ...d, expanded: anyCollapsed })))}
          className="text-xs font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg border border-indigo-200 transition-all hover:scale-105 mb-1"
        >
          <span className="inline-flex items-center gap-1.5"><Ico name={anyCollapsed ? "down" : "up"} size={14} stroke={3} />{anyCollapsed ? "Expand All" : "Collapse All"}</span>
        </button>
      </div>
      <div className="space-y-6">
        {departments.map(dept => {
          const currentSticker = SC[dept.sticker || "pending"]
          const regionName = REGION_COMMUNITY_MAP[dept.id]
          const community = regionName ? impactData.find(c => c.name === regionName) || null : null
          const accentColor = community ? community.color : (DEPT_COLORS[dept.id] || B.indigo)
          const isExpanded = dept.expanded !== false
          const hist = histories[dept.id] || { undo: [], redo: [] }
          const hasUndo = hist.undo.length > 0 && !dept.isLocked
          const hasRedo = hist.redo.length > 0 && !dept.isLocked

          return (
            <React.Fragment key={dept.id}>
            <div id={`dept-${dept.id}`} className="scroll-mt-36 sm:scroll-mt-48 border rounded-2xl p-4 bg-white shadow-sm space-y-3 transition-all hover:shadow-md hover:-translate-y-0.5" style={{ borderColor: "#e5e7eb", borderLeftWidth: 4, borderLeftColor: accentColor, borderRightWidth: 4, borderRightColor: accentColor }}>
              <div className={`w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${isExpanded ? "border-b border-gray-100 pb-3" : ""}`}>
                <button
                  type="button"
                  onClick={() => updateDept(dept.id, { expanded: !isExpanded })}
                  className="flex-1 flex items-center gap-2 text-left min-w-0"
                >
                  <span className="text-gray-400 text-xs flex-none">{isExpanded ? "▼" : "▶"}</span>
                  {DEPT_ILLUSTRATED_ICONS[dept.id] ? <img src={DEPT_ILLUSTRATED_ICONS[dept.id]} className="w-5 h-5 object-contain flex-none" alt="" /> : <span className="text-lg flex-none">{dept.iconKey}</span>}
                  <span className="font-extrabold text-indigo-950 text-base truncate" style={{ ...FH }}>{dept.name}</span>
                  {dept.isLocked && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 flex-none" style={{ background: B.indigo + "12", color: B.indigo }}><Ico name="lock" size={11} stroke={2.5} /> Read only</span>}
                  {dept.lockPin && !dept.isLocked && <span className="flex-none" style={{ color: "#8a86ad" }} title="Has a PIN"><Ico name="shield" size={13} /></span>}
                  {!isExpanded && (
                    <span className="hidden md:inline text-[11px] text-gray-400 font-medium truncate" style={{ ...FB }}>
                      · {dept.actionItems?.length || 0} action{(dept.actionItems?.length || 0) === 1 ? "" : "s"}{dept.updatedBy ? ` · last updated by ${firstNameOf(dept.updatedBy)}` : ""}
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-2 flex-none">
                  <div className="flex items-center gap-1 mr-0.5">
                    <button
                      type="button"
                      onClick={() => undoDept(dept.id)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-bold transition-all hover:scale-105 hover:brightness-95"
                      style={{ borderColor: hasUndo ? B.indigo : "#d1d5db", color: hasUndo ? B.indigo : "#9ca3af", background: hasUndo ? B.indigo + "10" : "#fff" }}
                      title="Undo the last change in this department"
                    ><Ico name="undo" size={14} /><span className="hidden sm:inline">Undo</span></button>
                    <button
                      type="button"
                      onClick={() => redoDept(dept.id)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-bold transition-all hover:scale-105 hover:brightness-95"
                      style={{ borderColor: hasRedo ? B.indigo : "#d1d5db", color: hasRedo ? B.indigo : "#9ca3af", background: hasRedo ? B.indigo + "10" : "#fff" }}
                      title="Redo the change you just undid"
                    ><Ico name="redo" size={14} /><span className="hidden sm:inline">Redo</span></button>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-1 rounded-lg border flex items-center gap-1" style={{ background: currentSticker.bg, borderColor: currentSticker.border, color: currentSticker.text }}>
                    <Emo e={currentSticker.icon} size={13} /> {currentSticker.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleLockToggle(dept)}
                    className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-400 hover:text-gray-700 transition-all hover:scale-110"
                    title={dept.isLocked ? "Type the PIN to edit" : dept.lockPin ? "Lock now" : "Choose a PIN to lock"}
                    aria-expanded={lockModalDept?.id === dept.id}
                  >
                    {dept.isLocked ? <span style={{ color: B.indigo }}><Ico name="lock" size={18} /></span> : <Ico name="unlock" size={18} />}
                  </button>
                </div>
              </div>

              {lockModalDept?.id === dept.id && (
                <LockModal
                  key={`${dept.id}-${dept.isLocked}`}
                  deptName={dept.name}
                  lockPin={dept.lockPin}
                  isLocked={dept.isLocked}
                  onClose={() => setLockModalDept(null)}
                  onUnlock={handleUnlock}
                  onSetPin={handleSetPin}
                  onLock={handleLockNow}
                />
              )}
              {isExpanded && dept.isLocked && lockModalDept?.id !== dept.id && (
                <button type="button" onClick={() => setLockModalDept(dept)} className="cc-no-tap w-full text-left text-xs font-medium flex items-center gap-2 px-3 py-2 rounded-xl" style={{ background: B.indigo + "0a", color: "#5b5688", ...FB }}>
                  <Ico name="lock" size={13} /> Read only for now. <span className="font-bold underline underline-offset-2" style={{ color: B.indigo }}>Type the PIN to edit</span>
                </button>
              )}
              {isExpanded && (
              <>
              {dept.id === "happy" && (
                <div className="flex items-center gap-3 p-3 rounded-xl border" style={{ background: "rgba(236, 72, 153, 0.08)", borderColor: "rgba(236, 72, 153, 0.3)" }}>
                  <span style={{ color: B.magenta }}><Ico name="star" size={26} /></span>
                  <div className="flex-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#9d174d" }}>Total Students Reached</span>
                    <div className="text-2xl font-bold" style={{ ...FH, color: B.magenta }}>{Math.max(0, parseInt(meeting.happySchoolsStudents) || 0)}</div>
                  </div>
                  <input type="number" min="0" disabled={dept.isLocked} className="w-24 text-sm border-2 rounded-lg px-3 py-2 font-bold focus:outline-none" style={{ borderColor: "rgba(236, 72, 153, 0.3)" }} value={meeting.happySchoolsStudents} onChange={e => { onCounterChange({ happySchoolsStudents: e.target.value }); triggerToast("Happy Schools counter updated.") }} />
                </div>
              )}
              {dept.id === "beat" && (
                <div className="flex items-center gap-3 p-3 rounded-xl border" style={{ background: "rgba(34, 197, 94, 0.08)", borderColor: "rgba(34, 197, 94, 0.3)" }}>
                  <span style={{ color: B.green }}><Ico name="trophy" size={26} /></span>
                  <div className="flex-1 grid grid-cols-3 gap-2 items-center">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#15803d" }}>Total BEAT</span>
                      <div className="text-xl font-bold" style={{ ...FH, color: B.green }}>{(Math.max(0, parseInt(meeting.beatMathare) || 0)) + (Math.max(0, parseInt(meeting.beatKibera) || 0))}</div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-gray-500">Mathare</span>
                      <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.beatMathare} onChange={e => { onCounterChange({ beatMathare: e.target.value }); triggerToast("BEAT Mathare updated.") }} />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-gray-500">Kibera</span>
                      <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.beatKibera} onChange={e => { onCounterChange({ beatKibera: e.target.value }); triggerToast("BEAT Kibera updated.") }} />
                    </div>
                  </div>
                </div>
              )}
              {dept.id === "gc" && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-xl border" style={{ background: "rgba(56, 189, 248, 0.08)", borderColor: "rgba(56, 189, 248, 0.3)" }}>
                  <div className="text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#0369a1" }}>1:1s: Parents</span>
                    <div className="text-xl font-bold mb-1" style={{ ...FH, color: B.teal }}>{Math.max(0, parseInt(meeting.gcCounters.oneOnOnesParents) || 0)}</div>
                    <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.gcCounters.oneOnOnesParents} onChange={e => { onCounterChange({ gcCounters: { ...meeting.gcCounters, oneOnOnesParents: e.target.value } }); triggerToast("1:1s (Parents) counter updated.") }} />
                  </div>
                  <div className="text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#0369a1" }}>1:1s: Children</span>
                    <div className="text-xl font-bold mb-1" style={{ ...FH, color: B.teal }}>{Math.max(0, parseInt(meeting.gcCounters.oneOnOnesChildren) || 0)}</div>
                    <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.gcCounters.oneOnOnesChildren} onChange={e => { onCounterChange({ gcCounters: { ...meeting.gcCounters, oneOnOnesChildren: e.target.value } }); triggerToast("1:1s (Children) counter updated.") }} />
                  </div>
                  <div className="text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#0369a1" }}>Group Therapy</span>
                    <div className="text-xl font-bold mb-1" style={{ ...FH, color: B.teal }}>{Math.max(0, parseInt(meeting.gcCounters.groupTherapy) || 0)}</div>
                    <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.gcCounters.groupTherapy} onChange={e => { onCounterChange({ gcCounters: { ...meeting.gcCounters, groupTherapy: e.target.value } }); triggerToast("Group therapy counter updated.") }} />
                  </div>
                  <div className="text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider" style={{ ...FB, color: "#0369a1" }}>Family Therapy</span>
                    <div className="text-xl font-bold mb-1" style={{ ...FH, color: B.teal }}>{Math.max(0, parseInt(meeting.gcCounters.familyTherapy) || 0)}</div>
                    <input type="number" min="0" disabled={dept.isLocked} className="w-full text-xs border rounded px-2 py-1 font-bold focus:outline-none" value={meeting.gcCounters.familyTherapy} onChange={e => { onCounterChange({ gcCounters: { ...meeting.gcCounters, familyTherapy: e.target.value } }); triggerToast("Family therapy counter updated.") }} />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Weekly Operational Update / Narrative</label>
                <RichTextEditor
                  value={dept.update}
                  onChange={html => updateDept(dept.id, { update: html })}
                  disabled={dept.isLocked}
                  draftKey={`${meeting.id}_${dept.id}`}
                  placeholder="Type department update here... Use the toolbar above for Bold, Italic, Numbered Lists, Colors, and Highlight."
                />
              </div>

              <DeptMedia
                sb={supabase}
                store={media}
                meetingId={meeting.id}
                deptId={dept.id}
                deptName={dept.name}
                currentUser={currentUser}
                locked={dept.isLocked}
                accent={accentColor}
                onPresent={mediaId => {
                  if (!mediaId && !buildSlides(presentDepts, media).some(sl => sl.dept.id === dept.id)) { triggerToast(`Nothing to present for ${dept.name} yet: add an update, photo or video first.`); return }
                  setPresent({ deptId: dept.id, mediaId })
                }}
                toast={triggerToast}
              />

              {community && (
                <RegionNumbersBlock
                  community={community}
                  onChange={updated => onImpactChange(impactData.map(c => c.id === updated.id ? updated : c))}
                  numbersLocked={meeting.numbersLocked}
                  triggerToast={triggerToast}
                />
              )}

              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-indigo-900 uppercase tracking-wider">Department Action Items ({dept.actionItems?.length || 0})</span>
                  {!dept.isLocked && (
                    <button onClick={() => addActionItem(dept.id)} className="text-xs text-teal-700 hover:text-teal-900 font-bold flex items-center gap-1 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200 transition-all hover:scale-105">
                      <span className="inline-flex items-center gap-1"><Ico name="plus" size={14} stroke={3} /> Add Action Item</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {dept.actionItems?.map(item => {
                    const st = SC[item.status]
                    return (
                      <div key={item.id} className="p-2.5 bg-gray-50 border border-gray-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center gap-2 text-xs">
                        <input disabled={dept.isLocked} className="w-full sm:w-auto sm:flex-1 min-w-0 text-xs border border-gray-300 rounded px-2 py-1 font-medium bg-white focus:outline-none" placeholder="Action item task description..." value={item.text} onChange={e => updateActionItem(dept.id, item.id, { text: e.target.value })} />
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                          <PersonPicker disabled={dept.isLocked} value={item.owner} onChange={owner => updateActionItem(dept.id, item.id, { owner })} />
                          <button type="button" disabled={dept.isLocked} onClick={() => notifyOwner(item, dept.name)} className="text-gray-400 hover:text-blue-600 p-1 disabled:opacity-40 disabled:hover:text-gray-400 transition-all hover:scale-125" title="Ping the owner: bell, phone alert and email">🔔</button>
                          <input disabled={dept.isLocked} type="date" className="flex-none w-[170px] min-w-[170px] sm:w-32 sm:min-w-0 text-xs border border-gray-300 rounded px-2 py-1 bg-white focus:outline-none" value={item.deadline} onChange={e => updateActionItem(dept.id, item.id, { deadline: e.target.value })} />
                          <select disabled={dept.isLocked} className="flex-none text-xs border rounded px-2 py-1 font-bold bg-white" style={{ color: st.text, borderColor: st.border }} value={item.status} onChange={e => updateActionItem(dept.id, item.id, { status: e.target.value })}>
                            <option value="pending">🕒 Pending</option>
                            <option value="hazard">⚠️ At Risk</option>
                            <option value="accomplished">✅ Accomplished</option>
                            <option value="protected">🛡️ Protected</option>
                          </select>
                          {!dept.isLocked && <button onClick={() => deleteActionItem(dept.id, item.id)} className="text-gray-400 hover:text-red-600 p-1"><Ico name="trash" size={16} /></button>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              </>
              )}
            </div>
            {dept.id === "comm-lead" && (
              <ImpactSection impactData={impactData} numbersLocked={meeting.numbersLocked} />
            )}
            </React.Fragment>
          )
        })}
      </div>

    </Section>
  )
}

function StaffingSection({ staffing, onChange, triggerToast }: {
  staffing: Staffing; onChange: (s: Staffing) => void; triggerToast: (m: string) => void
}) {
  const [exp, setExp] = useState(true)
  const [entrantInput, setEntrantInput] = useState("")
  const [exitInput, setExitInput] = useState("")
  const [leaveName, setLeaveName] = useState("")
  const [leaveStart, setLeaveStart] = useState("")
  const [leaveEnd, setLeaveEnd] = useState("")

  function addEntrant() {
    if (!entrantInput.trim()) return
    onChange({ ...staffing, entrants: [...staffing.entrants, entrantInput.trim()] })
    setEntrantInput("")
    triggerToast("Staff entrant recorded.")
  }

  function addExit() {
    if (!exitInput.trim()) return
    onChange({ ...staffing, exits: [...staffing.exits, exitInput.trim()] })
    setExitInput("")
    triggerToast("Staff exit recorded.")
  }

  function addLeave() {
    if (!leaveName.trim()) return
    const entry = { id: uid(), name: leaveName.trim(), startDate: leaveStart, endDate: leaveEnd }
    onChange({ ...staffing, onLeave: [...staffing.onLeave, entry] })
    setLeaveName(""); setLeaveStart(""); setLeaveEnd("")
    triggerToast("Leave log added.")
  }

  return (
    <Section id="sec-staffing" title="Staffing & Presence Log" icon={<img src={fistIcon} className="w-5 h-5 object-contain" alt="" />} color={B.teal} expanded={exp} onToggle={() => setExp(!exp)}>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-3.5 bg-white border border-emerald-200 rounded-xl space-y-2">
          <h4 className="font-bold text-emerald-900 uppercase flex items-center gap-1.5" style={{ ...FB }}><Ico name="userplus" size={16} /> New Joining Entrants</h4>
          <div className="flex gap-1.5">
            <input className="flex-1 border rounded p-1.5 bg-white text-xs" placeholder="Staff Name" value={entrantInput} onChange={e => setEntrantInput(e.target.value)} />
            <button onClick={addEntrant} className="bg-emerald-700 text-white font-bold px-2.5 rounded text-xs">Add</button>
          </div>
          <ul className="space-y-1 pt-1">
            {staffing.entrants.map((name, i) => (
              <li key={i} className="flex justify-between items-center bg-gray-50 p-1.5 rounded border border-emerald-100">
                <span>{name}</span>
                <button onClick={() => onChange({ ...staffing, entrants: staffing.entrants.filter((_, idx) => idx !== i) })} className="text-gray-400 hover:text-red-600"><Ico name="close" size={15} stroke={3} /></button>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-3.5 bg-white border border-rose-200 rounded-xl space-y-2">
          <h4 className="font-bold text-rose-900 uppercase flex items-center gap-1.5" style={{ ...FB }}><Ico name="userminus" size={16} /> Staff Departures / Exits</h4>
          <div className="flex gap-1.5">
            <input className="flex-1 border rounded p-1.5 bg-white text-xs" placeholder="Staff Name" value={exitInput} onChange={e => setExitInput(e.target.value)} />
            <button onClick={addExit} className="bg-rose-700 text-white font-bold px-2.5 rounded text-xs">Add</button>
          </div>
          <ul className="space-y-1 pt-1">
            {staffing.exits.map((name, i) => (
              <li key={i} className="flex justify-between items-center bg-gray-50 p-1.5 rounded border border-rose-100">
                <span>{name}</span>
                <button onClick={() => onChange({ ...staffing, exits: staffing.exits.filter((_, idx) => idx !== i) })} className="text-gray-400 hover:text-red-600"><Ico name="close" size={15} stroke={3} /></button>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-3.5 bg-white border border-indigo-200 rounded-xl space-y-2">
          <h4 className="font-bold text-indigo-900 uppercase flex items-center gap-1.5" style={{ ...FB }}><Ico name="calendar" size={16} /> On Leave</h4>
          <div className="space-y-1">
            <input className="w-full border rounded p-1.5 bg-white text-xs" placeholder="Staff Name" value={leaveName} onChange={e => setLeaveName(e.target.value)} />
            <div className="flex gap-1">
              <input type="date" className="w-1/2 border rounded p-1 bg-white text-[11px]" value={leaveStart} onChange={e => setLeaveStart(e.target.value)} />
              <input type="date" className="w-1/2 border rounded p-1 bg-white text-[11px]" value={leaveEnd} onChange={e => setLeaveEnd(e.target.value)} />
            </div>
            <button onClick={addLeave} className="w-full bg-indigo-800 text-white font-bold py-1 rounded text-xs mt-1">Log Leave</button>
          </div>
          <ul className="space-y-1 pt-1">
            {staffing.onLeave.map((item, i) => {
              const label = typeof item === "string" ? item : `${item.name} (${item.startDate || "?"} to ${item.endDate || "?"})`
              return (
                <li key={i} className="flex justify-between items-center bg-gray-50 p-1.5 rounded border border-indigo-100">
                  <span className="truncate pr-1">{label}</span>
                  <button onClick={() => onChange({ ...staffing, onLeave: staffing.onLeave.filter((_, idx) => idx !== i) })} className="text-gray-400 hover:text-red-600"><Ico name="close" size={15} stroke={3} /></button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </Section>
  )
}

function AnnouncementsSection({ announcements, onChange, currentUser, triggerToast }: {
  announcements: Announcement[]; onChange: (a: Announcement[]) => void; currentUser: string; triggerToast: (m: string) => void
}) {
  const [exp, setExp] = useState(true)
  const [text, setText] = useState("")
  const [urgent, setUrgent] = useState(false)

  function post() {
    if (!text.trim()) return
    const newA: Announcement = { id: uid(), text: text.trim(), postedBy: currentUser, date: new Date().toLocaleDateString(), isUrgent: urgent, ts: Date.now() }
    onChange([newA, ...announcements])
    triggerToast("Announcement published.")
    setText(""); setUrgent(false)
  }

  return (
    <Section id="sec-announcements" title="Key Reminders & Announcements" icon={<img src={lightbulbIcon} className="w-5 h-5 object-contain" alt="" />} color={B.gold} expanded={exp} onToggle={() => setExp(!exp)}>
      <div className="space-y-3 text-xs">
        <div className="p-3 bg-white border border-orange-200 rounded-xl space-y-2">
          <textarea rows={2} className="w-full text-xs border border-gray-300 rounded-lg p-2 bg-white focus:outline-none" placeholder="Type general reminder or urgent announcement..." value={text} onChange={e => setText(e.target.value)} />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 cursor-pointer font-bold text-orange-950"><input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)} /> Mark as Urgent</label>
            <button onClick={post} className="bg-orange-600 hover:bg-orange-700 text-white font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all hover:scale-105">Publish Announcement</button>
          </div>
        </div>

        <div className="space-y-2">
          {[...announcements].sort((a, b) => (b.ts || 0) - (a.ts || 0)).map(a => (
            <div key={a.id} className={`p-3 rounded-xl border flex items-start justify-between gap-2 ${a.isUrgent ? "bg-red-50 border-red-200 text-red-950" : "bg-white border-gray-200 text-gray-900"}`}>
              <div>
                <div className="flex items-center gap-2 mb-1">
                  {a.isUrgent && <span className="bg-red-600 text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase">Urgent</span>}
                  <span className="font-bold text-xs">{a.postedBy}</span>
                  <span className="text-[10px] text-gray-400">{a.date}</span>
                </div>
                <p className="font-medium text-xs leading-relaxed">{a.text}</p>
              </div>
              <ConfirmButton onConfirm={() => { onChange(announcements.filter(item => item.id !== a.id)); triggerToast("Announcement removed.") }} confirmLabel="Delete?" title="Delete this announcement" className="text-gray-400 hover:text-red-600 px-1.5 py-1 rounded-lg text-[10px] font-bold border border-transparent flex-none">❌</ConfirmButton>
            </div>
          ))}
        </div>
      </div>
    </Section>
  )
}

// Audit trail — a plain-language timeline of who updated which part of this
// week's log, and when. Read-only; it fills itself as people work.
function ActivityLogSection({ activityLog }: { activityLog: ActivityEntry[] }) {
  const [exp, setExp] = useState(true)
  const entries = [...(activityLog || [])].sort((a, b) => b.ts - a.ts).slice(0, 150)

  return (
    <Section id="sec-activity" title="Activity Log" subtitle="Who updated what, and when" icon="🕓" color={B.goldLight} badge={`${activityLog?.length || 0} ${(activityLog?.length || 0) === 1 ? "event" : "events"}`} expanded={exp} onToggle={() => setExp(!exp)}>
      <div className="bg-white rounded-xl p-2.5 mb-1 text-[11px] text-gray-500 font-medium flex items-center gap-2 border border-gray-100" style={{ ...FB }}>
        <Ico name="clock" size={15} /> A running record of who changed what, and when. Use it with Admin, Step 5 (Save history) to pick the right version to restore.
      </div>
      {entries.length === 0 ? (
        <p className="text-center text-xs text-gray-400 py-4" style={{ ...FB }}>No activity recorded yet for this week.</p>
      ) : (
        <div className="space-y-1.5 max-h-80 overflow-y-auto">
          {entries.map(e => {
            const name = firstNameOf(e.user)
            let when = ""
            try { when = new Date(e.ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) } catch { }
            return (
              <div key={e.id} className="flex items-center gap-2.5 p-2 rounded-lg border border-gray-100 bg-gray-50/60">
                <Avatar email={e.user} size={26} />
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-indigo-950 truncate" style={{ ...FB }}>
                    <span className="font-bold">{name}</span> {/^(locked|unlocked)\b/.test(e.action) ? null : <span className="text-gray-500">updated</span>} <span className="font-semibold">{e.action}</span>
                  </div>
                  <div className="text-[10px] text-gray-400">{when}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

// Numbered, plain-language heading for each admin tool.
function AdminStep({ n, icon, title, hint, color, extra }: { n: number; icon: IcoName; title: string; hint: string; color: string; extra?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 text-left w-full">
      <span className="w-11 h-11 rounded-2xl flex items-center justify-center flex-none" style={{ background: color, color: [B.indigo, B.magenta, B.red].includes(color) ? "#fff" : B.indigo, border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.indigo}` }}><Ico name={icon} size={22} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-extrabold px-2 py-0.5 rounded-full" style={{ ...FB, background: B.cream, color: B.indigo, border: `2px solid ${B.indigo}` }}>Step {n}</span>
          <h3 className="text-xl leading-none uppercase" style={{ ...FH, color: B.indigo }}>{title}</h3>
          {extra}
        </div>
        <p className="text-sm font-semibold mt-1.5" style={{ ...FB, color: "#5b5688" }}>{hint}</p>
      </div>
    </div>
  )
}

function EnhancedAdminPanel({ meeting, onUpdateMeeting, onSpawnWeek, onDeleteMeeting, onRestoreMeeting, onPermanentDelete, onRestoreFromHistory, triggerToast, currentUser, liveMeetings, binnedMeetings, onToggleNumbersLock, isNamedAdmin, teamTodo }: {
  isNamedAdmin?: boolean; teamTodo?: React.ReactNode; meeting: Meeting; onUpdateMeeting: (u: Partial<Meeting>) => void; onSpawnWeek: (wk: number, dateStr: string) => void; onDeleteMeeting: (id: string) => void; onRestoreMeeting: (id: string) => void; onPermanentDelete: (id: string) => void; onRestoreFromHistory: (state: Root) => void; triggerToast: (m: string) => void; currentUser: string; liveMeetings: Meeting[]; binnedMeetings: Meeting[]; onToggleNumbersLock: () => void
}) {
  // Named admins (role = admin in the profiles table) go straight in. Everyone
  // else sees the old password screen only while roles aren't set up yet.
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(!!isNamedAdmin)
  useEffect(() => { if (isNamedAdmin) setIsAdminUnlocked(true) }, [isNamedAdmin])
  const [passwordInput, setPasswordInput] = useState("")
  const [passError, setPassError] = useState(false)
  const todayStr = new Date().toISOString().split("T")[0]
  const [spawnDate, setSpawnDate] = useState(todayStr)
  const [spawnWk, setSpawnWk] = useState(getISOWeek(todayStr))
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; week: number } | null>(null)
  const [showBin, setShowBin] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [historyEntries, setHistoryEntries] = useState<{ id: number; created_at: string; weeks: number[]; by?: string }[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)

  async function loadHistory() {
    setLoadingHistory(true)
    const { data } = await supabase.from("app_state_history").select("id, state, created_at").order("created_at", { ascending: false }).limit(20)
    setHistoryEntries((data || []).map((row: any) => ({ id: row.id, created_at: row.created_at, weeks: (row.state?.meetings || []).map((m: any) => m.weekNumber), by: row.state?.lastEditedBy || "" })))
    setLoadingHistory(false)
  }

  async function restoreHistoryEntry(id: number) {
    const { data } = await supabase.from("app_state_history").select("state").eq("id", id).maybeSingle()
    if (data?.state?.meetings) {
      onRestoreFromHistory(data.state as Root)
      triggerToast("Restored from history. Review it, then it'll auto-save.")
    } else {
      triggerToast("Couldn't load that history entry.")
    }
  }

  function handleUnlock(e: React.FormEvent) {
    e.preventDefault()
    // No shared password any more: Admin opens only for named admins.
    setPassError(true)
  }

  if (!isAdminUnlocked) {
    return (
      <div className="max-w-md mx-auto my-12 p-8 bg-white border border-gray-200 rounded-3xl shadow-md text-center space-y-4">
        <div className="w-12 h-12 bg-indigo-50 border border-indigo-100 text-indigo-700 rounded-2xl mx-auto flex items-center justify-center text-xl"><Ico name="key" size={24} /></div>
        <h3 className="text-2xl text-indigo-950" style={{ ...FH }}>Admin Panel Restricted</h3>
        <p className="text-xs text-gray-500 font-medium">Admin is only for named admins. Ask an admin if you need access.</p>
        <form onSubmit={handleUnlock} className="space-y-3 hidden">
          <input type="password" placeholder="Enter password..." className="w-full text-xs border border-gray-300 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-bold text-center" value={passwordInput} onChange={e => setPasswordInput(e.target.value)} />
          {passError && <p className="text-xs text-red-600 font-bold">Incorrect password. Please try again.</p>}
          <button type="submit" className="w-full bg-indigo-900 hover:bg-indigo-950 text-white font-bold py-2.5 rounded-xl text-xs uppercase tracking-wider">Unlock Admin Panel</button>
        </form>
      </div>
    )
  }

  const allActionItems: (ActionItem & { deptName: string; deptId: string })[] = []
  meeting.departments.forEach(d => { d.actionItems?.forEach(a => { allActionItems.push({ ...a, deptName: d.name, deptId: d.id }) }) })

  function toggleDeptSticker(deptId: string, sticker: string) {
    const updatedDepts = meeting.departments.map(d => d.id === deptId ? { ...d, sticker } : d)
    onUpdateMeeting({ departments: updatedDepts })
    triggerToast(`Department marked as ${SC[sticker].label}`)
  }

  const sortedMeetings = [...liveMeetings].sort((a, b) => b.weekNumber - a.weekNumber)
  const sortedBinned = [...binnedMeetings].sort((a, b) => b.weekNumber - a.weekNumber)

  return (
    <div className="space-y-6 mb-8">
      <div className="text-white rounded-3xl p-6" style={{ backgroundColor: B.indigo, backgroundImage: PATTERN, border: `3px solid ${B.indigo}`, boxShadow: `6px 6px 0 ${B.gold}` }}>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-indigo-700/60">
          <div>
            <h2 className="text-3xl tracking-wide flex items-center gap-2 uppercase" style={{ ...FH, textShadow: `3px 3px 0 ${B.magenta}` }}><Ico name="shield" size={26} /> Admin control room</h2>
            <p className="text-sm font-semibold mt-1" style={{ ...FB, color: "#E9E6F7" }}>Week {meeting.weekNumber} at a glance. Only admins can see this page. Work down the steps below.</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => { exportMeetingToCSV(meeting); triggerToast("CSV Log Exported Successfully!") }} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-colors shadow-sm">
              <Ico name="download" size={16} /> Download this week (CSV)
            </button>

            <div className="flex items-center gap-2 bg-indigo-950/60 p-1.5 rounded-xl border border-indigo-700/50">
              <span className="text-xs font-bold px-1" style={{ color: "#E9E6F7" }}>Start a new week:</span>
              <input
                type="date"
                className="text-xs bg-white text-gray-900 font-bold px-2 py-1 rounded focus:outline-none"
                value={spawnDate}
                onChange={e => { setSpawnDate(e.target.value); setSpawnWk(getISOWeek(e.target.value)) }}
              />
              <input type="number" className="w-14 text-xs bg-white text-gray-900 font-bold px-2 py-1 rounded focus:outline-none" value={spawnWk} onChange={e => setSpawnWk(parseInt(e.target.value) || spawnWk)} />
              <button onClick={() => { onSpawnWeek(spawnWk, spawnDate); triggerToast(`Created Week ${spawnWk} Log (${spawnDate})`) }} className="bg-teal-500 hover:bg-teal-600 text-white font-bold text-xs px-3 py-1 rounded-lg flex items-center gap-1 transition-colors">
                <Ico name="plus" size={15} stroke={3} /> Create week
              </button>
            </div>
          </div>
        </div>

        <p className="text-sm uppercase mt-4" style={{ ...FH, color: B.gold }}>Action items this week, by status</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2 text-xs">
          {["pending", "hazard", "accomplished", "protected"].map(st => {
            const count = allActionItems.filter(a => a.status === st).length
            const cfg = SC[st]
            return (
              <div key={st} className="bg-white/10 border border-white/10 rounded-xl p-3">
                <div className="font-semibold flex items-center gap-1 text-white"><Emo e={cfg.icon} size={14} /> {cfg.label}</div>
                <div className="text-3xl font-extrabold mt-1" style={{ ...FH, color: B.gold }}>{count}</div>
              </div>
            )
          })}
        </div>
      </div>

      {teamTodo}

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
        <div className="mb-4"><AdminStep n={1} icon="chart" color={B.magenta} title="Check this week's reports" hint="See which departments have reported, then tap a sticker to mark each one: Pending, At Risk, Accomplished or Protected." /></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {meeting.departments.map(dept => {
            const currentSticker = SC[dept.sticker || "pending"]
            return (
              <div key={dept.id} className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/50 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-bold text-sm text-indigo-950" style={{ ...FB }}>{dept.name}</span>
                    <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{htmlToPlain(dept.update) ? htmlToPlain(dept.update) : <span className="italic text-gray-400">No narrative report logged yet.</span>}</p>
                  </div>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full border whitespace-nowrap" style={{ background: currentSticker.bg, borderColor: currentSticker.border, color: currentSticker.text }}>{currentSticker.label}</span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-gray-200/60 text-xs">
                  <span className="text-gray-500 font-semibold">{dept.actionItems?.length || 0} Actions</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {["pending", "hazard", "accomplished", "protected"].map(st => {
                      const cfg = SC[st]
                      const active = dept.sticker === st
                      return (
                        <button
                          key={st}
                          onClick={() => toggleDeptSticker(dept.id, st)}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border-2 transition-all ${active ? "scale-105 shadow-sm" : "hover:scale-105"}`}
                          style={{ borderColor: active ? cfg.border : "#e5e7eb", background: active ? cfg.bg : "#fff", color: active ? cfg.text : "#6b7280" }}
                        >
                          <Emo e={cfg.icon} size={13} /> {cfg.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
        <div className="mb-4"><AdminStep n={2} icon={meeting.numbersLocked ? "lock" : "unlock"} color={B.gold} title="Lock the numbers" hint="When the attendance numbers are final, lock them so nobody changes them by accident. Unlock any time to fix a mistake." extra={<span className="text-xs font-extrabold px-2 py-0.5 rounded-full" style={{ background: meeting.numbersLocked ? B.green : "#fff", color: B.indigo, border: `2px solid ${B.indigo}` }}>{meeting.numbersLocked ? "Locked" : "Open"}</span>} /></div>
        <button
          onClick={onToggleNumbersLock}
          className={`font-bold text-xs px-4 py-2 rounded-xl transition-colors ${meeting.numbersLocked ? "bg-emerald-600 hover:bg-emerald-700 text-white" : "bg-amber-500 hover:bg-amber-600 text-white"}`}
        >
          <span className="inline-flex items-center gap-1.5"><Ico name={meeting.numbersLocked ? "unlock" : "lock"} size={15} />{meeting.numbersLocked ? "Unlock Attendance Numbers" : "Lock Attendance Numbers"}</span>
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
        <div className="mb-4"><AdminStep n={3} icon="calendar" color={B.teal} title="Tidy up week logs" hint="Every weekly meeting has its own log. Delete a duplicate or old one here. It goes to the Bin first, so nothing is lost." /></div>

        <div className="space-y-2">
          {sortedMeetings.map(m => {
            const isActive = m.id === meeting.id
            const dateObj = new Date(m.date + "T00:00:00")
            const dateLabel = isNaN(dateObj.getTime()) ? m.date : dateObj.toLocaleDateString("en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric" })
            return (
              <div key={m.id} className={`flex items-center justify-between p-3 rounded-xl border ${isActive ? "border-indigo-300 bg-indigo-50" : "border-gray-200 bg-gray-50/50"}`}>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs" style={{ background: B.indigo + "15", color: B.indigo, ...FH }}>
                    W{m.weekNumber}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-gray-900" style={{ ...FB }}>Week {m.weekNumber}: {dateLabel}</div>
                    <div className="text-[10px] text-gray-400">{m.departments.length} departments · {m.announcements.length} announcements</div>
                  </div>
                  {isActive && <span className="bg-indigo-600 text-white text-[9px] font-bold px-2 py-0.5 rounded-full">ACTIVE</span>}
                </div>
                <div className="flex items-center gap-2">
                  {!isActive && (
                    <button
                      onClick={() => setDeleteTarget({ id: m.id, week: m.weekNumber })}
                      className="text-xs text-red-600 hover:text-red-800 font-bold px-2.5 py-1 rounded-lg border border-red-200 hover:bg-red-50 transition-colors"
                    >
                      <span className="inline-flex items-center gap-1"><Ico name="trash" size={14} /> Delete</span>
                    </button>
                  )}
                  {isActive && <span className="text-[10px] text-gray-400 italic">Cannot delete active log</span>}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
        <button onClick={() => setShowBin(s => !s)} className="w-full flex items-center justify-between gap-3 text-left">
          <AdminStep n={4} icon="trash" color={B.red} title="Bin" hint="Deleted week logs wait here. Restore one, or delete it forever." extra={sortedBinned.length > 0 ? <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: B.red, border: `2px solid ${B.indigo}` }}>{sortedBinned.length}</span> : undefined} />
          <span className="w-8 h-8 rounded-full bg-white flex items-center justify-center flex-none" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name={showBin ? "up" : "down"} size={16} stroke={3} /></span>
        </button>
        {showBin && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-gray-500 mb-2">Deleted logs land here first, not gone for good. Restore them anytime, or remove them permanently.</p>
            {sortedBinned.length === 0 ? (
              <p className="text-xs text-gray-400 italic text-center py-4">The bin is empty.</p>
            ) : sortedBinned.map(m => {
              const dateObj = new Date(m.date + "T00:00:00")
              const dateLabel = isNaN(dateObj.getTime()) ? m.date : dateObj.toLocaleDateString("en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric" })
              return (
                <div key={m.id} className="flex items-center justify-between p-3 rounded-xl border border-gray-200 bg-gray-50/50">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs bg-gray-200 text-gray-500" style={{ ...FH }}>
                      W{m.weekNumber}
                    </div>
                    <div className="text-xs font-bold text-gray-500" style={{ ...FB }}>Week {m.weekNumber}: {dateLabel}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={() => onRestoreMeeting(m.id)} className="text-xs text-emerald-700 hover:text-emerald-900 font-bold px-2.5 py-1 rounded-lg border border-emerald-200 hover:bg-emerald-50 transition-all hover:scale-105">↩ Restore</button>
                    <ConfirmButton onConfirm={() => onPermanentDelete(m.id)} confirmLabel="Sure? Tap again" className="text-xs text-red-600 hover:text-red-800 font-bold px-2.5 py-1 rounded-lg border border-red-200 hover:bg-red-50 transition-all hover:scale-105">Delete Forever</ConfirmButton>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
        <button onClick={() => { setShowHistory(s => !s); if (!showHistory && historyEntries.length === 0) loadHistory() }} className="w-full flex items-center justify-between gap-3 text-left">
          <AdminStep n={5} icon="history" color={B.green} title="Save history (safety net)" hint="A backup copy of every save. Only use this if something has gone missing and it isn't in the Bin." />
          <span className="w-8 h-8 rounded-full bg-white flex items-center justify-center flex-none" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name={showHistory ? "up" : "down"} size={16} stroke={3} /></span>
        </button>
        {showHistory && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-gray-500 mb-2">Every save is backed up here, even ones that lost a conflict with someone else's save. Use this if something looks wrong and the Bin doesn't have it.</p>
            {loadingHistory ? (
              <p className="text-xs text-gray-400 italic text-center py-4">Loading…</p>
            ) : historyEntries.length === 0 ? (
              <p className="text-xs text-gray-400 italic text-center py-4">No history yet.</p>
            ) : historyEntries.map(entry => {
              const d = new Date(entry.created_at)
              const label = isNaN(d.getTime()) ? entry.created_at : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
              return (
                <div key={entry.id} className="flex items-center justify-between p-3 rounded-xl border border-gray-200 bg-gray-50/50">
                  <div className="text-xs text-gray-700">
                    <span className="font-bold" style={{ ...FB }}>{label}</span>
                    {entry.by && <span className="text-gray-400"> · by {firstNameOf(entry.by)}</span>}
                    <span className="text-gray-400"> · weeks {entry.weeks.join(", ")}</span>
                  </div>
                  <button onClick={() => restoreHistoryEntry(entry.id)} className="text-xs text-indigo-700 hover:text-indigo-900 font-bold px-2.5 py-1 rounded-lg border border-indigo-200 hover:bg-indigo-50 transition-all hover:scale-105">Restore This</button>
                </div>
              )
            })}
            <button onClick={loadHistory} className="text-xs text-gray-400 hover:text-gray-600 underline">Refresh list</button>
          </div>
        )}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setDeleteTarget(null)}>
          <div className="cc-panel bg-white rounded-3xl max-w-sm w-full mx-4 p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <span style={{ color: B.red }}><Ico name="alert" size={26} /></span>
              <h3 className="text-lg text-red-950" style={{ ...FH }}>Delete Week {deleteTarget.week}?</h3>
            </div>
            <p className="text-xs text-gray-600 font-medium">This week's log will move to the Bin. You can restore it from there anytime, or delete it forever later.</p>
            <div className="flex gap-2 pt-2">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">Cancel</button>
              <button onClick={() => { onDeleteMeeting(deleteTarget.id); setDeleteTarget(null); triggerToast(`Week ${deleteTarget.week} log moved to the Bin.`) }} className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">Move to Bin</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── GAME-PORTAL HUB ─────────────────────────────────────────────────────────
// The home screen is a hub of bold "world" tiles, one per area of the
// workspace. Each world opens the same section that existed before, so every
// feature and every saved field stays exactly as it was.
const INK = B.indigo
const WORLD_CHIPS: { id: WorldId; label: string; color: string; glyph: IcoName }[] = [
  { id: "hub",           label: "Home",          color: B.teal,    glyph: "hub" },
  { id: "announcements", label: "Announcements", color: B.gold,    glyph: "megaphone" },
  { id: "staffing",      label: "Staffing",      color: B.red,     glyph: "people" },
  { id: "departments",   label: "Departments",   color: B.indigo,  glyph: "layers" },
  { id: "numbers",       label: "Numbers",       color: B.magenta, glyph: "chart" },
  { id: "chat",          label: "Chat",          color: B.green,   glyph: "chat" },
  { id: "activity",      label: "Activity",      color: B.gold,    glyph: "pulse" },
]
const CHUNK: React.CSSProperties = { border: `3px solid ${INK}`, boxShadow: `6px 6px 0 ${INK}` }
// ── ChezaCheza brand kit (from the Lookbook) ─────────────────────────────
// Lookbook rules used here: off-white base, all colours equal, high-contrast
// pairs (never pink next to red), Ranchers for titles, Noto Sans for copy,
// and the logo's own graphic language: zigzags, small "movement" triangles,
// the spiral, stripe bars and the sun. Background patterns sit in the same
// colour, about 5% darker.
const PATTERN = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48" viewBox="0 0 64 48"><g fill="none" stroke="rgba(0,0,0,0.07)" stroke-width="3" stroke-linejoin="round"><polyline points="0,14 8,6 16,14 24,6 32,14 40,6 48,14 56,6 64,14"/></g><g fill="rgba(0,0,0,0.07)"><polygon points="12,40 18,30 24,40"/><polygon points="44,40 50,30 56,40"/><rect x="31" y="28" width="3" height="14"/><rect x="36" y="28" width="3" height="14"/></g></svg>'
)}")`

function spiralPath(cx: number, cy: number, turns = 2.5, gap = 5) {
  let d = ""
  for (let i = 0; i <= turns * 36; i++) {
    const a = (i / 36) * Math.PI * 2
    const r = (gap * a) / (Math.PI * 2)
    d += `${i ? "L" : "M"}${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)} `
  }
  return d
}
const zigzag = (x: number, y: number, n: number, w = 12, h = 10) =>
  Array.from({ length: n * 2 + 1 }, (_, i) => `${x + i * (w / 2)},${i % 2 ? y - h : y}`).join(" ")

function SunMark({ cx, cy, r, fill, stroke }: { cx: number; cy: number; r: number; fill: string; stroke?: string }) {
  const rays = Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2, a1 = a - 0.16, a2 = a + 0.16
    const p = (ang: number, rr: number) => `${(cx + rr * Math.cos(ang)).toFixed(1)},${(cy + rr * Math.sin(ang)).toFixed(1)}`
    return <polygon key={i} points={`${p(a1, r * 1.18)} ${p(a, r * 1.6)} ${p(a2, r * 1.18)}`} fill={fill} stroke={stroke} strokeWidth={stroke ? 2.5 : 0} strokeLinejoin="round" />
  })
  return <g>{rays}<circle cx={cx} cy={cy} r={r} fill={fill} stroke={stroke} strokeWidth={stroke ? 3 : 0} /></g>
}

// Icon set drawn in the same chunky line style (replaces emoji icons).
type IcoName = "refresh" | "spark" | "shield" | "people" | "logout" | "lock" | "unlock" | "key" | "trash" | "close" | "plus" | "calendar" | "clock" | "check" | "alert" | "bulb" | "mail" | "download" | "history" | "star" | "trophy" | "undo" | "redo" | "down" | "up" | "userplus" | "userminus" | "hub" | "layers" | "chart" | "megaphone" | "chat" | "pulse" | "font" | "palette" | "marker" | "back" | "sun" | "bell" | "play" | "menu" | "copy" | "send"
function Ico({ name, size = 18, className = "", stroke = 2.4 }: { name: IcoName; size?: number; className?: string; stroke?: number }) {
  const p: Record<IcoName, React.ReactNode> = {
    refresh: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 3v5h5" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 21v-5h-5" /></>,
    spark: <><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>,
    shield: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
    people: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><circle cx="17" cy="9" r="2.6" /><path d="M16 14.2c2.8.2 5 2.6 5 5.8" /></>,
    logout: <><path d="M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8" /><path d="M10 12h11" /><path d="M17 8l4 4-4 4" /></>,
    lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /><path d="M12 14.5v2.5" /></>,
    unlock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" /><path d="M12 14.5v2.5" /></>,
    key: <><circle cx="8" cy="15" r="4.5" /><path d="M11.2 11.8L20 3" /><path d="M16.5 6.5l2.5 2.5" /><path d="M14.5 8.5l2 2" /></>,
    trash: <><path d="M4 7h16" /><path d="M9.5 7V4.5h5V7" /><path d="M6.5 7l1 13h9l1-13" /><path d="M10 11v5.5M14 11v5.5" /></>,
    close: <><path d="M6 6l12 12M18 6L6 18" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M8 14l1.5-2 1.5 2" /></>,
    clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
    check: <><path d="M5 12.5l4.5 4.5L19 7.5" /></>,
    alert: <><path d="M12 3.5L21.5 20h-19z" /><path d="M12 10v4.5" /><path d="M12 17.5v.1" /></>,
    bulb: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1V16h5v-.1c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>,
    mail: <><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3.5 7l8.5 6.5L20.5 7" /></>,
    download: <><path d="M12 4v11" /><path d="M7.5 10.5L12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></>,
    history: <><path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7" /><path d="M4 4v4.7h4.7" /><path d="M12 8v4.3l3 1.7" /></>,
    star: <><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" /></>,
    trophy: <><path d="M8 4h8v6a4 4 0 0 1-8 0z" /><path d="M8 6H4.5a3 3 0 0 0 3.5 4M16 6h3.5a3 3 0 0 1-3.5 4" /><path d="M12 14v3.5M8.5 20.5h7M10 17.5h4v3h-4z" /></>,
    undo: <><path d="M9 7L4.5 11.5 9 16" /><path d="M4.5 11.5H15a4.5 4.5 0 0 1 0 9h-2" /></>,
    redo: <><path d="M15 7l4.5 4.5L15 16" /><path d="M19.5 11.5H9a4.5 4.5 0 0 0 0 9h2" /></>,
    down: <><path d="M6 9.5l6 6 6-6" /></>,
    up: <><path d="M6 14.5l6-6 6 6" /></>,
    userplus: <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c0-3.6 2.9-6.5 6.5-6.5 1.6 0 3 .6 4.1 1.5" /><path d="M18.5 14v6M15.5 17h6" /></>,
    userminus: <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c0-3.6 2.9-6.5 6.5-6.5 1.6 0 3 .6 4.1 1.5" /><path d="M15.5 17h6" /></>,
    hub: <><path d="M12 3.5l8.5 7v9.5h-6v-6h-5v6h-6v-9.5z" /></>,
    layers: <><path d="M12 3.5l9 4.5-9 4.5L3 8z" /><path d="M3 12.5l9 4.5 9-4.5" /><path d="M3 16.5l9 4.5 9-4.5" /></>,
    chart: <><path d="M4 20.5h16" /><path d="M6.5 17v-5M11 17V7M15.5 17v-7.5M20 17V4.5" /></>,
    megaphone: <><path d="M4 10v4h3l8 4.5v-13L7 10z" /><path d="M7 14l1.5 5.5h3L10 15" /><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5" /></>,
    chat: <><path d="M4 5.5h16v10.5H10l-5 4v-4H4z" /><path d="M8.5 10.5h.1M12 10.5h.1M15.5 10.5h.1" /></>,
    pulse: <><path d="M3 12.5h4l2.5-6 4 12 2.5-6H21" /></>,
    font: <><path d="M5 19L11 4.5h2L19 19" /><path d="M7.7 13.5h8.6" /></>,
    palette: <><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 1.8-1 1.3-2.1-.6-1.3.2-2.4 1.6-2.4H17a3.5 3.5 0 0 0 3.5-3.5c0-5-3.8-9-8.5-9z" /><path d="M8 10h.1M11 7h.1M15 7.5h.1" /></>,
    marker: <><path d="M14.5 4.5l5 5L10 19H5v-5z" /><path d="M12 7l5 5" /><path d="M4 21h8" /></>,
    back: <><path d="M10 6l-6 6 6 6" /><path d="M4 12h16" /></>,
    bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /><path d="M12 3v2" /></>,
    copy: <><rect x="8.5" y="8.5" width="12" height="12" rx="2" /><path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5" /></>,
    send: <><path d="M21 3L10 14" /><path d="M21 3l-6.5 18-4.5-7-7-4.5z" /></>,
    menu: <><path d="M4 6.5h16" /><path d="M4 12h16" /><path d="M4 17.5h16" /></>,
    play: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M10 7.5v5l4-2.5z" /><path d="M12 16v4" /><path d="M8 20h8" /></>,
    sun: <><circle cx="12" cy="12" r="4.5" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></>,
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} className={`inline-block flex-none ${className}`} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">{p[name]}</svg>
  )
}

// Emoji kept in saved data (stickers, department keys) shown as brand icons.
const EMOJI_ICO: Record<string, IcoName> = { "🕒": "clock", "⚠️": "alert", "⚠": "alert", "✅": "check", "🛡️": "shield", "🛡": "shield", "👥": "people", "🔒": "lock", "🔓": "unlock", "🔐": "lock", "🔑": "key", "⭐": "star", "🏆": "trophy", "📢": "megaphone", "🧭": "sun", "🌿": "sun", "💰": "chart", "🔧": "layers", "🕓": "clock" }
function Emo({ e, size = 16 }: { e: string; size?: number }) {
  const n = EMOJI_ICO[e]
  return n ? <Ico name={n} size={size} /> : <span>{e}</span>
}

// A square, chunky icon button in the portal style.
// The bell's pop-up: your alerts, newest first, plus the switch for phone alerts.
function AlertsPanel({ alerts, userEmail, onOpen, onMarkAllRead, onClose }: {
  alerts: MmmAlert[]; userEmail: string; onOpen: (a: MmmAlert) => void; onMarkAllRead: () => void; onClose: () => void
}) {
  const support = phoneAlertSupport()
  const [phone, setPhone] = useState<"checking" | "on" | "off" | "denied" | "busy" | "error">("checking")
  useEffect(() => { phoneAlertsAreOn().then(on => setPhone(on ? "on" : (typeof Notification !== "undefined" && Notification.permission === "denied") ? "denied" : "off")) }, [])
  const unread = alerts.filter(a => !a.read_at).length
  const when = (ts: string) => { try { return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) } catch { return "" } }
  const tint: Record<string, string> = { mention: B.green, action: B.magenta, ping: B.teal }

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="cc-pop cc-panel rounded-3xl overflow-hidden bg-white max-w-md w-full my-8 flex flex-col max-h-[85vh]" onClick={e => e.stopPropagation()} role="dialog" aria-label="Alerts">
        <div className="flex items-center gap-3 px-5 py-3.5 flex-none" style={{ background: B.gold, borderBottom: `3px solid ${B.indigo}` }}>
          <span className="w-9 h-9 rounded-xl flex items-center justify-center bg-white" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }}><Ico name="bell" size={18} /></span>
          <span className="flex-1 text-2xl leading-none uppercase" style={{ ...FH, color: B.indigo }}>Alerts</span>
          {unread > 0 && <button type="button" onClick={onMarkAllRead} className="cc-plain cc-no-tap text-xs font-extrabold px-3 py-1.5 rounded-full bg-white" style={{ color: B.indigo, border: `2px solid ${B.indigo}`, ...FB }}>Mark all read</button>}
          <button type="button" onClick={onClose} className="cc-plain w-9 h-9 rounded-full bg-white flex items-center justify-center" style={{ color: B.indigo, border: `2.5px solid ${B.indigo}` }} aria-label="Close"><Ico name="close" size={15} stroke={3} /></button>
        </div>

        <div className="overflow-y-auto px-4 py-4 space-y-3" style={{ background: B.cream }}>
          {/* Phone alerts switch */}
          {phone !== "on" && phone !== "checking" && (
            <div className="rounded-2xl bg-white p-3.5" style={{ border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.indigo}` }}>
              <div className="text-sm font-extrabold" style={{ color: B.indigo, ...FB }}>Get alerts on this phone</div>
              {support === "ios-home" ? (
                <p className="text-xs mt-1 text-gray-600" style={FB}>On iPhone: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Open MMM from its icon, then tap the bell again.</p>
              ) : support === "none" ? (
                <p className="text-xs mt-1 text-gray-600" style={FB}>This browser can't show phone alerts. Your alerts still show here.</p>
              ) : phone === "denied" ? (
                <p className="text-xs mt-1 text-gray-600" style={FB}>Alerts are blocked for MMM. Allow notifications for this site in your browser or phone settings, then come back.</p>
              ) : (
                <>
                  <p className="text-xs mt-1 text-gray-600" style={FB}>A pop-up on your phone when someone @mentions you or gives you an action item.</p>
                  <button type="button" disabled={phone === "busy"} onClick={async () => { setPhone("busy"); const r = await turnOnPhoneAlerts(userEmail); setPhone(r === "on" ? "on" : r === "denied" ? "denied" : "error") }}
                    className="cc-tile cc-plain mt-2.5 px-4 h-11 rounded-full text-sm font-extrabold disabled:opacity-60" style={{ background: B.magenta, color: "#fff", border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.indigo}`, ...FB }}>
                    {phone === "busy" ? "Turning on..." : "Turn on phone alerts"}
                  </button>
                  {phone === "error" && <p className="text-xs mt-2 font-bold" style={{ color: B.red, ...FB }}>That didn't work. Check your connection and try again.</p>}
                </>
              )}
            </div>
          )}
          {phone === "on" && (
            <div className="text-xs font-extrabold inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full" style={{ background: B.green, color: "#2B2659", border: `2px solid ${B.indigo}`, ...FB }}><Ico name="check" size={14} stroke={3} /> Phone alerts are on</div>
          )}

          {alerts.length === 0 ? (
            <div className="text-center py-8">
              <div className="text-xl uppercase" style={{ ...FH, color: B.indigo }}>All quiet</div>
              <p className="text-sm text-gray-600 mt-1" style={FB}>When someone @mentions you or pings you about an action item, it lands here.</p>
            </div>
          ) : alerts.map(a => (
            <button key={a.id} type="button" onClick={() => onOpen(a)}
              className="cc-plain w-full text-left rounded-2xl bg-white p-3 flex gap-3 items-start"
              style={{ border: `2.5px solid ${B.indigo}`, boxShadow: a.read_at ? "none" : `3px 3px 0 ${B.indigo}`, opacity: a.read_at ? 0.75 : 1 }}>
              <Avatar email={a.sender_email} size={34} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-sm font-extrabold truncate" style={{ color: B.indigo, ...FB }}>{a.title}</span>
                  {!a.read_at && <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: tint[a.kind] || B.magenta, border: `1.5px solid ${B.indigo}` }} aria-label="New" />}
                </span>
                {a.body && <span className="block text-sm text-gray-700 mt-0.5 line-clamp-2" style={FB}>{a.body}</span>}
                <span className="block text-[11px] text-gray-500 mt-1" style={FB}>{when(a.created_at)}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function IcoButton({ name, label, onClick, bg = "#fff", color, disabled, spin, children }: { name: IcoName; label: string; onClick: () => void; bg?: string; color?: string; disabled?: boolean; spin?: boolean; children?: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label} aria-label={label}
      className="cc-tile cc-plain h-11 min-w-[44px] px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-extrabold disabled:opacity-60"
      style={{ background: bg, color: color || B.indigo, border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.indigo}`, ...FB }}>
      <span className={spin ? "animate-spin inline-flex" : "inline-flex"}><Ico name={name} size={18} /></span>{children}
    </button>
  )
}

// "MMM" as a bold sticker so it never gets lost.
function MmmSticker({ size, tilt = -3, bg = B.magenta }: { size?: string; tilt?: number; bg?: string }) {
  return (
    <span className="inline-block leading-none align-baseline" style={{ ...FH, fontSize: size, background: bg, color: B.cream, padding: "0.08em 0.22em 0.12em", borderRadius: "0.18em", border: `3px solid ${B.indigo}`, boxShadow: `6px 6px 0 ${B.indigo}`, transform: `rotate(${tilt}deg)`, textShadow: `3px 3px 0 ${B.indigo}` }}>MMM</span>
  )
}


type WorldId = "hub" | "numbers" | "departments" | "announcements" | "chat" | "staffing" | "activity"

const WORLD_META: Record<Exclude<WorldId, "hub">, { title: string; color: string; ink: string; blurb: string; icon: string; glyph: IcoName }> = {
  numbers:       { title: "Impact Numbers",  color: B.magenta, ink: "#fff", blurb: "Everyone we reached this week.",       icon: dancerIcon,    glyph: "chart" },
  departments:   { title: "Departments",     color: B.indigo,  ink: "#fff", blurb: "Share updates and close actions.", icon: sunIcon,       glyph: "layers" },
  announcements: { title: "Announcements",   color: B.gold,    ink: INK,    blurb: "Reminders and urgent news for the team.",   icon: lightbulbIcon, glyph: "megaphone" },
  chat:          { title: "Team Chat",       color: B.green,   ink: INK,    blurb: "Talk, cheer and @ping your teammates.",     icon: mouthIcon,     glyph: "chat" },
  staffing:      { title: "Staffing",        color: B.red,     ink: "#fff", blurb: "Who joined, who left, who is on leave.",    icon: fistIcon,      glyph: "people" },
  activity:      { title: "Activity Log",    color: B.gold,    ink: INK,    blurb: "Who moved what, and when.",                 icon: heartIcon,     glyph: "pulse" },
}

// Decorative shapes for a tile, in four variants so neighbouring tiles differ.
function TileArt({ variant, fg }: { variant: number; fg: string }) {
  const v = variant % 4
  return (
    <svg aria-hidden="true" viewBox="60 0 160 120" className="absolute right-2 top-2 h-[30%] sm:h-[46%] w-auto pointer-events-none" preserveAspectRatio="xMaxYMin meet">
      {v === 0 && <><SunMark cx={168} cy={50} r={20} fill={fg} stroke={INK} /><polyline points={zigzag(80, 26, 4, 11, 9)} fill="none" stroke={INK} strokeWidth="5" strokeLinejoin="round" /></>}
      {v === 1 && <><polyline points={zigzag(96, 30, 5, 22, 14)} fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" /><path d={spiralPath(178, 74, 2.6, 9)} fill="none" stroke={fg} strokeWidth="4.5" strokeLinecap="round" /></>}
      {v === 2 && <><polygon points="112,100 128,70 144,100" fill={fg} stroke={INK} strokeWidth="3" strokeLinejoin="round" /><polygon points="150,100 172,58 194,100" fill={fg} stroke={INK} strokeWidth="3" strokeLinejoin="round" /><g fill={INK}><rect x="200" y="20" width="6" height="40" rx="2" /><rect x="210" y="20" width="6" height="40" rx="2" /><rect x="190" y="20" width="6" height="40" rx="2" /></g></>}
      {v === 3 && <><path d={spiralPath(172, 50, 2.6, 9)} fill="none" stroke={INK} strokeWidth="4.5" strokeLinecap="round" /><polyline points={zigzag(100, 106, 5, 20, 12)} fill="none" stroke={fg} strokeWidth="6" strokeLinejoin="round" /><polygon points="104,30 112,16 120,30" fill={fg} stroke={INK} strokeWidth="2.5" /></>}
    </svg>
  )
}

// Ticket cut-outs: two half-circle notches bitten out of a card's sides, the
// same shape the old "Next up" ticket had. The card must not clip its overflow.
function Notches({ top = "50%" }: { top?: string }) {
  const base: React.CSSProperties = { position: "absolute", top, marginTop: -12, width: 24, height: 24, borderRadius: 999, background: B.cream, zIndex: 20, pointerEvents: "none" }
  return (
    <>
      <span aria-hidden="true" style={{ ...base, left: -14, borderRight: `3px solid ${INK}` }} />
      <span aria-hidden="true" style={{ ...base, right: -14, borderLeft: `3px solid ${INK}` }} />
    </>
  )
}

function WorldTile({ title, blurb, stat, color, ink, icon, glyph, variant, big, onClick, locked, lockLabel }: {
  title: string; blurb: string; stat?: string; color: string; ink: string; icon?: string; glyph?: IcoName; variant: number; big?: boolean; onClick?: () => void; locked?: boolean; lockLabel?: string
}) {
  return (
    <button
      type="button"
      onClick={locked ? undefined : onClick}
      disabled={locked}
      aria-label={locked ? `${title}: ${lockLabel}` : `Enter ${title}`}
      className={`cc-tile relative text-left rounded-3xl p-5 flex flex-col justify-between ${big ? "sm:col-span-2 min-h-[230px]" : "min-h-[200px]"} ${locked ? "cursor-not-allowed" : ""}`}
      style={locked
        ? { border: `3px dashed ${INK}`, background: "#fff", color: INK, boxShadow: "none" }
        : { ...CHUNK, backgroundColor: color, backgroundImage: PATTERN, color: ink }}
    >
      {!locked && <TileArt variant={variant} fg={ink === "#fff" ? B.gold : B.cream} />}
      {!locked && <Notches />}
      <div className="relative z-10 flex items-center gap-2">
        {(glyph || icon) && !locked && <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-none" style={{ background: "#fff", color: INK, border: `2.5px solid ${INK}` }}>{glyph ? <Ico name={glyph} size={20} /> : <img src={icon} alt="" className="w-6 h-6 object-contain" />}</span>}
        {stat && <span className="text-xs font-extrabold px-2.5 py-1 rounded-full" style={{ ...FN, background: "#fff", color: INK, border: `2px solid ${INK}` }}>{stat}</span>}
        {locked && <span className="text-xs font-extrabold px-2.5 py-1 rounded-full" style={{ ...FN, border: `2px dashed ${INK}` }}>{lockLabel}</span>}
      </div>
      <div className="relative z-10 mt-6 max-w-[85%]">
        <h3 className={`${big ? "text-[34px] sm:text-6xl" : "text-3xl"} leading-none uppercase break-words`} style={{ ...FH, ...(ink === "#fff" && !locked ? { textShadow: `3px 3px 0 ${INK}` } : {}) }}>{title}</h3>
      </div>
      {!locked && (
        <span className="relative z-10 self-start mt-4 text-sm font-extrabold pl-4 pr-3 py-1.5 rounded-full inline-flex items-center gap-1.5" style={{ ...FB, background: INK, color: "#fff", border: "2.5px solid #fff" }}>Let's go <Ico name="back" size={15} className="rotate-180" /></span>
      )}
    </button>
  )
}

// ─── Week to-do card (Home) ─────────────────────────────────────────────────
// Overdue action items, missing reports and hub numbers as one to-do list.
// Ticking an overdue action marks it Accomplished (the same as choosing it in
// Departments). Reports and hub numbers tick themselves once they are in.
// Ticking a low-attendance check-in only remembers it on this device.
function dueLabel(daysLate: number): React.ReactNode {
  if (isNaN(daysLate)) return "no deadline"
  if (daysLate > 0) return <strong style={{ color: B.red }}>{daysLate} day{daysLate === 1 ? "" : "s"} late</strong>
  if (daysLate === 0) return <strong style={{ color: B.magenta }}>due today</strong>
  return `due in ${-daysLate} day${daysLate === -1 ? "" : "s"}`
}

function TickBox({ checked, onClick, label, disabled }: { checked: boolean; onClick?: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} onClick={onClick} disabled={disabled}
      className="cc-plain cc-no-tap flex-none w-11 h-11 -m-1.5 flex items-center justify-center rounded-xl disabled:cursor-default">
      <span className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors" style={{ border: `2.5px solid ${INK}`, background: checked ? B.green : "#fff", color: INK, boxShadow: checked ? "none" : `2px 2px 0 ${INK}` }}>
        {checked && <Ico name="check" size={17} stroke={3} />}
      </span>
    </button>
  )
}

function NeedsYouCard({ needs, mine, onOpen, onSendBrief, onSetActionDone }: {
  needs: NeedsYou
  mine?: NeedsOverdue[]   // given = "My to-do" on Home: only this person's own actions
  onOpen: (world: WorldId, meetingId?: string) => void
  onSendBrief?: () => void
  onSetActionDone?: (o: NeedsOverdue, done: boolean) => boolean
}) {
  const [showAll, setShowAll] = useState(false)
  // Actions ticked here stay on the list (crossed out) until you leave Home.
  const [ticked, setTicked] = useState<{ o: NeedsOverdue; idx: number }[]>([])
  const checkKey = `mmm_todo_checked_w${needs.weekNumber}`
  const [checks, setChecks] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(checkKey) || "[]") } catch { return [] } })
  const toggleCheck = (k: string) => setChecks(prev => {
    const next = prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]
    try { localStorage.setItem(checkKey, JSON.stringify(next)) } catch { }
    return next
  })
  const people = usePeople()
  const who = (o: string) => nameFor(people, o)

  const tickedKeys = new Set(ticked.map(t => t.o.meetingId + t.o.id))
  // Ticked items stay where they were, crossed out.
  const own = !!mine
  const baseActions = mine || needs.overdue
  const actions = baseActions.filter(o => !tickedKeys.has(o.meetingId + o.id))
  for (const t of [...ticked].sort((a, b) => a.idx - b.idx)) actions.splice(Math.min(t.idx, actions.length), 0, t.o)
  const shownActions = showAll ? actions : actions.slice(0, own ? 6 : 4)
  const lowDone = needs.lowHubs.filter(h => checks.includes(`low:${h.community}:${h.hub}`)).length
  const total = own ? baseActions.length + ticked.length : needs.count + ticked.length
  const done = ticked.length + (own ? 0 : lowDone)
  const left = total - done

  function tickAction(o: NeedsOverdue, isDone: boolean) {
    if (!onSetActionDone) return
    if (!onSetActionDone(o, !isDone)) return
    const idx = actions.findIndex(a => a.meetingId === o.meetingId && a.id === o.id)
    setTicked(prev => isDone ? prev.filter(t => !(t.o.meetingId === o.meetingId && t.o.id === o.id)) : [...prev, { o, idx: Math.max(0, idx) }])
  }

  const Item = ({ checked, onTick, tickLabel, onOpenRow, title, meta, tickDisabled }: {
    checked: boolean; onTick?: () => void; tickLabel: string; onOpenRow: () => void; title: React.ReactNode; meta?: React.ReactNode; tickDisabled?: boolean
  }) => (
    <li className="flex items-start gap-3 py-2.5" style={{ borderBottom: `2px dashed #E4DDEF` }}>
      <TickBox checked={checked} onClick={onTick} label={tickLabel} disabled={tickDisabled} />
      <button type="button" onClick={onOpenRow} className="cc-plain flex-1 min-w-0 text-left rounded-lg focus-visible:outline focus-visible:outline-2" style={{ color: INK }}>
        <span className={`block font-bold text-[15px] leading-snug ${checked ? "line-through opacity-60" : ""}`} style={FB}>{title}</span>
        {meta && <span className={`block text-xs font-semibold mt-0.5 text-gray-500 ${checked ? "opacity-60" : ""}`} style={FB}>{meta}</span>}
      </button>
    </li>
  )
  const Group = ({ title, color, children }: { title: string; color: string; children: React.ReactNode }) => (
    <div className="min-w-0">
{title && <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide mb-1" style={{ ...FB, color: INK }}>
        <span aria-hidden="true" className="w-3 h-3 rounded-full" style={{ background: color, border: `2px solid ${INK}` }} />{title}
      </h3>}
      <ul>{children}</ul>
    </div>
  )

  if (total === 0) {
    return (
      <section aria-label={own ? "My to-do" : "Team to-do"} className="relative rounded-3xl px-6 py-4 flex items-center gap-3" style={{ ...CHUNK, backgroundColor: B.green, backgroundImage: PATTERN, color: INK }}>
        <Notches />
        <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-none" style={{ background: "#fff", border: `2.5px solid ${INK}` }}><Ico name="check" size={20} /></span>
        <div className="min-w-0">
          <h2 className="text-2xl uppercase leading-none" style={FH}>{own ? "My to-do: all done" : "Team to-do: all done"}</h2>
        </div>
      </section>
    )
  }

  return (
    <section aria-label={own ? "My to-do" : "Team to-do"} className="relative rounded-3xl" style={{ ...CHUNK, background: "#fff", color: INK }}>
      <div className="relative flex items-center gap-3 px-6 py-4 rounded-t-[21px]" style={{ backgroundColor: B.teal, backgroundImage: PATTERN, color: INK, borderBottom: `3px dashed ${INK}` }}>
        <Notches top="calc(100% + 1.5px)" />
        <svg aria-hidden="true" viewBox="0 0 120 40" className="hidden sm:block absolute right-28 top-3 h-8 w-auto pointer-events-none">
          <polyline points={zigzag(4, 24, 4, 14, 10)} fill="none" stroke={INK} strokeWidth="5" strokeLinejoin="round" />
          <polygon points="84,34 94,16 104,34" fill={B.gold} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        </svg>
        <span className="w-11 h-11 rounded-xl flex items-center justify-center flex-none" style={{ background: "#fff", color: INK, border: `2.5px solid ${INK}` }}><Ico name="check" size={22} stroke={3} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[26px] sm:text-4xl uppercase leading-none" style={FH}>{own ? "My to-do" : "Team to-do"}</h2>
        </div>
        <div className="flex-none text-center rounded-2xl px-3 py-1.5" style={{ background: "#fff", border: `2.5px solid ${INK}` }} aria-label={`${done} of ${total} done`}>
          <span className="block leading-none" style={{ ...FN, fontSize: 22 }}>{done}/{total}</span>
          <span className="block text-[11px] font-bold" style={FB}>done</span>
        </div>
      </div>
      <div className={own ? "p-4 sm:p-5 pt-2 sm:pt-3" : "grid grid-cols-1 lg:grid-cols-3 gap-x-6 gap-y-5 p-4 sm:p-5"}>
        {actions.length > 0 && (
          <Group title={own ? "" : "Close overdue actions"} color={B.red}>
            {shownActions.map(o => {
              const isDone = tickedKeys.has(o.meetingId + o.id)
              return (
                <Item key={o.meetingId + o.id} checked={isDone} tickLabel={isDone ? `Undo: ${o.text}` : `Mark done: ${o.text}`}
                  onTick={() => tickAction(o, isDone)} onOpenRow={() => onOpen("departments", o.meetingId)}
                  title={o.text}
                  meta={<>{own ? null : <>{o.mine ? <strong style={{ color: B.magenta }}>Yours</strong> : who(o.owner) || "No owner"} · </>}{o.dept} · {isDone ? "done" : dueLabel(o.daysLate)}{o.weekNumber !== needs.weekNumber ? ` · Wk ${o.weekNumber}` : ""}</>} />
              )
            })}
            {actions.length > 4 && (
              <li><button type="button" onClick={() => setShowAll(v => !v)} className="cc-plain text-sm font-extrabold py-2 underline underline-offset-4" style={{ ...FB, color: INK }}>{showAll ? "Show fewer" : `Show all ${actions.length}`}</button></li>
            )}
          </Group>
        )}
        {!own && needs.missingDepts.length > 0 && (
          <Group title="Get reports in" color={B.gold}>
            {needs.missingDepts.map(d => (
              <Item key={d.id} checked={false} tickDisabled tickLabel={`${d.name} report: ticks itself once it's written`} onOpenRow={() => onOpen("departments")}
                title={`${d.name} report`} meta="Ticks itself once it's written" />
            ))}
          </Group>
        )}
        {!own && (needs.noHubNumbers || needs.missingHubs.length > 0 || needs.lowHubs.length > 0) && (
          <Group title="Hub numbers" color={B.teal}>
            {needs.noHubNumbers && (
              <Item checked={false} tickDisabled tickLabel="Hub numbers: ticks itself once they're in" onOpenRow={() => onOpen("departments")}
                title="Get this week's hub numbers in" meta={`All ${needs.hubsTotal} hubs are still empty`} />
            )}
            {needs.missingHubs.length > 0 && (
              <Item checked={false} tickDisabled tickLabel="Missing hub numbers: ticks itself once they're in" onOpenRow={() => onOpen("departments")}
                title={`Numbers for ${needs.missingHubs.map(h => h.hub).join(", ")}`} meta="Ticks itself once they're in" />
            )}
            {needs.lowHubs.map(h => {
              const k = `low:${h.community}:${h.hub}`
              const isDone = checks.includes(k)
              return (
                <Item key={k} checked={isDone} tickLabel={`Checked in on ${h.hub}`} onTick={() => toggleCheck(k)} onOpenRow={() => onOpen("numbers")}
                  title={`Check in on ${h.hub}: ${h.now} this week`}
                  meta={<>{h.community} · usually about {h.usual} · <strong style={{ color: B.red }}>down {h.dropPct}%</strong></>} />
              )
            })}
          </Group>
        )}
      </div>
      {!own && onSendBrief && (
        <div className="px-5 pb-4 -mt-1 flex justify-end">
          <button type="button" onClick={onSendBrief} className="cc-plain text-xs font-bold underline underline-offset-4 inline-flex items-center gap-1.5" style={{ ...FB, color: INK }}><Ico name="mail" size={14} /> Send me my Monday to-do now</button>
        </div>
      )}
    </section>
  )
}

function PortalHub({ meeting, firstName, canSeeAdmin, onEnter, onOpenAI, onOpenAdmin, needsYou }: {
  meeting: Meeting; firstName: string; canSeeAdmin: boolean; onEnter: (w: WorldId) => void; onOpenAI: () => void; onOpenAdmin: () => void; needsYou?: React.ReactNode
}) {
  const n = (v: string) => Math.max(0, parseInt(v) || 0)
  const hubs = meeting.impactData.flatMap(c => c.hubs)
  const community = hubs.reduce((a, h) => a + sumHub(h).total, 0)
  const gc = n(meeting.gcCounters.oneOnOnesParents) + n(meeting.gcCounters.oneOnOnesChildren) + n(meeting.gcCounters.groupTherapy) + n(meeting.gcCounters.familyTherapy)
  const reached = community + n(meeting.happySchoolsStudents) + n(meeting.beatMathare) + n(meeting.beatKibera) + gc
  const depts = meeting.departments
  const reported = depts.filter(d => htmlToPlain(d.update)).length
  const actions = depts.flatMap(d => d.actionItems || [])
  const openActions = actions.filter(a => a.status !== "accomplished").length
  const atRisk = depts.filter(d => d.sticker === "hazard").length + actions.filter(a => a.status === "hazard").length
  const hubsFilled = hubs.filter(h => sumHub(h).total > 0).length
  const urgent = meeting.announcements.filter(a => a.isUrgent).length

  // The weekly cycle, worked out from the week's own data (nothing invented).
  const steps = [
    { label: "Updates in",     detail: `${reported}/${depts.length}`,  done: depts.length > 0 && reported === depts.length },
    { label: "Numbers in",     detail: `${hubsFilled}/${hubs.length}`, done: hubs.length > 0 && hubsFilled === hubs.length },
    { label: "Numbers locked", detail: meeting.numbersLocked ? "yes" : "not yet", done: meeting.numbersLocked },
    { label: "Actions closed", detail: `${actions.length - openActions}/${actions.length}`, done: actions.length > 0 && openActions === 0 },
  ]
  const currentIdx = steps.findIndex(s => !s.done)

  const d = new Date(meeting.date + "T00:00:00")
  const dateLabel = isNaN(d.getTime()) ? meeting.date : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })

  return (
    <div className="space-y-8">
      {/* ── Hero ── */}
      <section className="relative">

        <div className="relative flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
          <div className="min-w-0">
            <div className="flex flex-wrap gap-2 mb-3">
              <span className="text-sm font-extrabold px-3.5 py-1 rounded-full" style={{ ...FN, background: B.gold, border: `2.5px solid ${INK}`, color: INK }}>{dateLabel}</span>
              <span className="text-sm font-extrabold px-3.5 py-1 rounded-full" style={{ ...FN, border: `2.5px dashed ${INK}`, color: INK }}>Hi {firstName}!</span>
            </div>
            <h1 className="leading-[0.95] uppercase" style={{ ...FH, color: INK, fontSize: "clamp(60px, 10.5vw, 128px)" }}>
              Week {meeting.weekNumber}{" "}
              <span className="relative inline-block isolate">
                <svg aria-hidden="true" viewBox="0 0 80 80" className="absolute -z-10 pointer-events-none" style={{ width: "1.05em", height: "1.05em", right: "-0.5em", top: "-0.5em" }}>
                  <SunMark cx={40} cy={40} r={22} fill={B.red} stroke={INK} />
                </svg>
                <MmmSticker />
              </span>
            </h1>
            <p className="hidden sm:block mt-4 text-lg font-bold" style={{ ...FB, color: INK }}>Let's move this week forward, one step at a time.</p>
          </div>

          {/* Playful brand shapes (the old "Next up" ticket was here) */}
          <div aria-hidden="true" className="hidden lg:block self-end flex-none">
          <svg aria-hidden="true" viewBox="0 0 360 240" className="w-[300px] pointer-events-none">
            <polygon points="6,214 30,170 54,214" fill={B.teal} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
            <polygon points="58,214 74,184 90,214" fill={B.green} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
            <polyline points={zigzag(20, 26, 6, 18, 12)} fill="none" stroke={B.magenta} strokeWidth="6" strokeLinejoin="round" />
            <path d={spiralPath(200, 206, 2.6, 9)} fill="none" stroke={B.red} strokeWidth="4.5" strokeLinecap="round" />
          </svg>
          </div>
        </div>

        {/* Stepper: the week's cycle */}
        <ol className="relative mt-7 hidden sm:grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="This week's progress">
          {steps.map((s, i) => {
            const current = i === currentIdx
            return (
              <li key={s.label} className="flex items-center gap-3 rounded-full px-4 py-3 min-h-[54px]" style={{ border: `3px solid ${INK}`, background: current ? B.teal : s.done ? "#EDE9F6" : "#fff", color: INK, boxShadow: current ? `5px 5px 0 ${INK}` : "none" }} aria-current={current ? "step" : undefined}>
                <span className="w-7 h-7 rounded-full flex items-center justify-center flex-none text-sm font-extrabold" style={{ border: `2.5px solid ${INK}`, background: "#fff" }}>{s.done ? "✓" : i + 1}</span>
                <span className="flex-1 font-extrabold text-sm sm:text-base leading-tight" style={{ ...FB }}>{s.label}</span>
                <span className="hidden sm:inline text-xs font-bold opacity-70" style={{ ...FN }}>{s.detail}</span>
              </li>
            )
          })}
        </ol>
      </section>

      {needsYou}

      <div style={{ borderTop: `3px solid ${INK}` }} />

      {/* ── Worlds ── */}
      <section>
        <div className="flex items-end justify-between gap-3 mb-4">
          <h2 className="text-4xl uppercase" style={{ ...FH, color: INK }}>Start here</h2>
          <span className="hidden sm:inline text-sm font-bold" style={{ ...FB, color: INK }}>{reached.toLocaleString()} people reached this week</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          <WorldTile big variant={0} {...WORLD_META.announcements} stat={`${meeting.announcements.length} posted${urgent ? ` · ${urgent} urgent` : ""}`} onClick={() => onEnter("announcements")} />
          <WorldTile variant={1} {...WORLD_META.staffing} stat={`${meeting.staffing.entrants.length} joined · ${meeting.staffing.onLeave.length} on leave`} onClick={() => onEnter("staffing")} />
          <WorldTile variant={2} {...WORLD_META.departments} stat={`${reported}/${depts.length} reported${atRisk ? ` · ${atRisk} at risk` : ""}`} onClick={() => onEnter("departments")} />
          <WorldTile variant={3} {...WORLD_META.numbers} stat={`${reached.toLocaleString()} reached`} onClick={() => onEnter("numbers")} />
          <WorldTile variant={0} {...WORLD_META.chat} stat={`${meeting.chatMessages.length} message${meeting.chatMessages.length === 1 ? "" : "s"}`} onClick={() => onEnter("chat")} />
          <WorldTile variant={1} {...WORLD_META.activity} stat={`${(meeting.activityLog || []).length} update${(meeting.activityLog || []).length === 1 ? "" : "s"}`} onClick={() => onEnter("activity")} />
          <WorldTile variant={2} title="AI Assistant" color={B.teal} ink={INK} icon={lightbulbIcon} glyph="spark" blurb="Summaries, agendas and donor emails." stat="10 helpers" onClick={onOpenAI} />
          {canSeeAdmin && <WorldTile variant={3} title="Admin" color={B.indigo} ink="#fff" icon={heartIcon} glyph="shield" blurb="Week logs, stickers, history, CSV export." stat="Admins only" onClick={onOpenAdmin} />}
        </div>

        <h2 className="text-3xl mt-10 mb-4 uppercase" style={{ ...FH, color: INK }}>Coming soon</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
          <WorldTile locked lockLabel="Coming soon" variant={0} title="KPIs" color="#fff" ink={INK} blurb="Targets, owners and progress." />
          <WorldTile locked lockLabel="Coming soon" variant={1} title="Weekly Reports" color="#fff" ink={INK} blurb="Saved, approved weekly reports." />
          <WorldTile locked lockLabel="Coming soon" variant={2} title="Gantt Timeline" color="#fff" ink={INK} blurb="Projects and deadlines on a timeline." />
        </div>
      </section>
    </div>
  )
}

function WorldBanner({ world, onBack, deptMenu }: { world: Exclude<WorldId, "hub">; onBack: () => void; deptMenu?: { items: DeptMenuItem[]; onJump: (id: string) => void } }) {
  const m = WORLD_META[world]
  return (
    <div className="relative rounded-3xl p-6 mb-7 flex items-center gap-4 flex-wrap" style={{ ...CHUNK, backgroundColor: m.color, backgroundImage: PATTERN, color: m.ink }}>
      <TileArt variant={world.length} fg={m.ink === "#fff" ? B.gold : B.cream} />
      <Notches />
      {deptMenu
        ? <DeptJumpMenu items={deptMenu.items} onJump={deptMenu.onJump} glyph={<Ico name={m.glyph} size={24} />} />
        : <span className="relative z-10 w-12 h-12 rounded-2xl flex items-center justify-center flex-none" style={{ background: "#fff", color: INK, border: `2.5px solid ${INK}` }}><Ico name={m.glyph} size={24} /></span>}
      <button type="button" onClick={onBack} className="cc-tile relative z-10 text-sm font-extrabold pl-3 pr-4 py-2 rounded-full inline-flex items-center gap-1.5" style={{ ...FB, background: "#fff", color: INK, border: `2.5px solid ${INK}`, boxShadow: `3px 3px 0 ${INK}` }}><Ico name="hub" size={16} /> Home</button>
      {deptMenu && (
        <button type="button" onClick={() => window.dispatchEvent(new Event("mmm-present"))} title="Show every department's update, photos and videos full screen"
          className="cc-tile relative z-10 text-sm font-extrabold pl-3 pr-4 py-2 rounded-full inline-flex items-center gap-1.5"
          style={{ ...FB, background: B.gold, color: INK, border: `2.5px solid ${INK}`, boxShadow: `3px 3px 0 ${INK}` }}><Ico name="play" size={18} /> Present</button>
      )}
      <div className="relative z-10 min-w-0">
        <h1 className="text-4xl sm:text-5xl leading-none uppercase" style={{ ...FH, ...(m.ink === "#fff" ? { textShadow: `3px 3px 0 ${INK}` } : {}) }}>{m.title}</h1>
      </div>
    </div>
  )
}

export default function ChezaChezaApp() {
  const [root, setRoot] = useState<Root | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [loginEmail, setLoginEmail] = useState(() => { try { return localStorage.getItem("mmm_last_email") || "" } catch { return "" } })
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState("")
  const userEmail = session?.user?.email || ""
  const userEmailRef = useRef("")
  // Everyone's names (profiles table), so people pick names, never type emails.
  const seenEmails = (root?.meetings || []).flatMap(m => [
    ...m.departments.flatMap(d => (d.actionItems || []).map(a => a.owner || "")),
    ...(m.chatMessages || []).map(c => c.sender || ""),
  ])
  const people = usePeopleDirectory(supabase, session?.user?.id, seenEmails)
  userEmailRef.current = userEmail
  const isEmailVerified = !!session
  const [emailError, setEmailError] = useState("")
  const [viewMode, setViewMode] = useState("team")
  // Which "world" of the portal you are in. "hub" is the home screen of tiles.
  const [world, setWorld] = useState<WorldId>("hub")
  // The header stays at the top while you scroll. On phones it shrinks to the
  // top row once you scroll down, so it doesn't take half the screen.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 120)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  useEffect(() => { setProblemArea(viewMode === "admin" ? "admin" : world) }, [world, viewMode])
  function enterWorld(w: WorldId) { setViewMode("team"); setWorld(w); try { window.scrollTo({ top: 0 }) } catch { } }
  // Alerts bell: your own alerts from the notifications table, live.
  const [alerts, setAlerts] = useState<MmmAlert[]>([])
  const [showAlerts, setShowAlerts] = useState(false)
  const unreadAlerts = alerts.filter(a => !a.read_at).length
  // Your role from the profiles table: "admin", "lead" or "staff".
  // "legacy" = your role couldn't be read (e.g. bad connection). Admin stays
  // hidden then: there is no shared password any more.
  const [myRole, setMyRole] = useState<"loading" | "admin" | "lead" | "staff" | "legacy">("loading")
  const [myFullName, setMyFullName] = useState("")
  const canSeeAdmin = myRole === "admin"
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [isCheckedIn, setIsCheckedIn] = useState(false)
  const [syncStatus, setSyncStatus] = useState("Connecting to shared workspace...")
  const [liveUsers, setLiveUsers] = useState(1)
  const [livePeople, setLivePeople] = useState<string[]>([])
  const [savedPulse, setSavedPulse] = useState(0)
  const [showSaved, setShowSaved] = useState(false)
  useEffect(() => {
    if (!savedPulse) return
    setShowSaved(true)
    const t = setTimeout(() => setShowSaved(false), 1800)
    return () => clearTimeout(t)
  }, [savedPulse])
  const [showAI, setShowAI] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [pullOffset, setPullOffset] = useState(0)
  const pullOffsetRef = useRef(0)
  const pullTrackingRef = useRef(false)
  const pullTouchStartYRef = useRef(0)
  const latestRootRef = useRef<Root | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const supabaseReady = useRef(false)
  const isApplyingRemote = useRef(false)
  const localEditInFlight = useRef(false)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const versionRef = useRef(0)
  // The last state we know both this device and the server agreed on. It is the
  // "common ancestor" the merge compares against to tell a real local edit apart
  // from something a teammate changed — this is what makes co-working non-destructive.
  const baseRootRef = useRef<Root | null>(null)

  // Routine typing confirmations flash a small "Saved ✓" sign instead of a pop-up.
  const showSuccessToast = useCallback((msg: string) => {
    if (QUIET_TOAST_RE.test(msg)) { setSavedPulse(Date.now()); return }
    setToastMessage(msg)
  }, [])
  const hasReconciledAfterAuth = useRef(false)

  // Which week YOU are viewing is a per-device choice. Whenever we apply a state
  // that came from the server (a teammate's save, a background poll, initial
  // load), keep THIS device's active week instead of adopting theirs — otherwise
  // switching week logs on one device would drag everyone else's screen along.
  function withLocalActive(incoming: Root): Root {
    const current = latestRootRef.current?.activeMeetingId
    const stillValid = !!current && incoming.meetings.some(m => m.id === current && !m.deleted)
    const withActive = stillValid ? { ...incoming, activeMeetingId: current as string } : incoming
    // Which department cards are open or closed is also YOUR view only: keep it,
    // so a teammate collapsing a card never collapses it on your screen.
    const localMeetings = latestRootRef.current?.meetings
    if (!localMeetings) return withActive
    const openState = new Map<string, boolean>()
    localMeetings.forEach(m => m.departments.forEach(d => openState.set(m.id + "|" + d.id, d.expanded)))
    return {
      ...withActive,
      meetings: withActive.meetings.map(m => ({
        ...m,
        departments: m.departments.map(d => {
          const k = m.id + "|" + d.id
          return openState.has(k) ? { ...d, expanded: openState.get(k) as boolean } : d
        }),
      })),
    }
  }

  async function reconcileWithServer(local: Root) {
    const lastKnownVersion = loadSyncedVersion()
    try {
      const { data, error } = await supabase.from("app_state").select("state, updated_by_session, version").eq("id", 1).maybeSingle()

      if (error) {
        setSyncStatus("Shared sync unavailable. Local changes still active")
        reportProblem("sync", `Workspace did not load: ${error.message}`)
      } else if (data?.state?.meetings) {
        const remoteVersion = (data as any).version ?? 0
        if (remoteVersion > lastKnownVersion) {
          const remoteState = ensureRootFields(data.state as Root)
          versionRef.current = remoteVersion
          saveSyncedVersion(remoteVersion)
          baseRootRef.current = remoteState
          isApplyingRemote.current = true
          setRoot(withLocalActive(remoteState))
          setSyncStatus("Connected to shared workspace")
        } else {
          versionRef.current = remoteVersion
          saveSyncedVersion(remoteVersion)
          baseRootRef.current = ensureRootFields(data.state as Root)
          setSyncStatus("Connected to shared workspace")
          setRoot(prev => (prev ? { ...prev } : prev))
        }
      } else if (data?.state?.impactData) {
        isApplyingRemote.current = true
        setRoot({
          ...local,
          meetings: local.meetings.map(meeting =>
            meeting.id === local.activeMeetingId ? { ...meeting, impactData: data.state.impactData } : meeting
          ),
        })
        setSyncStatus("Connected. Existing attendance restored")
      } else {
        setSyncStatus("Connected. Ready to record updates")
      }
    } catch (e) {
      setSyncStatus("Shared sync unavailable. Local changes still active")
      reportProblem("sync", `Workspace did not load: ${(e as Error)?.message || e}`)
    } finally {
      supabaseReady.current = true
    }
  }

  // Cross-device catch-up. Mobile browsers drop the realtime websocket when the
  // screen sleeps or the tab is backgrounded, so a phone's change can fail to
  // reach a laptop live. This lightweight poll (and the focus/visibility check
  // below) pulls anything newer we missed — but only when we are NOT mid-edit,
  // so it never interrupts typing, and it never triggers a save of its own.
  async function pollForRemoteChanges() {
    if (!supabaseReady.current || localEditInFlight.current) return
    try {
      const { data } = await supabase.from("app_state").select("state, version").eq("id", 1).maybeSingle()
      if (!data?.state?.meetings) return
      const remoteVersion = (data as any).version ?? 0
      if (remoteVersion > versionRef.current) {
        const incoming = ensureRootFields(data.state as Root)
        versionRef.current = remoteVersion
        saveSyncedVersion(remoteVersion)
        baseRootRef.current = incoming
        isApplyingRemote.current = true
        setRoot(withLocalActive(incoming))
        setSyncStatus("Synced the latest from another device")
      }
    } catch { /* offline; the next tick will retry */ }
  }

  useEffect(() => { latestRootRef.current = root }, [root])

  // Look up your role once you're signed in.
  useEffect(() => {
    const uidNow = session?.user?.id
    if (!uidNow) { setMyRole("loading"); setMyFullName(""); return }
    let cancelled = false
    supabase.from("profiles").select("role, full_name").eq("id", uidNow).maybeSingle().then(({ data, error }) => {
      if (cancelled) return
      if (error) { setMyRole("legacy"); return }
      const r = (data as any)?.role
      setMyRole(r === "admin" || r === "lead" ? r : "staff")
      setMyFullName((data as any)?.full_name || "")
    }, () => { if (!cancelled) setMyRole("legacy") })
    return () => { cancelled = true }
  }, [session?.user?.id])

  // If someone isn't allowed in Admin, keep them on the Team view.
  useEffect(() => {
    if (viewMode === "admin" && myRole !== "loading" && !canSeeAdmin) setViewMode("team")
  }, [viewMode, myRole, canSeeAdmin])

  // The live channel connects before sign-in finishes, so tell it who you are
  // once your email is known (this is what lets teammates see your face).
  useEffect(() => {
    if (!userEmail || !channelRef.current) return
    channelRef.current.track({ session: SESSION_ID, user: userEmail, joinedAt: new Date().toISOString() }).catch(() => { })
  }, [userEmail])

  // Load your alerts and listen for new ones while MMM is open.
  useEffect(() => {
    if (!userEmail) { setAlerts([]); return }
    let alive = true
    const me = userEmail.toLowerCase()
    supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(50)
      .then(({ data, error }) => { if (alive && !error && data) setAlerts(data as MmmAlert[]) })
    const ch = supabase.channel(`alerts_${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_email=eq.${me}` }, (payload: any) => {
        const a = payload.new as MmmAlert
        if (!a?.id) return
        setAlerts(prev => prev.some(x => x.id === a.id) ? prev : [a, ...prev].slice(0, 50))
        setToastMessage(`New alert: ${a.title}`)
      })
      .subscribe()
    return () => { alive = false; supabase.removeChannel(ch) }
  }, [userEmail])

  // Tapping a phone alert opens MMM in the right area (?world=chat, or a message
  // from the alert helper when MMM is already open).
  useEffect(() => {
    const go = (w: unknown) => { if (w === "admin") { setViewMode("admin"); return } if (typeof w === "string" && (w === "hub" || w in WORLD_META)) enterWorld(w as WorldId) }
    try {
      const w = new URLSearchParams(window.location.search).get("world")
      if (w) { go(w); window.history.replaceState(null, "", window.location.pathname) }
    } catch { }
    const onMsg = (e: MessageEvent) => { if (e.data?.type === "mmm-open") go(e.data.world) }
    try { navigator.serviceWorker?.addEventListener("message", onMsg) } catch { }
    return () => { try { navigator.serviceWorker?.removeEventListener("message", onMsg) } catch { } }
  }, [])

  async function openAlert(a: MmmAlert) {
    setShowAlerts(false)
    if (!a.read_at) {
      const now = new Date().toISOString()
      setAlerts(prev => prev.map(x => x.id === a.id ? { ...x, read_at: now } : x))
      supabase.from("notifications").update({ read_at: now }).eq("id", a.id).then(() => { })
    }
    if (a.world === "admin") { setViewMode("admin"); return }
    if (a.world && (a.world === "hub" || a.world in WORLD_META)) enterWorld(a.world as WorldId)
  }
  function markAllAlertsRead() {
    const now = new Date().toISOString()
    setAlerts(prev => prev.map(x => x.read_at ? x : { ...x, read_at: now }))
    supabase.from("notifications").update({ read_at: now }).is("read_at", null).then(() => { })
  }

  // Poll every 12s as a safety net for realtime events missed across devices.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return
      pollForRemoteChanges()
    }, 12000)
    return () => clearInterval(id)
  }, [])

  // The instant this tab/device is refocused, pull anything we missed while it
  // was backgrounded or asleep — this is what makes a laptop catch up to a
  // phone the moment you look at it again.
  useEffect(() => {
    function onWake() { if (!document.hidden) pollForRemoteChanges() }
    window.addEventListener("focus", onWake)
    document.addEventListener("visibilitychange", onWake)
    return () => {
      window.removeEventListener("focus", onWake)
      document.removeEventListener("visibilitychange", onWake)
    }
  }, [])

  useEffect(() => {
    function hasAnyUnsavedDraft(): boolean {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)
          if (key && key.startsWith("draft_") && localStorage.getItem(key)) return true
        }
      } catch { /* sandbox */ }
      return false
    }
    function handler(e: BeforeUnloadEvent) {
      if (hasAnyUnsavedDraft()) {
        e.preventDefault()
        e.returnValue = ""
      }
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [])

  useEffect(() => {
    const PULL_TRIGGER_PX = 70
    function onTouchStart(e: TouchEvent) {
      if (window.scrollY <= 0) {
        pullTrackingRef.current = true
        pullTouchStartYRef.current = e.touches[0].clientY
      }
    }
    function onTouchMove(e: TouchEvent) {
      if (!pullTrackingRef.current) return
      const delta = e.touches[0].clientY - pullTouchStartYRef.current
      if (delta > 0 && window.scrollY <= 0) {
        const damped = Math.min(delta * 0.5, 90)
        pullOffsetRef.current = damped
        setPullOffset(damped)
        if (delta > 10 && e.cancelable) e.preventDefault()
      } else {
        pullTrackingRef.current = false
        pullOffsetRef.current = 0
        setPullOffset(0)
      }
    }
    async function onTouchEnd() {
      if (!pullTrackingRef.current) return
      pullTrackingRef.current = false
      const shouldRefresh = pullOffsetRef.current > PULL_TRIGGER_PX
      pullOffsetRef.current = 0
      setPullOffset(0)
      if (shouldRefresh && latestRootRef.current) {
        setRefreshing(true)
        await reconcileWithServer(latestRootRef.current)
        showSuccessToast("Pulled the latest from the shared workspace.")
        setRefreshing(false)
      }
    }
    document.addEventListener("touchstart", onTouchStart, { passive: true })
    document.addEventListener("touchmove", onTouchMove, { passive: false })
    document.addEventListener("touchend", onTouchEnd)
    return () => {
      document.removeEventListener("touchstart", onTouchStart)
      document.removeEventListener("touchmove", onTouchMove)
      document.removeEventListener("touchend", onTouchEnd)
    }
  }, [])

  useEffect(() => {
    if (!session || hasReconciledAfterAuth.current) return
    hasReconciledAfterAuth.current = true
    supabaseReady.current = false
    reconcileWithServer(loadRoot())
  }, [session])

  useEffect(() => {
    const local = loadRoot()
    setRoot(local)
    baseRootRef.current = local
    reconcileWithServer(local)

    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
    })

    try {
      const savedMood = sessionStorage.getItem(MOOD_KEY)
      if (savedMood) setIsCheckedIn(true)
    } catch { /* sandbox */ }

    const channel = supabase
      .channel("app_state_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "app_state" }, (payload: any) => {
        const newState = payload.new?.state
        const senderSession = payload.new?.updated_by_session
        if (typeof payload.new?.version === "number") { versionRef.current = payload.new.version; saveSyncedVersion(payload.new.version) }
        if (newState?.meetings && senderSession !== SESSION_ID) {
          const incoming = ensureRootFields(newState as Root)
          if (localEditInFlight.current) {
            // Don't drop a teammate's update until you save — merge it in LIVE so
            // everyone's screen stays current in real time. Your in-progress edits
            // are preserved by the merge. Capture the base BEFORE setRoot so the
            // updater compares against the correct common ancestor.
            const currentBase = baseRootRef.current
            setRoot(prev => prev ? mergeRoots(currentBase, prev, incoming) : incoming)
            baseRootRef.current = incoming
            setSyncStatus("Teammate's update merged in live")
            return
          }
          isApplyingRemote.current = true
          baseRootRef.current = incoming
          setRoot(withLocalActive(incoming))
        }
      })
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState() as Record<string, { user?: string }[]>
        setLiveUsers(Object.keys(state).length)
        const people = new Set<string>()
        Object.values(state).forEach(list => (list || []).forEach(p => { if (p?.user && p.user !== "anonymous") people.add(p.user) }))
        setLivePeople(Array.from(people))
      })
      .on("presence", { event: "join" }, () => {
        setSyncStatus("A teammate joined the workspace")
        setTimeout(() => setSyncStatus("All changes saved to shared workspace"), 2000)
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({ session: SESSION_ID, user: userEmailRef.current || "anonymous", joinedAt: new Date().toISOString() })
          setSyncStatus("Connected. Live co-working active")
        }
      })

    channelRef.current = channel

    return () => { supabase.removeChannel(channel); authListener.subscription.unsubscribe() }
  }, [])

  // Save: instant local cache + debounced push to shared backend. On a version
  // conflict we MERGE (keep both people's work) and re-save, instead of
  // discarding the local edit.
  useEffect(() => {
    if (!root) return
    saveRoot(root)
    // FIX 1: clear the "this change came from the server, don't re-save it" flag
    // BEFORE the ready check. Previously, if a sync landed while the workspace
    // was still connecting, the flag stayed stuck on and the user's NEXT real
    // edit (e.g. pressing Submit Update) was silently skipped and never reached
    // the server — the next poll then pulled the old copy back over the screen.
    if (isApplyingRemote.current) { isApplyingRemote.current = false; return }
    if (!supabaseReady.current) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    localEditInFlight.current = true
    const attempted = root
    saveTimer.current = setTimeout(async () => {
      // `expected` is the state this save loop last put on screen. If the live
      // state is neither it nor `attempted`, the user edited again meanwhile.
      let expected: Root = attempted
      let superseded = false
      try {
        let stateToSave: Root = attempted

        // Belt-and-suspenders backup: log every attempted save to history so
        // nothing is ever truly unrecoverable, win or lose the version race.
        supabase.from("app_state_history").insert({ state: stateToSave, version: versionRef.current, updated_by_session: SESSION_ID }).then(() => {})

        let saved = false
        for (let attempt = 0; attempt < 6 && !saved; attempt++) {
          // Conditional write: only succeeds if nobody else has saved since we
          // last synced (version still matches).
          const { data, error } = await supabase
            .from("app_state")
            .update({ state: stateToSave, updated_by_session: SESSION_ID, version: versionRef.current + 1, updated_at: new Date().toISOString() })
            .eq("id", 1)
            .eq("version", versionRef.current)
            .select("version")

          if (error) {
            setSyncStatus("Save issue. Your local copy is safe")
            reportProblem("save", `Work did not save: ${error.message}`)
            break
          }
          if (data && data.length > 0) {
            versionRef.current = data[0].version
            saveSyncedVersion(data[0].version)
            baseRootRef.current = stateToSave
            setSyncStatus("All changes saved to shared workspace")
            saved = true
            break
          }

          // Version mismatch — a teammate saved first. Pull their version and
          // MERGE both sets of changes, then try to save the combined result.
          const { data: fresh } = await supabase.from("app_state").select("state, version").eq("id", 1).maybeSingle()
          if (!fresh?.state?.meetings) {
            setSyncStatus("Save issue. Your local copy is safe")
            reportProblem("save", "Work did not save: could not fetch a teammate's newer copy to merge")
            break
          }

          // FIX 2: if the user edited again while we were waiting on the network
          // (e.g. pressed Submit), do NOT overwrite their screen with this older
          // merge and do NOT touch the version. The newer save (already scheduled)
          // will hit the same conflict itself and merge everything correctly.
          const latest = latestRootRef.current
          if (latest !== expected && latest !== attempted) { superseded = true; break }

          const freshState = ensureRootFields(fresh.state as Root)
          const merged = mergeRoots(baseRootRef.current, stateToSave, freshState)
          versionRef.current = (fresh as any).version ?? versionRef.current
          saveSyncedVersion(versionRef.current)
          baseRootRef.current = freshState
          stateToSave = merged
          expected = merged
          // Show the combined result on screen without losing anything, and
          // without re-triggering a competing save from this state change.
          isApplyingRemote.current = true
          setRoot(merged)
          setSyncStatus("Merged a teammate's changes. Saving the combined version…")
          // loop continues and re-attempts the conditional save of `merged`
        }
      } finally {
        // If superseded, the newer scheduled save owns this flag.
        if (!superseded) localEditInFlight.current = false
      }
    }, AUTO_SAVE_DEBOUNCE_MS)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [root])

  if (!root) return (
    <div className="min-h-screen px-4 py-8 max-w-5xl mx-auto space-y-5" style={{ ...FB, background: B.cream, paddingTop: "max(2rem, env(safe-area-inset-top))" }} role="status" aria-live="polite">
      <style>{FONT_IMPORT}</style>
      <span className="sr-only">Loading your workspace</span>
      <div className="flex items-center gap-3"><div className="cc-shimmer h-8 w-40" /><div className="cc-shimmer h-8 w-20" /></div>
      <div className="cc-shimmer h-11 w-64" />
      <div className="cc-shimmer h-28 w-full" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5"><div className="cc-shimmer h-44" /><div className="cc-shimmer h-44" /></div>
      <p className="text-center text-sm font-bold" style={{ color: B.indigo }}>Loading your workspace</p>
    </div>
  )

  const liveMeetings = root.meetings.filter(m => !m.deleted)
  const binnedMeetings = root.meetings.filter(m => m.deleted)
  let activeMeeting = liveMeetings.find(m => m.id === root.activeMeetingId) || liveMeetings[0]

  // Week to-do card on Home: worked out fresh from the week logs (read-only).
  let needsYou: NeedsYou | null = null
  let myTodo: NeedsOverdue[] = []
  try { if (activeMeeting) myTodo = computeMyTodo(liveMeetings as any, activeMeeting as any, userEmail || "", new Date().toLocaleDateString("en-CA")) } catch { myTodo = [] }
  try { if (activeMeeting) needsYou = computeNeedsYou(liveMeetings as any, activeMeeting as any, userEmail || "", new Date().toLocaleDateString("en-CA")) } catch { needsYou = null }
  function openFromNeeds(w: WorldId, meetingId?: string) {
    if (root && meetingId && meetingId !== root.activeMeetingId) setRoot({ ...root, activeMeetingId: meetingId })
    enterWorld(w)
  }
  // Tick on the Home to-do: mark an action Accomplished (or undo back to its
  // old status), exactly like picking it in Departments. Locked departments stay locked.
  function setActionDoneFromTodo(o: NeedsOverdue, done: boolean): boolean {
    if (!root) return false
    const m = root.meetings.find(x => x.id === o.meetingId)
    const dept = m?.departments.find(d => d.id === o.deptId)
    if (!m || !dept) return false
    if (dept.isLocked) { showSuccessToast(`${dept.name} is locked. Unlock it first in Departments.`); return false }
    const status = done ? "accomplished" : (o.status && o.status !== "accomplished" ? o.status : "pending")
    const departments = m.departments.map(d => d.id !== o.deptId ? d : { ...d, actionItems: (d.actionItems || []).map(a => a.id === o.id ? { ...a, status } : a) })
    if (m.id === activeMeeting?.id) { updateActiveMeeting({ departments }); return true }
    const log = [...(m.activityLog || []), { id: uid(), user: userEmail || "", action: "Departmental updates & action items", ts: Date.now() }].slice(-200)
    setRoot({ ...root, meetings: root.meetings.map(x => x.id === m.id ? { ...x, departments, activityLog: log } : x), lastEditedBy: userEmail || root.lastEditedBy, lastEditedAt: new Date().toISOString() })
    return true
  }
  async function sendMeBrief() {
    try {
      const { data, error } = await supabase.functions.invoke("monday-brief", { body: { action: "me" } })
      if (error || !data?.ok) { showSuccessToast("Couldn't send the to-do. Try again later."); return }
      showSuccessToast(data.emailed ? "To-do sent to your bell and email." : "To-do sent to your bell.")
    } catch { showSuccessToast("Couldn't send the to-do. Try again later.") }
  }

  function ensureRootFields(r: Root): Root {
    return { ...r, meetings: r.meetings.map(ensureMeetingFields) }
  }

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault()
    const email = predictLoginEmail(loginEmail)
    if (email !== loginEmail) setLoginEmail(email)
    if (!email.endsWith("@chezachezadance.org")) {
      setEmailError("Access Denied. Only valid @chezachezadance.org workspace addresses are authorized.")
      return
    }
    setEmailError(""); setAuthLoading(true)
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })
    setAuthLoading(false)
    if (error) {
      setEmailError(friendlyAuthError(error.message, "Couldn't send a login code. Try again."))
    } else {
      setOtpSent(true)
      try { localStorage.setItem("mmm_last_email", email) } catch { /* private mode */ }
      rememberLoginEmail(email)
      showSuccessToast(`Code sent to ${email}. Check your inbox.`)
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault()
    const email = completeOrgEmail(loginEmail)
    setEmailError(""); setAuthLoading(true)
    const { error } = await supabase.auth.verifyOtp({ email, token: otpCode.trim(), type: "email" })
    setAuthLoading(false)
    if (error) {
      setEmailError(friendlyAuthError(error.message, "That code didn't work. Check it and try again."))
    } else {
      showSuccessToast("Workspace Access Authorized!")
    }
  }

  function updateActiveMeeting(updates: Partial<Meeting>, opts?: { viewOnly?: boolean }) {
    if (!root || !activeMeeting) return
    if (opts?.viewOnly) {
      // Opening/closing cards: no Activity Log entry and no "last edited by" stamp.
      setRoot({ ...root, meetings: root.meetings.map(m => m.id === activeMeeting.id ? { ...m, ...updates } : m) })
      return
    }
    let finalUpdates = updates
    // Record an audit-trail entry (name + what + time) for meaningful edits.
    // Rapid same-user/same-area edits within 45s collapse into one entry so the
    // log stays readable, and the newest timestamp is kept.
    const label = activityLabel(updates)
    if (label && userEmail) {
      const log = [...(activeMeeting.activityLog || [])]
      const now = Date.now()
      const last = log[log.length - 1]
      if (last && last.user === userEmail && last.action === label && now - last.ts < 45000) {
        log[log.length - 1] = { ...last, ts: now }
      } else {
        log.push({ id: uid(), user: userEmail, action: label, ts: now })
      }
      finalUpdates = { ...updates, activityLog: log.slice(-200) }
    }
    const updatedMeetings = root.meetings.map(m => m.id === activeMeeting.id ? { ...m, ...finalUpdates } : m)
    setRoot({ ...root, meetings: updatedMeetings, lastEditedBy: userEmail || root.lastEditedBy, lastEditedAt: new Date().toISOString() })
  }

  function handleSpawnWeek(wkNum: number, dateStr: string) {
    if (!root) return
    const newM = createMeeting(wkNum, root.settings.departments as any, dateStr)
    setRoot({ ...root, meetings: [newM, ...root.meetings], activeMeetingId: newM.id })
  }

  function handleDeleteMeeting(id: string) {
    if (!root) return
    if (liveMeetings.length <= 1) { showSuccessToast("Cannot delete the last remaining week log."); return }
    const updated = root.meetings.map(m => m.id === id ? { ...m, deleted: true } : m)
    const stillLive = updated.filter(m => !m.deleted)
    const newActive = id === root.activeMeetingId ? stillLive[0].id : root.activeMeetingId
    setRoot({ ...root, meetings: updated, activeMeetingId: newActive })
    showSuccessToast("Moved to the bin. Restore it anytime from there.")
  }

  function handleRestoreMeeting(id: string) {
    if (!root) return
    setRoot({ ...root, meetings: root.meetings.map(m => m.id === id ? { ...m, deleted: false } : m) })
    showSuccessToast("Week log restored.")
  }

  function handlePermanentDelete(id: string) {
    if (!root) return
    setRoot({ ...root, meetings: root.meetings.filter(m => m.id !== id) })
    showSuccessToast("Permanently deleted.")
  }

  function handleRestoreFromHistory(historicalState: Root) {
    setRoot(ensureRootFields(historicalState))
  }

  // Departments list for the menus (banner button and the header's side menu).
  const deptMenuItems: DeptMenuItem[] = (activeMeeting?.departments || []).map(d => {
    const rn = REGION_COMMUNITY_MAP[d.id]
    const cm = rn ? activeMeeting!.impactData.find(c => c.name === rn) : null
    const st = SC[d.sticker || "pending"] || SC.pending
    return { id: d.id, name: d.name, color: cm ? cm.color : (DEPT_COLORS[d.id] || B.indigo), iconSrc: DEPT_ILLUSTRATED_ICONS[d.id], emoji: d.iconKey, status: st.label, statusColor: st.text, actions: d.actionItems?.length || 0, locked: !!d.isLocked }
  })
  function jumpToDept(id: string) {
    if (!activeMeeting) return
    const wasHere = viewMode !== "admin" && world === "departments"
    if (!wasHere) enterWorld("departments")
    updateActiveMeeting({ departments: activeMeeting.departments.map(d => d.id === id ? { ...d, expanded: true } : d) }, { viewOnly: true })
    const go = () => document.getElementById(`dept-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
    // Scroll, then once more after photos and the header have settled.
    setTimeout(go, wasHere ? 80 : 350)
    setTimeout(go, wasHere ? 900 : 1200)
  }

  function toggleNumbersLock() {
    if (!activeMeeting) return
    updateActiveMeeting({ numbersLocked: !activeMeeting.numbersLocked })
    showSuccessToast(activeMeeting.numbersLocked ? "Attendance numbers unlocked." : "Attendance numbers locked.")
  }

  return (
    <PeopleContext.Provider value={people}>
    <div className="cc-app min-h-screen pb-28 sm:pb-20 relative" style={{ ...FB, background: B.cream, overflowX: "clip", paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }}>
      <style>{FONT_IMPORT}</style>
      {(pullOffset > 0 || refreshing) && isEmailVerified && (
        <div
          className="fixed top-0 left-0 right-0 z-40 flex items-center justify-center pointer-events-none transition-all"
          style={{ height: refreshing ? 44 : pullOffset, opacity: Math.min((refreshing ? 44 : pullOffset) / 40, 1) }}
        >
          <span className={`inline-flex ${refreshing || pullOffset > 70 ? "animate-spin" : ""}`} style={{ color: B.indigo }}><Ico name="refresh" size={22} /></span>
        </div>
      )}
      {toastMessage && <SuccessToast message={toastMessage} onClose={() => setToastMessage(null)} />}
      {showAlerts && <AlertsPanel alerts={alerts} userEmail={userEmail} onOpen={openAlert} onMarkAllRead={markAllAlertsRead} onClose={() => setShowAlerts(false)} />}
      {showAI && <AISummaryPanel meeting={activeMeeting} root={root} currentUser={userEmail} onClose={() => setShowAI(false)} />}

      {!isEmailVerified ? (
        <div className="min-h-screen relative overflow-hidden flex items-center" style={{ background: B.cream }}>
          <PortalBackdrop />
          <div className="relative z-10 w-full max-w-6xl mx-auto px-5 py-8 sm:py-12 grid lg:grid-cols-[1.15fr_1fr] gap-7 sm:gap-10 items-center" style={{ paddingTop: "max(2rem, env(safe-area-inset-top))", paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
            {/* Big welcome, in the same voice as the hub */}
            <div className="text-center lg:text-left">
              <div className="hidden sm:flex flex-wrap gap-2 justify-center lg:justify-start mb-3 sm:mb-4">
                <span className="text-sm font-extrabold px-3.5 py-1 rounded-full" style={{ ...FN, background: "#fff", border: `2.5px solid ${INK}`, color: INK }}>ChezaCheza Dance Foundation</span>
                <span className="text-sm font-extrabold px-3.5 py-1 rounded-full" style={{ ...FN, border: `2.5px dashed ${INK}`, color: INK }}>Team only</span>
              </div>
              <h1 className="leading-[0.95] uppercase" style={{ ...FH, color: INK, fontSize: "clamp(40px, 8.5vw, 108px)" }}>
                Welcome to <MmmSticker />
              </h1>
              <p className="mt-4 sm:mt-6 text-lg sm:text-xl font-bold max-w-md mx-auto lg:mx-0" style={{ ...FB, color: INK }}>One working space for the team</p>
            </div>

            {/* Sign-in card */}
            <div className="cc-pop cc-login-card relative bg-white rounded-3xl p-6 sm:p-9 w-full max-w-md mx-auto space-y-5 sm:space-y-6" style={{ ...CHUNK, boxShadow: `10px 10px 0 ${INK}` }}>
              <div className="flex items-center gap-4">
                <div className="w-full">
                  <img src={logoImg} alt="ChezaCheza Dance Foundation" className="h-8 sm:h-10 max-w-full w-auto object-contain" />
                  <h2 className="text-3xl leading-none uppercase mt-4" style={{ ...FH, color: INK }}>{otpSent ? "Check your email" : "Sign in"}</h2>
                </div>
              </div>

            {!otpSent ? (
              <form onSubmit={handleSendCode} className="space-y-4 text-left">
                <div>
                  <label className="block text-sm font-extrabold mb-1.5" style={{ ...FB, color: INK }}>Your name</label>
                  <OrgEmailInput className="w-full text-base rounded-2xl px-4 py-3 bg-white text-gray-900 focus:outline-none font-semibold transition-shadow" style={{ border: `3px solid ${INK}` }} onFocus={e => e.target.style.boxShadow = `4px 4px 0 ${B.teal}`} onBlur={e => e.target.style.boxShadow = "none"} value={loginEmail} onChange={setLoginEmail} />
                </div>
                {emailError && <div className="p-3 rounded-2xl text-sm font-bold flex items-center gap-2" style={{ background: "#fff0ee", border: `3px solid ${B.red}`, color: B.red }}><Ico name="alert" size={18} /> {emailError}</div>}
                <button type="submit" disabled={authLoading} className="cc-tile cc-login-btn w-full text-white rounded-full py-3.5 text-lg tracking-wide disabled:opacity-50" style={{ ...CHUNK, boxShadow: `5px 5px 0 ${INK}`, background: B.magenta, ...FH }}>{authLoading ? "Sending Code..." : "Send Login Code"}</button>
              </form>
            ) : (
              <form onSubmit={handleVerifyCode} className="space-y-4 text-left">
                <div>
                  <label className="block text-sm font-extrabold mb-1" style={{ ...FB, color: INK }}>Your 6-digit code</label>
                  <p className="text-xs font-medium mb-3" style={{ color: "#6b6790" }}>Sent to {completeOrgEmail(loginEmail)}. Check your inbox (and spam folder).</p>
                  <OtpBoxes value={otpCode} onChange={setOtpCode} disabled={authLoading} />
                </div>
                {emailError && <div className="p-3 rounded-2xl text-sm font-bold flex items-center gap-2" style={{ background: "#fff0ee", border: `3px solid ${B.red}`, color: B.red }}><Ico name="alert" size={18} /> {emailError}</div>}
                <button type="submit" disabled={authLoading || otpCode.length < 6} className="cc-tile cc-login-btn w-full text-white rounded-full py-3.5 text-lg tracking-wide disabled:opacity-50" style={{ ...CHUNK, boxShadow: `5px 5px 0 ${INK}`, background: B.magenta, ...FH }}>{authLoading ? "Verifying..." : "Enter Workspace"}</button>
                <button type="button" onClick={() => { setOtpSent(false); setOtpCode(""); setEmailError("") }} className="w-full text-sm font-bold underline underline-offset-4" style={{ color: INK }}>Use a different email</button>
              </form>
            )}


              <p className="text-xs font-semibold" style={{ ...FB, color: "#6b6790" }}>Just your name: we add @chezachezadance.org for you.</p>
            </div>
          </div>
        </div>
      ) : !isCheckedIn ? (
        <GreetingScreen userName={userEmail} onCheckIn={() => setIsCheckedIn(true)} />
      ) : (
        <>
          <header className="sticky top-0 z-40" style={{ background: B.cream, borderBottom: `3px solid ${B.indigo}`, paddingTop: "env(safe-area-inset-top)" }}>
            <div className="max-w-6xl mx-auto px-4 py-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 pb-2 sm:pb-3" style={{ borderBottom: `2px dashed ${B.indigo}33` }}>
                <div className="flex items-center gap-3 min-w-0">
                  {activeMeeting && <DeptJumpMenu
                    title="Menu"
                    items={deptMenuItems}
                    onJump={jumpToDept}
                    glyph={null}
                    areas={WORLD_CHIPS.map((c): AreaMenuItem => ({ id: c.id, label: c.label, color: c.color, current: viewMode !== "admin" && world === c.id, icon: <span style={{ color: [B.indigo, B.magenta, B.red].includes(c.color) ? "#fff" : B.indigo, display: "inline-flex" }}><Ico name={c.glyph} size={15} /></span> }))}
                    onArea={id => enterWorld(id as WorldId)}
                    trigger={(open, ref) => (
                      <button ref={ref} type="button" onClick={open} title="Menu: areas and departments" aria-label="Open menu"
                        className="cc-tile cc-plain h-11 w-11 rounded-xl flex items-center justify-center flex-none"
                        style={{ background: B.indigo, color: "#fff", border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.gold}` }}>
                        <Ico name="menu" size={20} />
                      </button>
                    )}
                  />}
                  <img src={logoImg} alt="ChezaCheza" className="h-[18px] sm:h-7 w-auto object-contain flex-none" />
                  <span className="text-[22px] leading-none flex-none"><MmmSticker tilt={-4} /></span>
                  <div className="min-w-0 ml-1">
                    <h1 className="hidden sm:block text-lg leading-none uppercase" style={{ ...FH, color: B.indigo }}>Workspace</h1>
                    <span className="text-xs text-gray-600 font-semibold flex items-center gap-1.5 sm:mt-1">
                      <Avatar email={userEmail} size={18} />
                      <strong className="truncate" style={{ color: B.indigo }}>{myFullName || userEmail}</strong>{myRole === "admin" && <span className="hidden sm:inline ml-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full" style={{ background: B.gold, color: B.indigo, border: `1.5px solid ${B.indigo}` }}>Admin</span>}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <IcoButton name="refresh" label="Refresh: pull the latest saved data" bg={B.teal} spin={refreshing} disabled={refreshing}
                    onClick={async () => { setRefreshing(true); await reconcileWithServer(root); showSuccessToast("Pulled the latest from the shared workspace."); setRefreshing(false) }} />
                  <IcoButton name="spark" label="AI Assistant" bg={B.gold} onClick={() => setShowAI(true)} />
                  <div className="relative">
                    <IcoButton name="bell" label={unreadAlerts > 0 ? `Alerts: ${unreadAlerts} new` : "Alerts"} onClick={() => setShowAlerts(true)} />
                    {unreadAlerts > 0 && (
                      <span className="cc-pop pointer-events-none absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1 rounded-full flex items-center justify-center text-[11px] font-extrabold" style={{ background: B.magenta, color: "#fff", border: `2px solid ${B.indigo}`, ...FB }}>{unreadAlerts > 9 ? "9+" : unreadAlerts}</span>
                    )}
                  </div>
                  <div
                    className="h-10 flex items-center gap-1.5 pl-1.5 pr-2.5 rounded-xl bg-white"
                    style={{ border: `2.5px solid ${B.indigo}` }}
                    title={livePeople.length > 0 ? `Here now: ${livePeople.map(firstNameOf).join(", ")}` : "Number of people currently editing"}
                  >
                    {livePeople.length > 0 ? (
                      <div className="flex -space-x-2">
                        {livePeople.slice(0, 4).map(email => (
                          <div key={email} className="rounded-full ring-2 ring-white"><Avatar email={email} size={22} /></div>
                        ))}
                        {livePeople.length > 4 && (
                          <div className="w-[22px] h-[22px] rounded-full ring-2 ring-white bg-gray-200 text-gray-600 text-[9px] font-bold flex items-center justify-center">+{livePeople.length - 4}</div>
                        )}
                      </div>
                    ) : (
                      <span className="w-2 h-2 ml-1 rounded-full bg-emerald-500 animate-pulse" />
                    )}
                    <span className="text-[11px] font-extrabold" style={{ color: B.indigo }}>{Math.max(liveUsers, livePeople.length)} here</span>
                  </div>
                  {canSeeAdmin && <IcoButton name={viewMode === "admin" ? "people" : "shield"} label={viewMode === "admin" ? "Go back to the Team Editor view" : "Open the Executive Admin view"} bg={viewMode === "admin" ? B.indigo : "#fff"} color={viewMode === "admin" ? "#fff" : B.indigo} onClick={() => setViewMode(viewMode === "admin" ? "team" : "admin")}>
                    <span className="pr-0.5 hidden sm:inline">{viewMode === "admin" ? "Team View" : "Admin"}</span>
                  </IcoButton>}
                  <IcoButton name="logout" label="Log Out" onClick={async () => { await supabase.auth.signOut(); try { sessionStorage.removeItem(MOOD_KEY) } catch { } setIsCheckedIn(false); setLoginEmail(""); setOtpSent(false); setOtpCode("") }} />
                </div>
              </div>

              <div className={`${scrolled ? "hidden sm:flex" : "flex"} items-center justify-between pt-2`}>
                <div className="flex items-center gap-2">
                  <span className="hidden sm:inline text-sm uppercase" style={{ ...FH, color: B.indigo }}>Active log</span>
                  <select className="text-xs font-extrabold rounded-full px-3 py-1.5 cursor-pointer" style={{ background: B.gold, color: B.indigo }} value={activeMeeting.id} onChange={e => setRoot({ ...root, activeMeetingId: e.target.value })}>
                    {liveMeetings.map(m => <option key={m.id} value={m.id}>Week {m.weekNumber} Log ({m.date})</option>)}
                  </select>
                </div>
                <span className="text-[11px] font-bold flex items-center gap-1.5" style={{ ...FB, color: B.indigo }}>
                  {showSaved ? (
                    <span className="cc-pop px-2.5 py-0.5 rounded-full font-extrabold inline-flex items-center gap-1" style={{ background: B.green, color: B.indigo, border: `2px solid ${B.indigo}` }}><Ico name="check" size={12} stroke={3.2} /> Saved</span>
                  ) : (
                    /(unavailable|issue)/i.test(syncStatus) ? (
                      <span className="px-2.5 py-0.5 rounded-full font-extrabold inline-flex items-center gap-1" style={{ background: B.gold, color: B.indigo, border: `2px solid ${B.indigo}` }}><Ico name="alert" size={12} stroke={3} /> {syncStatus}</span>
                    ) : null
                  )}
                </span>
              </div>

              <nav className={`cc-chips ${scrolled ? "hidden sm:flex" : "flex"} items-center gap-2 pt-3 pb-1 overflow-x-auto`} aria-label="Worlds">
                {WORLD_CHIPS.map(chip => {
                  const on = viewMode !== "admin" && world === chip.id
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => enterWorld(chip.id)}
                      aria-current={on ? "page" : undefined}
                      className="flex-none flex items-center gap-1.5 text-xs font-extrabold pl-2 pr-3.5 py-1.5 rounded-full transition-all hover:-translate-y-0.5"
                      style={{ border: `2.5px solid ${B.indigo}`, background: on ? B.indigo : "#fff", color: on ? "#fff" : B.indigo, boxShadow: on ? `3px 3px 0 ${B.gold}` : "none", ...FB }}
                    >
                      <span className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: chip.color, color: [B.indigo, B.magenta, B.red].includes(chip.color) ? "#fff" : B.indigo, border: `1.5px solid ${on ? "#fff" : B.indigo}` }}><Ico name={chip.glyph} size={13} stroke={2.6} /></span>
                      {chip.label}
                    </button>
                  )
                })}
              </nav>
            </div>
          </header>

          <main className={`${viewMode !== "admin" && world === "hub" ? "max-w-6xl" : "max-w-5xl"} mx-auto px-4 py-8`}>
            {viewMode === "admin" && canSeeAdmin ? (
              <EnhancedAdminPanel
                meeting={activeMeeting}
                onUpdateMeeting={updateActiveMeeting}
                onSpawnWeek={handleSpawnWeek}
                onDeleteMeeting={handleDeleteMeeting}
                onRestoreMeeting={handleRestoreMeeting}
                onPermanentDelete={handlePermanentDelete}
                onRestoreFromHistory={handleRestoreFromHistory}
                triggerToast={showSuccessToast}
                currentUser={userEmail}
                liveMeetings={liveMeetings}
                binnedMeetings={binnedMeetings}
                onToggleNumbersLock={toggleNumbersLock}
                isNamedAdmin={myRole === "admin"}
                teamTodo={<>
                  {myRole === "admin" && <AppHealthCard supabase={supabase} nameFor={(e: string) => nameFor(people, e)} />}
                  {needsYou && <NeedsYouCard needs={needsYou} onOpen={openFromNeeds} onSendBrief={sendMeBrief} onSetActionDone={setActionDoneFromTodo} />}
                </>}
              />
            ) : (
              <>
                {world === "hub" && (
                  <PortalHub
                    meeting={activeMeeting}
                    firstName={(myFullName || "").split(" ")[0] || firstNameOf(userEmail)}
                    canSeeAdmin={canSeeAdmin}
                    onEnter={enterWorld}
                    onOpenAI={() => setShowAI(true)}
                    onOpenAdmin={() => { setViewMode("admin"); try { window.scrollTo({ top: 0 }) } catch { } }}
                    needsYou={needsYou && <NeedsYouCard needs={needsYou} mine={myTodo} onOpen={openFromNeeds} onSetActionDone={setActionDoneFromTodo} />}
                  />
                )}
                {world !== "hub" && <WorldBanner world={world} onBack={() => enterWorld("hub")} deptMenu={world === "departments" ? { items: deptMenuItems, onJump: jumpToDept } : undefined} />}

                {world === "numbers" && <MainCounterSection meeting={activeMeeting} impactData={activeMeeting.impactData} />}

                {world === "announcements" && <AnnouncementsSection announcements={activeMeeting.announcements} onChange={announcements => updateActiveMeeting({ announcements })} currentUser={userEmail} triggerToast={showSuccessToast} />}

                {world === "activity" && <ActivityLogSection activityLog={activeMeeting.activityLog || []} />}

                {world === "chat" && <TeamChatSection messages={activeMeeting.chatMessages} onChange={chatMessages => updateActiveMeeting({ chatMessages })} currentUser={userEmail} triggerToast={showSuccessToast} />}

                {world === "staffing" && <StaffingSection staffing={activeMeeting.staffing} onChange={staffing => updateActiveMeeting({ staffing })} triggerToast={showSuccessToast} />}

                {world === "departments" && <DepartmentSection
                  departments={activeMeeting.departments}
                  onChange={depts => updateActiveMeeting({ departments: depts })}
                  onViewChange={depts => updateActiveMeeting({ departments: depts }, { viewOnly: true })}
                  currentUser={userEmail}
                  triggerToast={showSuccessToast}
                  meeting={activeMeeting}
                  onCounterChange={updateActiveMeeting}
                  impactData={activeMeeting.impactData}
                  onImpactChange={data => updateActiveMeeting({ impactData: data })}
                />}
              </>
            )}
          </main>

          {showSaved && (
            <div className="sm:hidden fixed left-1/2 -translate-x-1/2 z-40 cc-pop px-4 py-2 rounded-full font-extrabold text-sm inline-flex items-center gap-1.5" role="status" style={{ bottom: "calc(84px + env(safe-area-inset-bottom))", background: B.green, color: "#2B2659", border: `2.5px solid ${B.indigo}`, boxShadow: `3px 3px 0 ${B.indigo}`, ...FB }}><Ico name="check" size={16} stroke={3.2} /> Saved</div>
          )}

          <nav className="sm:hidden fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5" aria-label="Main areas" style={{ background: B.cream, borderTop: `3px solid ${B.indigo}`, paddingBottom: "env(safe-area-inset-bottom)" }}>
            {([
              { id: "hub", label: "Home", glyph: "hub", color: B.teal },
              { id: "announcements", label: "News", glyph: "megaphone", color: B.gold },
              { id: "departments", label: "Depts", glyph: "layers", color: B.indigo },
              { id: "numbers", label: "Numbers", glyph: "chart", color: B.magenta },
              { id: "chat", label: "Chat", glyph: "chat", color: B.green },
            ] as { id: WorldId; label: string; glyph: IcoName; color: string }[]).map(t => {
              const on = viewMode !== "admin" && world === t.id
              return (
                <button key={t.id} type="button" onClick={() => enterWorld(t.id)} aria-current={on ? "page" : undefined}
                  className="cc-plain flex flex-col items-center justify-center gap-0.5 min-h-[60px] text-[12px] font-extrabold" style={{ ...FB, color: B.indigo }}>
                  <span className="w-11 h-7 rounded-full inline-flex items-center justify-center" style={{ background: on ? t.color : "transparent", color: on && (t.color === B.indigo || t.color === B.magenta) ? "#fff" : B.indigo, border: on ? `2px solid ${B.indigo}` : "2px solid transparent" }}><Ico name={t.glyph} size={18} /></span>
                  {t.label}
                </button>
              )
            })}
          </nav>
        </>
      )}
    </div>
    </PeopleContext.Provider>
  )
}
