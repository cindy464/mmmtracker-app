// ─── Photos & videos for the Monday presentation ────────────────────────────
// Media lives in its own "meeting_media" table and the private "mmm-media"
// storage bucket, never in app_state. If the table is not there yet, every
// piece here quietly hides itself and the app works exactly as before.
import React, { useCallback, useEffect, useRef, useState } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"

const C = {
  cream: "#F7F1EE", indigo: "#433D7B", teal: "#21B8C9", green: "#A0BB42",
  gold: "#FDBF21", red: "#C53928", magenta: "#C31C6C",
}
const FH: React.CSSProperties = { fontFamily: "'Ranchers', cursive", fontWeight: 400, letterSpacing: "0.02em" }
const FB: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif" }
const BUCKET = "mmm-media"
const MAX_BYTES = 50 * 1024 * 1024 // Supabase free plan: 50 MB per file
const PHOTO_MAX_SIDE = 1600

export interface MediaItem {
  id: string
  meeting_id: string
  dept_id: string
  kind: "photo" | "video" | "link"
  storage_path: string | null
  url: string | null
  caption: string
  file_size: number | null
  uploaded_by: string
  created_at: string
}

export interface MediaStore {
  available: boolean
  items: MediaItem[]
  urls: Record<string, string> // item id -> playable/viewable address
  reload: () => void
}

