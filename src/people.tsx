// ─── Names instead of emails ────────────────────────────────────────────────
// Everyone is still stored by their work email (action owners, chat pings,
// alerts), so old data keeps working. This file only changes what people SEE
// and TYPE: names, name chips and pick-from-a-list, never a full email.
// Names come from the profiles table (read-only here); if it can't be read we
// fall back to the first part of the email ("kelvin@..." shows as "Kelvin").
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"

export const ORG_DOMAIN = "chezachezadance.org"

const C = {
  indigo: "#433D7B", teal: "#21B8C9", green: "#A0BB42",
  gold: "#FDBF21", red: "#C53928", magenta: "#C31C6C",
}
const FH: React.CSSProperties = { fontFamily: "'Ranchers', cursive", fontWeight: 400, letterSpacing: "0.02em" }
const FB: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif" }
const AVATAR_COLORS = [C.indigo, C.teal, C.magenta, C.red, C.green, C.gold]

export interface Person { email: string; name: string; handle: string }

const cap = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s
const isOrgEmail = (s: string) => /^[^\s@]+@chezachezadance\.org$/i.test((s || "").trim())

// ── Sign-in: "kelvin" becomes kelvin@chezachezadance.org ─────────────────────
export function completeOrgEmail(raw: string): string {
  const s = (raw || "").trim().toLowerCase()
  if (!s) return ""
  const at = s.indexOf("@")
  if (at < 0) return `${s}@${ORG_DOMAIN}`
  const local = s.slice(0, at), dom = s.slice(at + 1)
  if (local && ORG_DOMAIN.startsWith(dom)) return `${local}@${ORG_DOMAIN}`
  return s
}

// Work emails that have signed in on this phone or computer, newest first.
// Kept only on this device; used to predict the rest of a name as you type.
const KNOWN_KEY = "mmm_known_emails"
function knownEmails(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KNOWN_KEY) || "[]")
    const last = localStorage.getItem("mmm_last_email") || ""
    return [...new Set([...(Array.isArray(list) ? list : []), last].map(e => String(e).trim().toLowerCase()).filter(isOrgEmail))]
  } catch { return [] }
}
export function rememberLoginEmail(email: string) {
  try {
    const e = email.trim().toLowerCase()
    if (!isOrgEmail(e)) return
    localStorage.setItem(KNOWN_KEY, JSON.stringify([e, ...knownEmails().filter(x => x !== e)].slice(0, 8)))
  } catch { /* private mode */ }
}

// Best guess for the full sign-in from what's typed so far: a known name from
// this device first, otherwise the name plus @chezachezadance.org.
function predictEmail(raw: string, known: string[]): string {
  const s = (raw || "").trim().toLowerCase()
  if (!s) return ""
  const hit = known.find(e => e.startsWith(s) && e !== s)
  return hit || completeOrgEmail(raw)
}

// What "Send Login Code" uses: exactly what the box shows, grey part included.
export function predictLoginEmail(raw: string): string { return predictEmail(raw, knownEmails()) }

// The grey bit still to come, shown after what you typed.
function orgEmailSuffix(raw: string, known: string[]): string {
  if (!raw || /\s$/.test(raw) || raw.trim() !== raw) return ""
  const full = predictEmail(raw, known)
  return full.toLowerCase().startsWith(raw.toLowerCase()) ? full.slice(raw.length) : ""
}

