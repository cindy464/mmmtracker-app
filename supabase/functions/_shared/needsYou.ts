// The week's to-do (once called "Needs you"): what a manager should look at this week, worked out from the
// workspace data. Read-only: it never changes anything.
// Shared by the app's Home card (src/App.tsx) and the Monday summary
// (supabase/functions/monday-brief), so both always say the same thing.

type NHub = { name: string; junior?: string; senior?: string }
type NCommunity = { name: string; hubs: NHub[] }
type NAction = { id: string; text: string; owner: string; deadline: string; status: string }
type NDept = { id: string; name: string; update: string; actionItems?: NAction[]; isLocked?: boolean }
export type NMeeting = { id: string; weekNumber: number; date: string; deleted?: boolean; departments: NDept[]; impactData: NCommunity[] }

export interface NeedsOverdue { id: string; text: string; owner: string; deadline: string; daysLate: number; dept: string; deptId: string; meetingId: string; weekNumber: number; mine: boolean; status: string; locked: boolean }
export interface NeedsLowHub { hub: string; community: string; now: number; usual: number; dropPct: number }
export interface NeedsYou {
  weekNumber: number
  overdue: NeedsOverdue[]           // newest copy of each open item that is past its deadline
  missingDepts: { id: string; name: string }[]
  hubsTotal: number
  missingHubs: { hub: string; community: string }[]   // only when some hubs have numbers in
  noHubNumbers: boolean             // nobody has entered hub numbers yet this week
  lowHubs: NeedsLowHub[]            // well below their usual (last 3 weeks with numbers)
  count: number                     // how many things need attention in total
}

const LOOKBACK_WEEKS = 4   // overdue items from this week and the 3 before it
const LOW_SHARE = 0.75     // a hub is "low" under 75% of its usual
const MIN_USUAL = 10       // ignore hubs that are usually tiny