// ─── Data ────────────────────────────────────────────────────────────────────
export function useMeetingMedia(sb: SupabaseClient, meetingId: string): MediaStore {
  const [available, setAvailable] = useState(false)
  const [items, setItems] = useState<MediaItem[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const urlCache = useRef<Record<string, { url: string; at: number }>>({})

  const reload = useCallback(async () => {
    if (!meetingId) return
    try {
      const { data, error } = await sb.from("meeting_media").select("*").eq("meeting_id", meetingId).order("created_at", { ascending: true })
      if (error || !data) { setAvailable(false); return }
      setAvailable(true)
      const rows = data as MediaItem[]
      setItems(rows)
      // Files are private: ask for short-lived links (kept ~50 min on this device).
      const now = Date.now()
      const need = rows.filter(r => r.storage_path && !(urlCache.current[r.id] && now - urlCache.current[r.id].at < 50 * 60 * 1000))
      if (need.length) {
        const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(need.map(r => r.storage_path as string), 3600)
        ;(signed || []).forEach((s, i) => { if (s.signedUrl) urlCache.current[need[i].id] = { url: s.signedUrl, at: now } })
      }
      const next: Record<string, string> = {}
      rows.forEach(r => { next[r.id] = r.kind === "link" ? (r.url || "") : (urlCache.current[r.id]?.url || "") })
      setUrls(next)
    } catch { setAvailable(false) }
  }, [sb, meetingId])

  useEffect(() => { setItems([]); setUrls({}); reload() }, [reload])

  // Live: a photo added on someone's phone appears on the meeting screen.
  useEffect(() => {
    if (!meetingId) return
    let ch: ReturnType<SupabaseClient["channel"]> | null = null
    try {
      ch = sb.channel(`media_${meetingId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "meeting_media", filter: `meeting_id=eq.${meetingId}` }, () => reload())
        .subscribe()
    } catch { ch = null }
    return () => { if (ch) sb.removeChannel(ch) }
  }, [sb, meetingId, reload])

  return { available, items, urls, reload }
}

// Make phone photos small before they travel (a 4 MB photo becomes ~300 KB).
async function shrinkPhoto(file: File): Promise<Blob> {
  if (file.type === "image/gif" || file.type === "image/svg+xml") return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
    const canvas = document.createElement("canvas")
    canvas.width = w; canvas.height = h
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, w, h)
    const blob: Blob | null = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.82))
    return blob && blob.size < file.size ? blob : file
  } catch { return file } // e.g. a format this browser can't draw: send as it is
}

function mb(n: number) { return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + " MB" }
function rid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36) }

// YouTube / Google Drive links play inside the slide; anything else opens in a new tab.
export function embedFor(url: string): string | null {
  try {
    const u = new URL(url.trim())
    const host = u.hostname.replace(/^www\.|^m\./, "")
    if (host === "youtu.be") return `https://www.youtube.com/embed/${u.pathname.slice(1)}`
    if (host === "youtube.com") {
      if (u.searchParams.get("v")) return `https://www.youtube.com/embed/${u.searchParams.get("v")}`
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([^/?]+)/)
      if (m) return `https://www.youtube.com/embed/${m[2]}`
    }
    if (host === "drive.google.com") {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/)
      const id = m ? m[1] : u.searchParams.get("id")
      if (id) return `https://drive.google.com/file/d/${id}/preview`
    }
    if (host === "vimeo.com") {
      const m = u.pathname.match(/^\/(\d+)/)
      if (m) return `https://player.vimeo.com/video/${m[1]}`
    }
  } catch { }
  return null
}
function youTubeThumb(url: string): string | null {
  const e = embedFor(url)
  const m = e && e.match(/youtube\.com\/embed\/([^/?]+)/)
  return m ? `https://img.youtube.com/vi/${m[1]}/hqdefault.jpg` : null
}

// ─── Small icons (same stroke style as the app's Ico set) ───────────────────
function Glyph({ name, size = 18 }: { name: "camera" | "link" | "play" | "trash" | "close" | "left" | "right" | "screen" | "film"; size?: number }) {
  const p: Record<string, React.ReactNode> = {
    camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
    link: <><path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1" /><path d="M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1" /></>,
    play: <path d="M8 5l11 7-11 7z" fill="currentColor" />,
    trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></>,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    left: <path d="M15 5l-7 7 7 7" />,
    right: <path d="M9 5l7 7-7 7" />,
    screen: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
    film: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4" /></>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p[name]}</svg>
}

// Upload with a real progress bar. Same request supabase-js makes (same rules
// and policies); if anything about it is unusual we fall back to supabase-js.
async function uploadWithProgress(sb: SupabaseClient, path: string, blob: Blob, onProgress: (p: number) => void): Promise<boolean> {
  const plain = async () => { const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined, upsert: false }); onProgress(1); return !up.error }
  try {
    const anySb = sb as unknown as { storageUrl?: URL | string; supabaseUrl?: string; supabaseKey?: string }
    const base = String(anySb.storageUrl || (anySb.supabaseUrl ? anySb.supabaseUrl.replace(/\/$/, "") + "/storage/v1" : "")).replace(/\/$/, "")
    const key = anySb.supabaseKey
    const { data } = await sb.auth.getSession()
    const token = data.session?.access_token
    if (!base || !key || !token || typeof XMLHttpRequest === "undefined") return plain()
    const body = new FormData()
    body.append("cacheControl", "3600")
    body.append("", blob)
    const status: number = await new Promise(res => {
      const x = new XMLHttpRequest()
      x.open("POST", `${base}/object/${BUCKET}/${path}`)
      x.setRequestHeader("Authorization", `Bearer ${token}`)
      x.setRequestHeader("apikey", key)
      x.setRequestHeader("x-upsert", "false")
      x.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.min(0.97, e.loaded / e.total)) }
      x.onload = () => res(x.status)
      x.onerror = () => res(0)
      x.ontimeout = () => res(0)
      x.send(body)
    })
    if (status >= 200 && status < 300) { onProgress(1); return true }
    if (status === 0) return plain() // network hiccup or blocked request: try the normal way once
    return false
  } catch { return plain() }
}

type Pending = { key: string; name: string; kind: "photo" | "video"; preview: string; progress: number; state: "up" | "error"; file: File }

function linkInfo(url: string): { ok: boolean; label: string; thumb: string | null } {
  const u = url.trim()
  if (!u) return { ok: false, label: "", thumb: null }
  if (!/^https?:\/\/[^\s.]+\.[^\s]+/i.test(u)) return { ok: false, label: "Paste a full link that starts with https://", thumb: null }
  const e = embedFor(u)
  if (e?.includes("youtube.com")) return { ok: true, label: "YouTube video: plays on the slide", thumb: youTubeThumb(u) }
  if (e?.includes("drive.google.com")) return { ok: true, label: "Google Drive video: plays on the slide", thumb: null }
  if (e?.includes("vimeo.com")) return { ok: true, label: "Vimeo video: plays on the slide", thumb: null }
  return { ok: true, label: "Link: opens in a new tab during the meeting", thumb: null }
}