export function OrgEmailInput({ value, onChange, className, style, onFocus, onBlur }: {
  value: string; onChange: (v: string) => void; className?: string; style?: React.CSSProperties
  onFocus?: React.FocusEventHandler<HTMLInputElement>; onBlur?: React.FocusEventHandler<HTMLInputElement>
}) {
  const [known] = useState(knownEmails)
  const suffix = orgEmailSuffix(value, known)
  const full = value + suffix
  // Quick picks: people who signed in here before (tap to fill everything).
  const picks = known.filter(e => e !== full.toLowerCase() && (!value.trim() || e.startsWith(value.trim().toLowerCase()))).slice(0, 4)
  return (
    <div>
    <div className="relative">
      <input
        type="text" inputMode="email" id="email" name="email" autoFocus autoComplete="username email"
        autoCapitalize="none" autoCorrect="off" spellCheck={false}
        placeholder="Type your name, e.g. kelvin"
        className={className} style={style} onFocus={onFocus} onBlur={onBlur}
        value={value} onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          const el = e.currentTarget
          const atEnd = el.selectionStart === value.length && el.selectionEnd === value.length
          if (suffix && atEnd && (e.key === "Tab" || e.key === "ArrowRight")) {
            if (e.key === "Tab") e.preventDefault()
            onChange(value + suffix)
          }
        }}
      />
      {suffix && (
        <div aria-hidden className={`${className || ""} pointer-events-none absolute inset-0 flex items-center whitespace-pre overflow-hidden`}
          style={{ ...style, background: "transparent", borderColor: "transparent", boxShadow: "none" }}>
          <span style={{ color: "transparent" }}>{value}</span><span style={{ color: "#9a96b8" }}>{suffix}</span>
        </div>
      )}
    </div>
    {suffix && value.trim() && (
      <button type="button" onClick={() => onChange(full)}
        className="mt-2 w-full inline-flex items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm font-bold bg-white"
        style={{ ...FB, color: C.indigo, border: `2px dashed ${C.indigo}`, minHeight: 44 }}>
        <MiniAvatar email={full.toLowerCase()} label={full} size={24} />
        <span className="min-w-0 truncate">Fill in <strong>{full.toLowerCase()}</strong></span>
      </button>
    )}
    {!suffix && picks.length > 0 && (
      <div className="mt-2 flex flex-wrap items-center gap-2" style={FB}>
        <span className="text-xs font-bold" style={{ color: "#6b6790" }}>Used here before:</span>
        {picks.map(e => (
          <button key={e} type="button" onClick={() => onChange(e)}
            className="inline-flex items-center gap-1.5 rounded-full pl-1 pr-3 text-sm font-bold bg-white"
            style={{ color: C.indigo, border: `2px solid ${C.indigo}`, minHeight: 36 }} title={e}>
            <MiniAvatar email={e} label={e} size={24} /> {cap(e.split("@")[0].split(".")[0])}
          </button>
        ))}
      </div>
    )}
    </div>
  )
}

// ── The team list ─────────────────────────────────────────────────────────────
export function buildPeople(rows: { email: string; full_name?: string | null }[]): Person[] {
  const seen = new Map<string, { email: string; full: string }>()
  for (const r of rows) {
    const email = (r.email || "").trim().toLowerCase()
    if (!isOrgEmail(email) || seen.has(email)) continue
    seen.set(email, { email, full: (r.full_name || "").trim() })
  }
  const list = [...seen.values()].map(({ email, full }) => {
    const local = email.split("@")[0]
    const name = full || cap(local.split(".")[0])
    return { email, name, handle: cap(local.split(".")[0]) }
  })
  // Two people with the same first part get their whole email name as handle.
  const counts = new Map<string, number>()
  list.forEach(p => counts.set(p.handle.toLowerCase(), (counts.get(p.handle.toLowerCase()) || 0) + 1))
  list.forEach(p => { if ((counts.get(p.handle.toLowerCase()) || 0) > 1) p.handle = cap(p.email.split("@")[0]) })
  return list.sort((a, b) => a.name.localeCompare(b.name))
}

// Loads names once you're signed in. `seenEmails` (owners, chat senders) fills
// the list if the profiles table can't be read.
export function usePeopleDirectory(sb: SupabaseClient, userId: string | undefined, seenEmails: string[]): Person[] {
  const [rows, setRows] = useState<{ email: string; full_name: string | null }[]>([])
  useEffect(() => {
    if (!userId) { setRows([]); return }
    let cancelled = false
    sb.from("profiles").select("email, full_name").then(({ data, error }) => {
      if (!cancelled && !error && Array.isArray(data)) setRows(data as any)
    }, () => { })
    return () => { cancelled = true }
  }, [sb, userId])
  const seenKey = [...new Set(seenEmails.map(e => (e || "").trim().toLowerCase()).filter(isOrgEmail))].sort().join(",")
  return useMemo(() => buildPeople([...rows, ...seenKey.split(",").filter(Boolean).map(email => ({ email }))]), [rows, seenKey])
}

export const PeopleContext = createContext<Person[]>([])
export const usePeople = () => useContext(PeopleContext)

export function findPerson(people: Person[], email: string): Person | undefined {
  const e = (email || "").trim().toLowerCase()
  return people.find(p => p.email === e)
}

// "kelvin@chezachezadance.org" -> "Kelvin". Anything that isn't an email (old
// data where someone typed a name) is shown exactly as typed.
export function nameFor(people: Person[], value: string): string {
  const v = (value || "").trim()
  if (!v) return ""
  if (!v.includes("@")) return v
  const p = findPerson(people, v)
  return p ? p.name : cap(v.split("@")[0].split(".")[0])
}