function plain(html: string): string {
  return String(html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
}
function num(v: unknown): number { return Math.max(0, parseInt(String(v ?? "")) || 0) }
function hubTotal(h: NHub): number { return num(h.junior) + num(h.senior) }
function dayNumber(iso: string): number { return Math.floor(new Date(iso + "T00:00:00Z").getTime() / 86400000) }

export function computeNeedsYou(meetings: NMeeting[], active: NMeeting, me: string, todayIso: string): NeedsYou {
  const live = meetings.filter(m => !m.deleted).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const idx = Math.max(0, live.findIndex(m => m.id === active.id))
  const recent = live.slice(idx, idx + LOOKBACK_WEEKS)
  const earlier = live.slice(idx + 1)
  const today = dayNumber(todayIso)
  const meLower = (me || "").toLowerCase()

  // 1. Overdue action items. Items are often copied week to week, so keep
  // only the newest copy of the same text + owner.
  const seen = new Set<string>()
  const overdue: NeedsOverdue[] = []
  for (const m of recent) {
    for (const d of m.departments || []) {
      for (const a of d.actionItems || []) {
        if (!a || !plain(a.text)) continue
        // Newest copy decides: if it's done (or not late), older copies don't count.
        const key = `${plain(a.text).toLowerCase()}|${(a.owner || "").toLowerCase()}`
        if (seen.has(key)) continue
        seen.add(key)
        if (a.status === "accomplished" || !a.deadline || !/^\d{4}-\d{2}-\d{2}$/.test(a.deadline)) continue
        const late = today - dayNumber(a.deadline)
        if (late <= 0) continue
        overdue.push({ id: a.id, text: plain(a.text), owner: a.owner || "", deadline: a.deadline, daysLate: late, dept: d.name, deptId: d.id, meetingId: m.id, weekNumber: m.weekNumber, mine: !!meLower && (a.owner || "").toLowerCase() === meLower, status: a.status || "pending", locked: !!d.isLocked })
      }
    }
  }
  overdue.sort((a, b) => (Number(b.mine) - Number(a.mine)) || (b.daysLate - a.daysLate))

  // 2. Departments with no report yet this week.
  const missingDepts = (active.departments || []).filter(d => !plain(d.update)).map(d => ({ id: d.id, name: d.name }))

  // 3. Hub numbers: missing this week, and hubs well below their usual.
  const hubsNow = (active.impactData || []).flatMap(c => (c.hubs || []).map(h => ({ community: c.name, hub: h.name, total: hubTotal(h) })))
  const filled = hubsNow.filter(h => h.total > 0).length
  const noHubNumbers = hubsNow.length > 0 && filled === 0
  const missingHubs = filled > 0 ? hubsNow.filter(h => h.total === 0).map(h => ({ hub: h.hub, community: h.community })) : []
  const lowHubs: NeedsLowHub[] = []
  for (const h of hubsNow) {
    if (h.total === 0) continue
    const past: number[] = []
    for (const m of earlier) {
      const c = (m.impactData || []).find(c => c.name === h.community)
      const ph = c?.hubs?.find(x => x.name === h.hub)
      const t = ph ? hubTotal(ph) : 0
      if (t > 0) past.push(t)
      if (past.length === 3) break
    }
    if (!past.length) continue
    const usual = Math.round(past.reduce((s, t) => s + t, 0) / past.length)
    if (usual >= MIN_USUAL && h.total < usual * LOW_SHARE) {
      lowHubs.push({ hub: h.hub, community: h.community, now: h.total, usual, dropPct: Math.round((1 - h.total / usual) * 100) })
    }
  }
  lowHubs.sort((a, b) => b.dropPct - a.dropPct)

  const count = overdue.length + missingDepts.length + (noHubNumbers ? 1 : missingHubs.length) + lowHubs.length
  return { weekNumber: active.weekNumber, overdue, missingDepts, hubsTotal: hubsNow.length, missingHubs, noHubNumbers, lowHubs, count }
}

// One person's own to-do: their open action items (not Accomplished) from this
// week and the 3 before it, newest copy only. daysLate > 0 = overdue,
// <= 0 = due in that many days, NaN = no deadline. Overdue first, then by deadline.
export function computeMyTodo(meetings: NMeeting[], active: NMeeting, me: string, todayIso: string): NeedsOverdue[] {
  const meLower = (me || "").toLowerCase()
  if (!meLower) return []
  const live = meetings.filter(m => !m.deleted).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const idx = Math.max(0, live.findIndex(m => m.id === active.id))
  const today = dayNumber(todayIso)
  const seen = new Set<string>()
  const out: NeedsOverdue[] = []
  for (const m of live.slice(idx, idx + LOOKBACK_WEEKS)) {
    for (const d of m.departments || []) {
      for (const a of d.actionItems || []) {
        if (!a || !plain(a.text) || (a.owner || "").trim().toLowerCase() !== meLower) continue
        const key = plain(a.text).toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        if (a.status === "accomplished") continue
        const hasDate = !!a.deadline && /^\d{4}-\d{2}-\d{2}$/.test(a.deadline)
        out.push({ id: a.id, text: plain(a.text), owner: a.owner || "", deadline: a.deadline || "", daysLate: hasDate ? today - dayNumber(a.deadline) : NaN, dept: d.name, deptId: d.id, meetingId: m.id, weekNumber: m.weekNumber, mine: true, status: a.status || "pending", locked: !!d.isLocked })
      }
    }
  }
  const rank = (o: NeedsOverdue) => isNaN(o.daysLate) ? -1e9 : o.daysLate
  return out.sort((a, b) => rank(b) - rank(a))
}

// Plain-text Monday summary, used for the alert body and the email.
export function needsYouSummary(n: NeedsYou): { title: string; body: string } {
  if (n.count === 0) return { title: `Week ${n.weekNumber} to-do: all done`, body: "Nothing overdue, every department has reported and hub numbers look normal." }
  const lines: string[] = []
  if (n.overdue.length) {
    lines.push(`Close ${n.overdue.length} overdue action${n.overdue.length === 1 ? "" : "s"}:`)
    for (const o of n.overdue.slice(0, 5)) lines.push(`• ${o.text}${o.owner ? ` (${o.owner.split("@")[0]})` : ""}, ${o.daysLate} day${o.daysLate === 1 ? "" : "s"} late`)
    if (n.overdue.length > 5) lines.push(`• and ${n.overdue.length - 5} more`)
  }
  if (n.missingDepts.length) lines.push(`Get ${n.missingDepts.length} report${n.missingDepts.length === 1 ? "" : "s"} in: ${n.missingDepts.map(d => d.name).join(", ")}`)
  if (n.noHubNumbers) lines.push("Get this week's hub numbers in.")
  else if (n.missingHubs.length) lines.push(`Get numbers in for: ${n.missingHubs.map(h => h.hub).join(", ")}`)
  if (n.lowHubs.length) lines.push(`Check in on low attendance: ${n.lowHubs.map(h => `${h.hub} ${h.now} (usually ${h.usual})`).join(", ")}`)
  return { title: `Week ${n.weekNumber} to-do: ${n.count} thing${n.count === 1 ? "" : "s"} to tick off`, body: lines.join("\n") }
}

// Everyone who owns an open action item in the recent weeks (lower-case emails).
export function todoOwners(meetings: NMeeting[], active: NMeeting): string[] {
  const live = meetings.filter(m => !m.deleted).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const idx = Math.max(0, live.findIndex(m => m.id === active.id))
  const out = new Set<string>()
  for (const m of live.slice(idx, idx + LOOKBACK_WEEKS))
    for (const d of m.departments || [])
      for (const a of d.actionItems || [])
        if (a && plain(a.text) && a.status !== "accomplished" && a.owner) out.add(a.owner.trim().toLowerCase())
  return [...out]
}

// Plain-text Monday message for one person's own to-do.
export function myTodoSummary(items: NeedsOverdue[], weekNumber: number): { title: string; body: string } {
  const late = items.filter(o => o.daysLate > 0).length
  const lines = items.slice(0, 8).map(o => {
    const when = isNaN(o.daysLate) ? "" : o.daysLate > 0 ? `, ${o.daysLate} day${o.daysLate === 1 ? "" : "s"} late` : o.daysLate === 0 ? ", due today" : `, due in ${-o.daysLate} day${o.daysLate === -1 ? "" : "s"}`
    return `• ${o.text} (${o.dept}${when})`
  })
  if (items.length > 8) lines.push(`• and ${items.length - 8} more`)
  lines.push("", "Open MMM and tick them off on Home.")
  return { title: `Your Week ${weekNumber} to-do: ${items.length} item${items.length === 1 ? "" : "s"}${late ? `, ${late} late` : ""}`, body: lines.join("\n") }
}