const MEDIA_CSS = `@keyframes cc-media-in{0%{transform:scale(.7);opacity:0}70%{transform:scale(1.06);opacity:1}100%{transform:scale(1)}} .cc-media-in{animation:cc-media-in .32s cubic-bezier(.2,.8,.3,1.2) both;}
@keyframes cc-media-drop{0%{opacity:0;transform:translateY(-6px)}100%{opacity:1;transform:none}} .cc-media-drop{animation:cc-media-drop .2s ease-out both;}
@keyframes cc-media-fade{0%{opacity:0}100%{opacity:1}} .cc-media-fade{animation:cc-media-fade .22s ease-out both;}
@keyframes cc-media-out{0%{opacity:1}100%{opacity:0}} .cc-media-out{animation:cc-media-out .18s ease-in both;}
@keyframes cc-slide-r{0%{opacity:0;transform:translateX(48px) scale(.98)}100%{opacity:1;transform:none}} .cc-slide-r{animation:cc-slide-r .28s cubic-bezier(.2,.8,.3,1) both;}
@keyframes cc-slide-l{0%{opacity:0;transform:translateX(-48px) scale(.98)}100%{opacity:1;transform:none}} .cc-slide-l{animation:cc-slide-l .28s cubic-bezier(.2,.8,.3,1) both;}
@media (prefers-reduced-motion: reduce){.cc-media-in,.cc-media-drop,.cc-media-fade,.cc-media-out,.cc-slide-r,.cc-slide-l{animation:none;}}`

function Ring({ p }: { p: number }) {
  const r = 13, c = 2 * Math.PI * r
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <circle cx="17" cy="17" r={r} fill="rgba(255,255,255,.92)" stroke={C.indigo} strokeOpacity=".2" strokeWidth="4" />
      <circle cx="17" cy="17" r={r} fill="none" stroke={C.magenta} strokeWidth="4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, p))} transform="rotate(-90 17 17)" style={{ transition: "stroke-dashoffset .25s ease" }} />
    </svg>
  )
}