function MiniAvatar({ email, label, size = 20 }: { email: string; label: string; size?: number }) {
  let hash = 0
  for (let i = 0; i < email.length; i++) hash = (hash * 31 + email.charCodeAt(i)) >>> 0
  const bg = email ? AVATAR_COLORS[hash % AVATAR_COLORS.length] : "#b9b5d0"
  return (
    <span className="rounded-full inline-flex items-center justify-center text-white flex-none"
      style={{ width: size, height: size, background: bg, fontSize: size * 0.45, ...FH }}>
      {(label || "?").slice(0, 1).toUpperCase()}
    </span>
  )
}

export function NameChip({ email, label, onRemove, title }: { email: string; label: string; onRemove?: () => void; title?: string }) {
  return (
    <span className="inline-flex items-center gap-1 pl-0.5 pr-2 py-0.5 rounded-full text-xs font-bold bg-white"
      style={{ ...FB, border: `2px solid ${C.indigo}`, color: C.indigo }} title={title || email}>
      <MiniAvatar email={email} label={label} />
      <span className="truncate max-w-[120px]">{label}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${label}`}
          className="ml-0.5 -mr-1 w-5 h-5 rounded-full inline-flex items-center justify-center hover:bg-gray-100" style={{ color: C.indigo }}>×</button>
      )}
    </span>
  )
}

function matches(p: Person, q: string) {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(s)) || p.name.toLowerCase().startsWith(s) || p.email.startsWith(s)
}

// A list of names to pick from (shared by the owner picker and chat @).
function PeopleList({ list, active, onPick, onHover }: { list: Person[]; active: number; onPick: (p: Person) => void; onHover: (i: number) => void }) {
  return (
    <div role="listbox" className="max-h-56 overflow-y-auto py-1">
      {list.map((p, i) => (
        <button key={p.email} type="button" role="option" aria-selected={i === active}
          onMouseDown={e => e.preventDefault()} onClick={() => onPick(p)} onMouseEnter={() => onHover(i)}
          className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm font-semibold"
          style={{ ...FB, color: C.indigo, background: i === active ? "#EEEAF8" : "transparent", minHeight: 40 }}>
          <MiniAvatar email={p.email} label={p.name} size={24} />
          <span className="truncate">{p.name}</span>
        </button>
      ))}
    </div>
  )
}

// ── Action item owner: a name chip you tap to change ─────────────────────────
export function PersonPicker({ value, onChange, disabled }: { value: string; onChange: (email: string) => void; disabled?: boolean }) {
  const people = usePeople()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean; sheet: boolean }>({ left: 0, top: 0, up: false, sheet: false })
  const btnRef = useRef<HTMLButtonElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const list = people.filter(p => matches(p, q))
  const typedEmail = completeOrgEmail(q)
  const canUseTyped = q.trim().length > 0 && list.length === 0 && isOrgEmail(typedEmail)

  useEffect(() => {
    if (!open) return
    // The list follows its button while the page scrolls (phones scroll when
    // the keyboard opens), and closes when you tap anywhere else.
    const place = () => { if (!pos.sheet) placeNow() }
    const onDown = (e: MouseEvent | TouchEvent) => { if (boxRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return; setOpen(false) }
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    document.addEventListener("mousedown", onDown)
    document.addEventListener("touchstart", onDown)
    return () => {
      window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true)
      document.removeEventListener("mousedown", onDown); document.removeEventListener("touchstart", onDown)
    }
  }, [open, pos.sheet])

  function placeNow(sheet = false) {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const width = 240
    const up = window.innerHeight - r.bottom < 300 && r.top > 300
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: up ? r.top - 6 : r.bottom + 6, up, sheet })
  }
  function openIt() {
    if (disabled) return
    // Phones: a card near the top of the screen, so the keyboard never covers it.
    placeNow(window.innerWidth < 640)
    setQ(""); setActive(0); setOpen(true)
  }
  function pick(email: string) { onChange(email); setOpen(false) }

  const v = (value || "").trim()
  const label = nameFor(people, v)
  return (
    <>
      <button ref={btnRef} type="button" disabled={disabled} onClick={() => open ? setOpen(false) : openIt()}
        className="flex-none inline-flex items-center gap-1.5 rounded-full pl-0.5 pr-2.5 py-0.5 text-xs font-bold bg-white disabled:opacity-60 transition-all hover:scale-105"
        style={{ ...FB, border: v ? `2px solid ${C.indigo}` : `2px dashed #9a96b8`, color: v ? C.indigo : "#6b6790", minHeight: 30 }}
        title={v ? `Owner: ${label}. Tap to change` : "Pick an owner"} aria-haspopup="listbox" aria-expanded={open}>
        {v ? <MiniAvatar email={v.includes("@") ? v.toLowerCase() : ""} label={label} size={22} /> : <span className="w-[22px] h-[22px] rounded-full inline-flex items-center justify-center" style={{ background: "#EEEAF8" }}>+</span>}
        <span className="truncate max-w-[110px]">{v ? label : "Owner"}</span>
      </button>
      {open && pos.sheet && <div className="fixed inset-0 z-[79]" style={{ background: "rgba(67,61,123,0.35)" }} />}
      {open && (
        <div ref={boxRef} className="fixed z-[80] bg-white rounded-2xl overflow-hidden"
          style={pos.sheet
            ? { left: 16, right: 16, top: "calc(env(safe-area-inset-top) + 72px)", border: `3px solid ${C.indigo}`, boxShadow: `4px 4px 0 ${C.indigo}` }
            : { left: pos.left, top: pos.top, width: 240, transform: pos.up ? "translateY(-100%)" : undefined, border: `3px solid ${C.indigo}`, boxShadow: `4px 4px 0 ${C.indigo}` }}>
          {pos.sheet && <p className="px-3 pt-3 text-base uppercase" style={{ ...FH, color: C.indigo }}>Who owns this?</p>}
          <div className="p-2 border-b border-gray-100">
            <input autoFocus value={q} placeholder="Type a name..." autoCapitalize="none" autoCorrect="off" spellCheck={false}
              className="w-full rounded-xl px-3 py-2 bg-gray-50 focus:outline-none font-semibold" style={{ ...FB, fontSize: 16, color: C.indigo }}
              onChange={e => { setQ(e.target.value); setActive(0) }}
              onKeyDown={e => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, list.length - 1)) }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
                else if (e.key === "Enter") { e.preventDefault(); if (list[active]) pick(list[active].email); else if (canUseTyped) pick(typedEmail) }
                else if (e.key === "Escape") setOpen(false)
              }} />
          </div>
          <PeopleList list={list} active={active} onPick={p => pick(p.email)} onHover={setActive} />
          {canUseTyped && (
            <button type="button" onClick={() => pick(typedEmail)} className="w-full text-left px-3 py-2 text-xs font-semibold hover:bg-gray-50" style={{ ...FB, color: C.indigo }}>
              Use {typedEmail}
            </button>
          )}
          {list.length === 0 && !canUseTyped && <p className="px-3 py-3 text-xs text-gray-500" style={FB}>No one by that name.</p>}
          {v && (
            <button type="button" onClick={() => pick("")} className="w-full text-left px-3 py-2.5 text-xs font-bold border-t border-gray-100 bg-white hover:bg-gray-50" style={{ ...FB, color: C.red }}>
              Remove owner
            </button>
          )}
        </div>
      )}
    </>
  )
}