// ─── The strip under each department's update ───────────────────────────────
export function DeptMedia({ sb, store, meetingId, deptId, deptName, currentUser, locked, accent, onPresent, toast }: {
  sb: SupabaseClient; store: MediaStore; meetingId: string; deptId: string; deptName: string; currentUser: string
  locked: boolean; accent: string; onPresent: (mediaId?: string) => void; toast: (m: string) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const linkRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [linkOpen, setLinkOpen] = useState(false)
  const [link, setLink] = useState("")
  const [linkBusy, setLinkBusy] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [hidden, setHidden] = useState<string[]>([]) // removed, waiting out the Undo window
  const removeTimers = useRef<Record<string, { t: ReturnType<typeof setTimeout>; m: MediaItem }>>({})
  const [justAdded, setJustAdded] = useState(false)

  const reallyRemove = useCallback(async (m: MediaItem) => {
    delete removeTimers.current[m.id]
    const { error } = await sb.from("meeting_media").delete().eq("id", m.id)
    if (error) { setHidden(h => h.filter(x => x !== m.id)); toast("Could not remove it."); return }
    if (m.storage_path) await sb.storage.from(BUCKET).remove([m.storage_path])
    await Promise.resolve(store.reload() as unknown)
    setHidden(h => h.filter(x => x !== m.id))
  }, [sb, store, toast])

  // Leaving the page during the Undo window still removes the item.
  useEffect(() => () => { Object.values(removeTimers.current).forEach(({ t, m }) => { clearTimeout(t); reallyRemove(m) }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!store.available) return null
  const mine = store.items.filter(i => i.dept_id === deptId && !hidden.includes(i.id))
  const me = (currentUser || "").toLowerCase()
  const patch = (key: string, p: Partial<Pending>) => setPending(list => list.map(x => x.key === key ? { ...x, ...p } : x))
  const drop = (key: string) => setPending(list => { const x = list.find(y => y.key === key); if (x) URL.revokeObjectURL(x.preview); return list.filter(y => y.key !== key) })

  const sendOne = async (it: Pending): Promise<boolean> => {
    patch(it.key, { state: "up", progress: 0 })
    const f = it.file
    const isPhoto = it.kind === "photo"
    const blob = isPhoto ? await shrinkPhoto(f) : f
    if (blob.size > MAX_BYTES) {
      drop(it.key)
      toast(`${f.name} is ${mb(blob.size)}, over the 50 MB limit. Put it on YouTube or Google Drive and paste the link here.`)
      setLinkOpen(true)
      return false
    }
    const ext = isPhoto ? (blob === f ? (f.name.split(".").pop() || "jpg") : "jpg") : (f.name.split(".").pop() || "mp4")
    const path = `${meetingId}/${deptId}/${rid()}.${ext.toLowerCase().replace(/[^a-z0-9]/g, "")}`
    const typed = blob === f || blob.type ? blob : new Blob([blob], { type: f.type })
    const ok = await uploadWithProgress(sb, path, typed, p => patch(it.key, { progress: p }))
    if (!ok) { patch(it.key, { state: "error" }); return false }
    const { error } = await sb.from("meeting_media").insert({ meeting_id: meetingId, dept_id: deptId, kind: isPhoto ? "photo" : "video", storage_path: path, caption: "", file_size: blob.size })
    if (error) { await sb.storage.from(BUCKET).remove([path]); patch(it.key, { state: "error" }); return false }
    await Promise.resolve(store.reload() as unknown)
    drop(it.key)
    return true
  }

  const upload = async (files: FileList | File[] | null) => {
    if (!files || !files.length || locked) return
    const list: Pending[] = []
    Array.from(files).forEach(f => {
      const isVideo = f.type.startsWith("video/"), isPhoto = f.type.startsWith("image/")
      if (!isVideo && !isPhoto) { toast(`${f.name} is not a photo or video.`); return }
      if (isVideo && f.size > MAX_BYTES) { toast(`${f.name} is ${mb(f.size)}, over the 50 MB limit. Put it on YouTube or Google Drive and paste the link here.`); setLinkOpen(true); return }
      list.push({ key: rid(), name: f.name, kind: isVideo ? "video" : "photo", preview: URL.createObjectURL(f), progress: 0, state: "up", file: f })
    })
    if (fileRef.current) fileRef.current.value = ""
    if (!list.length) return
    setPending(p => [...p, ...list])
    // Two at a time: quick on good Wi-Fi, gentle on phone data.
    let next = 0, done = 0
    const worker = async () => { while (next < list.length) { const it = list[next++]; if (await sendOne(it)) done++ } }
    await Promise.all([worker(), worker()])
    if (done) { setJustAdded(true); setTimeout(() => setJustAdded(false), 1800) }
    if (done && done < list.length) toast(`${done} of ${list.length} added. Tap the red ones to try again.`)
  }

  const retry = async (it: Pending) => { if (await sendOne(it)) { setJustAdded(true); setTimeout(() => setJustAdded(false), 1800) } }

  const info = linkInfo(link)
  const addLink = async () => {
    const url = link.trim()
    if (!info.ok) { toast("Paste a full link that starts with https://"); linkRef.current?.focus(); return }
    setLinkBusy(true)
    const { error } = await sb.from("meeting_media").insert({ meeting_id: meetingId, dept_id: deptId, kind: "link", url, caption: "" })
    setLinkBusy(false)
    if (error) { toast("Could not add the link. Please try again."); return }
    setLink(""); setLinkOpen(false)
    setJustAdded(true); setTimeout(() => setJustAdded(false), 1800)
    store.reload()
  }

  const remove = (m: MediaItem) => {
    setHidden(h => [...h, m.id])
    removeTimers.current[m.id] = { m, t: setTimeout(() => reallyRemove(m), 5000) }
  }
  const undo = (id: string) => {
    const r = removeTimers.current[id]
    if (r) clearTimeout(r.t)
    delete removeTimers.current[id]
    setHidden(h => h.filter(x => x !== id))
  }
  const lastHidden = hidden.filter(id => removeTimers.current[id]).slice(-1)[0]

  const iconBtn = (bg: string): React.CSSProperties => ({ width: 40, height: 40, minHeight: 0, borderRadius: 999, background: bg, color: C.indigo, border: `2px solid ${C.indigo}`, display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none", transition: "background .15s ease, transform .12s ease" })
  const uploading = pending.filter(p => p.state === "up").length

  return (
    <div className="space-y-2 rounded-2xl" style={{ outline: dragOver ? `2.5px dashed ${C.magenta}` : "2.5px dashed transparent", outlineOffset: 4, background: dragOver ? "rgba(195,28,108,.05)" : undefined, transition: "background .15s ease, outline-color .15s ease" }}
      onDragOver={e => { if (locked || !Array.from(e.dataTransfer.types || []).includes("Files")) return; e.preventDefault(); if (!dragOver) setDragOver(true) }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false) }}
      onDrop={e => { if (locked) return; e.preventDefault(); setDragOver(false); upload(e.dataTransfer.files) }}>
      <style>{MEDIA_CSS}</style>
      <div className="flex items-center gap-2">
        <span className="text-xs font-bold flex items-center gap-1.5 mr-auto min-w-0" style={{ ...FB, color: C.indigo }}>
          <Glyph name="film" size={15} />
          <span className="truncate">
            {dragOver ? "Drop to add to the presentation"
              : uploading ? `Adding ${uploading}…`
              : justAdded ? <span className="cc-media-fade" style={{ color: "#5E7A12" }}>Added ✓</span>
              : "Photos & videos"}
          </span>
        </span>
        {!locked && <button type="button" onClick={() => fileRef.current?.click()} className="cc-no-tap" style={iconBtn("#fff")} title="Add photos or videos (or drag them here)" aria-label="Add photos or videos"><Glyph name="camera" size={17} /></button>}
        {!locked && <button type="button" onClick={() => setLinkOpen(v => !v)} className="cc-no-tap" style={iconBtn(linkOpen ? C.gold : "#fff")} title="Add a YouTube or Drive link" aria-label="Add video link" aria-expanded={linkOpen}><Glyph name={linkOpen ? "close" : "link"} size={17} /></button>}
        {<button type="button" onClick={() => onPresent()} className="cc-no-tap" style={iconBtn(C.gold)} title="Present this department" aria-label="Present"><Glyph name="screen" size={17} /></button>}
        <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={e => upload(e.target.files)} />
      </div>

      {linkOpen && !locked && (
        <div className="cc-media-drop space-y-1.5">
          <div className="flex gap-2">
            <input ref={linkRef} autoFocus value={link} onChange={e => setLink(e.target.value)} inputMode="url" enterKeyHint="done" autoComplete="off"
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLink() } else if (e.key === "Escape") { setLinkOpen(false); setLink("") } }}
              placeholder="Paste a YouTube or Drive link" className="flex-1 min-w-0 text-sm px-3 py-2 bg-white" style={FB} />
            <button type="button" onClick={addLink} disabled={linkBusy || !info.ok} className="text-xs font-bold px-4 py-2 rounded-lg bg-indigo-600 text-white flex-none" style={{ opacity: info.ok ? 1 : 0.45, transition: "opacity .15s ease" }}>{linkBusy ? "Adding…" : "Add"}</button>
          </div>
          {link.trim() && (
            <div className="cc-media-fade flex items-center gap-2 text-xs font-bold" style={{ ...FB, color: info.ok ? C.indigo : C.red }}>
              {info.thumb && <img src={info.thumb} onError={e => { e.currentTarget.style.display = "none" }} alt="" className="w-12 h-8 object-cover rounded" style={{ border: `1.5px solid ${C.indigo}` }} />}
              <span>{info.ok ? "✓ " : ""}{info.label}</span>
            </div>
          )}
        </div>
      )}

      {(mine.length > 0 || pending.length > 0) && (
        <div className="flex gap-2 overflow-x-auto cc-chips pb-1 pt-1.5 pr-1.5">
          {mine.map(m => {
            const src = store.urls[m.id]
            const thumb = m.kind === "link" ? youTubeThumb(m.url || "") : null
            const canEdit = !locked && m.uploaded_by.toLowerCase() === me
            return (
              <div key={m.id} className="relative flex-none cc-media-in">
                <button type="button" onClick={() => onPresent(m.id)} className="cc-no-tap block w-16 h-16 rounded-lg overflow-hidden bg-white relative" style={{ border: `2px solid ${C.indigo}`, minHeight: 0 }} title={m.caption || "Show full screen"}>
                  {m.kind === "photo" && src && <img src={src} alt={m.caption || ""} className="w-full h-full object-cover" loading="lazy" />}
                  {m.kind === "video" && src && <video src={src + "#t=0.5"} className="w-full h-full object-cover" muted playsInline preload="metadata" />}
                  {m.kind === "link" && (thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" onError={e => { e.currentTarget.style.display = "none" }} style={{ background: C.gold }} /> : <span className="w-full h-full flex items-center justify-center" style={{ color: C.indigo, background: C.gold }}><Glyph name="link" size={20} /></span>)}
                  {!src && m.kind !== "link" && <span className="w-full h-full block cc-shimmer" />}
                  {m.kind !== "photo" && (
                    <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: C.magenta, color: "#fff", border: `1.5px solid ${C.indigo}` }}><Glyph name="play" size={11} /></span>
                    </span>
                  )}
                </button>
                {canEdit && (
                  <button type="button" onClick={() => remove(m)} className="cc-no-tap absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "#fff", color: C.red, border: `1.5px solid ${C.indigo}`, minHeight: 0 }} title="Remove" aria-label="Remove">
                    <Glyph name="close" size={11} />
                  </button>
                )}
              </div>
            )
          })}
          {pending.map(p => (
            <div key={p.key} className="relative flex-none cc-media-in">
              <button type="button" disabled={p.state === "up"} onClick={() => retry(p)} className="cc-no-tap block w-16 h-16 rounded-lg overflow-hidden bg-white relative" style={{ border: `2px solid ${p.state === "error" ? C.red : C.indigo}`, minHeight: 0 }} title={p.state === "error" ? "Didn't upload. Tap to try again" : `Uploading ${p.name}`}>
                {p.kind === "photo" ? <img src={p.preview} alt="" className="w-full h-full object-cover" style={{ opacity: 0.6 }} /> : <video src={p.preview} className="w-full h-full object-cover" muted playsInline preload="metadata" style={{ opacity: 0.6 }} />}
                <span className="absolute inset-0 flex items-center justify-center">
                  {p.state === "up" ? <Ring p={p.progress} /> : <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ ...FB, background: C.red, color: "#fff" }}>Retry</span>}
                </span>
              </button>
              {p.state === "error" && (
                <button type="button" onClick={() => drop(p.key)} className="cc-no-tap absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "#fff", color: C.indigo, border: `1.5px solid ${C.indigo}`, minHeight: 0 }} title="Dismiss" aria-label="Dismiss"><Glyph name="close" size={11} /></button>
              )}
            </div>
          ))}
        </div>
      )}

      {lastHidden && (
        <div key={lastHidden} className="cc-media-drop inline-flex items-center gap-3 rounded-full pl-3 pr-1 py-1 text-xs font-bold" style={{ ...FB, background: C.indigo, color: "#fff" }}>
          Removed
          <button type="button" onClick={() => undo(lastHidden)} className="cc-no-tap rounded-full px-3 py-1" style={{ background: C.gold, color: C.indigo, minHeight: 0 }}>Undo</button>
        </div>
      )}
    </div>
  )
}