// ── Team chat: type @ and pick a name ────────────────────────────────────────
const LEGACY_MENTION = /@([\w.+-]+@chezachezadance\.org)/gi
const NAME_MENTION = /(^|[^\w@])@([A-Za-z][\w.-]*)/g

// Emails of everyone @mentioned in a message, by name or by old-style email.
export function mentionEmails(text: string, people: Person[]): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(LEGACY_MENTION)) out.add(m[1].toLowerCase())
  const stripped = text.replace(LEGACY_MENTION, " ")
  for (const m of stripped.matchAll(NAME_MENTION)) {
    const p = personForHandle(people, m[2])
    if (p) out.add(p.email)
  }
  return [...out]
}

function personForHandle(people: Person[], raw: string): Person | undefined {
  const h = raw.replace(/[.\-]+$/, "").toLowerCase()
  return people.find(p => p.handle.toLowerCase() === h) || people.find(p => p.name.toLowerCase() === h)
}

// Turns @mentions in already-escaped message HTML into coloured names.
export function highlightMentions(escapedHtml: string, people: Person[]): string {
  const chip = (label: string) => `<span style="font-weight:800;color:${C.magenta};background:#fff;border-radius:999px;padding:0 6px">@${label}</span>`
  let html = escapedHtml.replace(LEGACY_MENTION, (_m, email: string) => chip(nameFor(people, email)))
  html = html.replace(NAME_MENTION, (m, pre: string, h: string) => {
    const p = personForHandle(people, h)
    if (!p) return m
    const trail = h.slice(h.replace(/[.\-]+$/, "").length)
    return `${pre}${chip(p.handle)}${trail}`
  })
  return html
}