// ─── Full-screen presentation ────────────────────────────────────────────────
export interface PresentDept { id: string; name: string; color: string; updateHtml: string }
type Slide = { type: "title"; dept: PresentDept; photos: number; videos: number } | { type: "media"; dept: PresentDept; item: MediaItem }

export function buildSlides(depts: PresentDept[], store: MediaStore, onlyWithMedia = false): Slide[] {
  const out: Slide[] = []
  depts.forEach(d => {
    const media = store.items.filter(i => i.dept_id === d.id)
    const hasText = !!d.updateHtml.replace(/<[^>]*>|&nbsp;/g, "").trim()
    if (!media.length && (onlyWithMedia || !hasText)) return
    out.push({ type: "title", dept: d, photos: media.filter(m => m.kind === "photo").length, videos: media.filter(m => m.kind !== "photo").length })
    media.forEach(item => out.push({ type: "media", dept: d, item }))
  })
  return out
}

function inkOn(bg: string) { return [C.gold, C.green, C.teal, "#FCC559", C.cream].includes(bg) ? C.indigo : "#fff" }
// The stage is indigo, so an indigo department card turns cream to stay visible.
function onStage(color: string) { return color.toLowerCase() === C.indigo.toLowerCase() ? C.cream : color }
function countLine(p: number, v: number) {
  const parts = [p ? `${p} photo${p === 1 ? "" : "s"}` : "", v ? `${v} video${v === 1 ? "" : "s"}` : ""].filter(Boolean)
  return parts.length ? ` · ${parts.join(" · ")}` : ""
}