export function MentionComposer({ value, onChange, onSend, placeholder }: {
  value: string; onChange: (v: string) => void; onSend: () => void; placeholder?: string
}) {
  const people = usePeople()
  const inputRef = useRef<HTMLInputElement>(null)
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  // Where the cursor goes after we insert a name (applied once the text updates).
  const pendingCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    const pos = pendingCaret.current
    if (pos === null || !inputRef.current) return
    pendingCaret.current = null
    inputRef.current.focus(); inputRef.current.setSelectionRange(pos, pos); setCaret(pos)
  }, [value])

  const before = value.slice(0, caret)
  const m = before.match(/(^|\s)@([\w.-]*)$/)
  const query = m ? m[2] : null
  const list = query === null ? [] : people.filter(p => matches(p, query)).slice(0, 8)
  const showList = !dismissed && query !== null && list.length > 0
  const pinged = mentionEmails(value, people)

  function insert(p: Person) {
    if (!m) return
    const start = caret - (query || "").length - 1
    const next = value.slice(0, start) + `@${p.handle} ` + value.slice(caret)
    const pos = start + p.handle.length + 2
    pendingCaret.current = pos
    onChange(next)
    setActive(0)
  }
  function addAt() {
    const el = inputRef.current
    const at = el?.selectionStart ?? value.length
    const pre = value.slice(0, at)
    const add = (pre && !/\s$/.test(pre) ? " " : "") + "@"
    const next = pre + add + value.slice(at)
    pendingCaret.current = at + add.length
    onChange(next); setDismissed(false)
  }
  function removePing(email: string) {
    const p = findPerson(people, email)
    let next = value.replace(new RegExp(`@${email.replace(/[.+]/g, "\\$&")}\\s?`, "gi"), "")
    if (p) next = next.replace(new RegExp(`(^|[^\\w@])@${p.handle.replace(/[.]/g, "\\.")}(?![\\w])\\s?`, "gi"), "$1")
    onChange(next)
  }

  return (
    <div className="mt-3">
      {pinged.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-2" style={FB}>
          <span className="text-[11px] font-bold" style={{ color: "#6b6790" }}>Will ping</span>
          {pinged.map(e => <NameChip key={e} email={e} label={nameFor(people, e)} onRemove={() => removePing(e)} />)}
        </div>
      )}
      <div className="relative flex gap-2">
        {showList && (
          <div className="absolute left-0 bottom-full mb-2 z-30 w-64 bg-white rounded-2xl overflow-hidden" style={{ border: `3px solid ${C.indigo}`, boxShadow: `4px 4px 0 ${C.indigo}` }}>
            <PeopleList list={list} active={Math.min(active, list.length - 1)} onPick={insert} onHover={setActive} />
          </div>
        )}
        <button type="button" onClick={addAt} title="Ping someone by name" aria-label="Ping someone by name"
          className="flex-none w-10 rounded-xl font-extrabold text-base bg-white transition-all hover:scale-105"
          style={{ ...FB, border: `2px solid ${C.indigo}`, color: C.indigo }}>@</button>
        <input
          ref={inputRef}
          className="flex-1 min-w-0 text-xs border border-gray-300 rounded-xl px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-medium"
          placeholder={placeholder}
          value={value}
          onChange={e => { onChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setDismissed(false); setActive(0) }}
          onSelect={e => setCaret(e.currentTarget.selectionStart ?? 0)}
          onBlur={() => setTimeout(() => setDismissed(true), 150)}
          onFocus={() => setDismissed(false)}
          onKeyDown={e => {
            if (showList) {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, list.length - 1)); return }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); return }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insert(list[Math.min(active, list.length - 1)]); return }
              if (e.key === "Escape") { setDismissed(true); return }
            }
            if (e.key === "Enter") onSend()
          }}
        />
        <button onClick={onSend} className="bg-indigo-800 hover:bg-indigo-900 text-white font-bold text-xs px-4 rounded-xl flex items-center gap-1 transition-all hover:scale-105">Send</button>
      </div>
    </div>
  )
}