export function PresentMode({ slides, store, start, weekLabel, onClose, sb, currentUser }: {
  slides: Slide[]; store: MediaStore; start: number; weekLabel: string; onClose: () => void; sb?: SupabaseClient; currentUser?: string
}) {
  const saveCaption = async (m: MediaItem, caption: string) => {
    const c = caption.trim().slice(0, 200)
    if (!sb || c === m.caption) return
    await sb.from("meeting_media").update({ caption: c }).eq("id", m.id)
    store.reload()
  }
  const [i, setIRaw] = useState(Math.max(0, Math.min(start, slides.length - 1)))
  const [dir, setDir] = useState<1 | -1>(1)
  const [closing, setClosing] = useState(false)
  const touchX = useRef<number | null>(null)
  const setI = useCallback((k: number) => setIRaw(v => { if (k !== v) setDir(k > v ? 1 : -1); return k }), [])
  const go = useCallback((d: number) => { setDir(d > 0 ? 1 : -1); setIRaw(v => Math.max(0, Math.min(slides.length - 1, v + d))) }, [slides.length])
  const close = useCallback(() => { setClosing(true); setTimeout(onClose, 170) }, [onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); go(1) }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1) }
      else if (e.key === "Escape") close()
    }
    window.addEventListener("keydown", onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev }
  }, [go, close])

  const goFull = () => { try { const el = document.documentElement; if (!document.fullscreenElement) el.requestFullscreen?.(); else document.exitFullscreen?.() } catch { } }

  if (!slides.length) return null
  const s = slides[i]
  const color = onStage(s.dept.color)
  const ink = inkOn(color)

  return (
    <div className={`fixed inset-0 z-[200] flex flex-col ${closing ? "cc-media-out" : "cc-media-fade"}`} style={{ background: C.indigo, color: "#fff", ...FB }}
      onTouchStart={e => { touchX.current = e.touches[0].clientX }}
      onTouchEnd={e => { if (touchX.current === null) return; const dx = e.changedTouches[0].clientX - touchX.current; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); touchX.current = null }}>
      <style>{MEDIA_CSS}</style>
      {/* Load the next and previous photos early so slides change without a blank moment. */}
      <div className="hidden" aria-hidden="true">
        {[slides[i + 1], slides[i - 1]].map((n, k) => n && n.type === "media" && n.item.kind === "photo" && store.urls[n.item.id] ? <img key={k} src={store.urls[n.item.id]} alt="" /> : null)}
      </div>
      {/* top bar */}
      <div className="flex items-center gap-3 px-4 sm:px-6 py-3" style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}>
        <span className="px-3 py-1 rounded-full text-sm" style={{ ...FH, background: C.magenta, border: `2.5px solid #fff` }}>MMM</span>
        <span className="text-sm font-bold opacity-90 truncate">{weekLabel}</span>
        <span className="ml-auto text-sm font-bold tabular-nums opacity-90">{i + 1} / {slides.length}</span>
        <button type="button" onClick={goFull} className="hidden sm:flex w-10 h-10 rounded-full items-center justify-center" style={{ background: "rgba(255,255,255,.12)" }} title="Full screen"><Glyph name="screen" /></button>
        <button type="button" onClick={close} className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: "#fff", color: C.indigo }} title="Close (Esc)"><Glyph name="close" /></button>
      </div>

      {/* slide */}
      <div className="flex-1 min-h-0 flex items-center justify-center px-3 sm:px-16 pb-2 relative">
        {s.type === "title" ? (
          <div key={i} className={`${dir > 0 ? "cc-slide-r" : "cc-slide-l"} w-full max-w-4xl rounded-3xl p-6 sm:p-10 max-h-full overflow-auto`} style={{ background: color, color: ink, border: `4px solid #fff`, boxShadow: `10px 10px 0 ${C.gold}` }}>
            <div className="text-xs font-bold uppercase tracking-widest opacity-80 mb-2">Department update{countLine(s.photos, s.videos)}</div>
            <h2 className="text-3xl sm:text-5xl leading-tight mb-4" style={FH}>{s.dept.name.toUpperCase()}</h2>
            {s.dept.updateHtml.replace(/<[^>]*>|&nbsp;/g, "").trim()
              ? <div className="text-base sm:text-xl leading-relaxed rounded-2xl p-4 sm:p-6 rich-text-edit" style={{ background: "#fff", color: "#1E1E1E", border: `3px solid ${C.indigo}` }} dangerouslySetInnerHTML={{ __html: s.dept.updateHtml }} />
              : <p className="text-lg opacity-90">No written update this week.</p>}
          </div>
        ) : (
          <div key={s.item.id} className={`${dir > 0 ? "cc-slide-r" : "cc-slide-l"} w-full h-full flex items-center justify-center min-h-0`}><MediaSlide item={s.item} src={store.urls[s.item.id] || ""} /></div>
        )}
        {i > 0 && <button type="button" onClick={() => go(-1)} className="absolute left-1 sm:left-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center" style={{ background: "#fff", color: C.indigo, border: `3px solid ${C.indigo}` }} title="Back"><Glyph name="left" /></button>}
        {i < slides.length - 1 && <button type="button" onClick={() => go(1)} className="absolute right-1 sm:right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center" style={{ background: C.gold, color: C.indigo, border: `3px solid ${C.indigo}` }} title="Next"><Glyph name="right" /></button>}
      </div>

      {/* caption + who */}
      <div className="px-4 sm:px-6 pb-2 text-center min-h-[28px]">
        {s.type === "media" && (
          <p className="text-sm sm:text-base">
            <span className="font-bold" style={{ color: C.gold }}>{s.dept.name}</span>
            {sb && currentUser && s.item.uploaded_by.toLowerCase() === currentUser.toLowerCase()
              ? <> · <input key={s.item.id} defaultValue={s.item.caption} placeholder="Add a caption" onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} onBlur={e => saveCaption(s.item, e.target.value)} className="bg-transparent text-white placeholder-white/60 px-2 py-0.5 w-48 sm:w-72" style={{ border: "1.5px dashed rgba(255,255,255,.6)", borderRadius: 8, fontSize: 15 }} /></>
              : s.item.caption ? <> · {s.item.caption}</> : null}
            <span className="opacity-70"> · added by {(s.item.uploaded_by.split("@")[0] || "").replace(/^./, c => c.toUpperCase())}</span>
          </p>
        )}
      </div>

      {/* progress dots, one colour block per department */}
      <div className="flex gap-1 px-4 sm:px-6 pb-4 overflow-x-auto cc-chips" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
        {slides.map((sl, k) => (
          <button key={k} type="button" onClick={() => setI(k)} className="cc-no-tap flex-1 min-w-[8px] h-2.5 rounded-full" style={{ minHeight: 0, background: k === i ? "#fff" : onStage(sl.dept.color), opacity: k === i ? 1 : sl.type === "title" ? 0.9 : 0.5 }} title={sl.dept.name} />
        ))}
      </div>
    </div>
  )
}

function MediaSlide({ item, src }: { item: MediaItem; src: string }) {
  if (item.kind === "photo") return src
    ? <img src={src} alt={item.caption || ""} className="max-w-full max-h-full object-contain rounded-2xl" style={{ border: "4px solid #fff", boxShadow: `10px 10px 0 ${C.gold}` }} />
    : <div className="w-64 h-48 cc-shimmer" />
  if (item.kind === "video") return src
    ? <video src={src} controls autoPlay playsInline className="max-w-full max-h-full rounded-2xl bg-black" style={{ border: "4px solid #fff", boxShadow: `10px 10px 0 ${C.gold}` }} />
    : <div className="w-64 h-48 cc-shimmer" />
  const embed = embedFor(item.url || "")
  if (embed) return (
    <div className="w-full max-w-5xl aspect-video rounded-2xl overflow-hidden bg-black" style={{ border: "4px solid #fff", boxShadow: `10px 10px 0 ${C.gold}`, maxHeight: "100%" }}>
      <iframe src={embed} title={item.caption || "Video"} className="w-full h-full" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen />
    </div>
  )
  return (
    <a href={item.url || "#"} target="_blank" rel="noreferrer" className="rounded-3xl px-8 py-6 text-2xl flex items-center gap-3" style={{ ...FH, background: C.gold, color: C.indigo, border: `4px solid #fff`, boxShadow: `8px 8px 0 ${C.magenta}` }}>
      <Glyph name="link" size={28} /> OPEN THE VIDEO
    </a>
  )
}
