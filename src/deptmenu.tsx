// ─── Departments menu ────────────────────────────────────────────────────────
// The layers button in the Departments banner opens a panel from the left that
// lists every department. Tap one to open it and jump straight to it.
import React, { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

const INK = "#433D7B"
const FH: React.CSSProperties = { fontFamily: "'Ranchers', cursive", fontWeight: 400, letterSpacing: "0.02em" }
const FB: React.CSSProperties = { fontFamily: "'Noto Sans', sans-serif" }

export interface DeptMenuItem {
  id: string; name: string; color: string; iconSrc?: string; emoji?: string
  status: string; statusColor: string; actions: number; locked: boolean
}

export interface AreaMenuItem { id: string; label: string; color: string; icon: React.ReactNode; current?: boolean }

// `areas` adds a "Go to" list above the departments (the header's menu).
// `trigger` replaces the default square icon button.
export function DeptJumpMenu({ items, onJump, glyph, areas, onArea, title = "Departments", trigger }: {
  items: DeptMenuItem[]; onJump: (id: string) => void; glyph: React.ReactNode
  areas?: AreaMenuItem[]; onArea?: (id: string) => void; title?: string
  trigger?: (open: () => void, ref: React.RefObject<HTMLButtonElement>) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const firstRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("keydown", onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    requestAnimationFrame(() => firstRef.current?.focus())
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; btnRef.current?.focus() }
  }, [open])

  return (
    <>
      {trigger ? trigger(() => setOpen(true), btnRef) : <button ref={btnRef} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        aria-label="Departments menu: jump to a department" title="Jump to a department"
        className="cc-tile relative z-10 w-12 h-12 rounded-2xl flex items-center justify-center flex-none"
        style={{ background: "#fff", color: INK, border: `2.5px solid ${INK}`, boxShadow: `3px 3px 0 ${INK}` }}>
        {glyph}
      </button>}
      {open && createPortal(
        <div className="fixed inset-0 z-[90]" style={FB}>
          <div className="absolute inset-0" style={{ background: "rgba(67,61,123,0.45)" }} onClick={() => setOpen(false)} />
          <nav role="dialog" aria-modal="true" aria-label={title} data-cc-side=""
            className="absolute left-0 top-0 bottom-0 bg-white flex flex-col"
            style={{ width: "min(340px, 88vw)", borderRight: `3px solid ${INK}`, boxShadow: `6px 0 0 ${INK}`, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)", animation: "ccDeptIn .18s ease-out" }}>
            <style>{`@keyframes ccDeptIn{from{transform:translateX(-100%)}to{transform:none}}@media (prefers-reduced-motion: reduce){nav[data-cc-side]{animation:none!important}}`}</style>
            <div className="flex items-center justify-between gap-2 px-4 py-4" style={{ borderBottom: `3px solid ${INK}` }}>
              <h2 className="text-2xl uppercase leading-none" style={{ ...FH, color: INK }}>{title}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close menu"
                className="w-11 h-11 rounded-full flex items-center justify-center text-2xl font-bold bg-white"
                style={{ color: INK, border: `2.5px solid ${INK}` }}>×</button>
            </div>
            <div className="flex-1 overflow-y-auto">
            {areas && areas.length > 0 && (
              <>
                <p className="px-4 pt-3 pb-1 text-xs font-extrabold" style={{ color: "#5d5885" }}>Go to</p>
                <ul className="px-3 grid grid-cols-2 gap-2">
                  {areas.map((a, i) => (
                    <li key={a.id}>
                      <button ref={i === 0 ? firstRef : undefined} type="button" onClick={() => { setOpen(false); onArea?.(a.id) }}
                        aria-current={a.current ? "page" : undefined}
                        className="w-full flex items-center gap-2 rounded-2xl px-2.5 text-left text-sm font-extrabold"
                        style={{ minHeight: 48, color: a.current ? "#fff" : INK, background: a.current ? INK : "#fff", border: `2.5px solid ${INK}` }}>
                        <span className="w-7 h-7 rounded-full flex items-center justify-center flex-none" style={{ background: a.color, color: INK, border: `1.5px solid ${a.current ? "#fff" : INK}` }}>{a.icon}</span>
                        <span className="leading-tight break-words min-w-0">{a.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="px-4 pt-4 pb-1 text-xs font-extrabold" style={{ color: "#5d5885" }}>Departments</p>
              </>
            )}
            <ul className="py-2">
              {items.map((d, i) => (
                <li key={d.id}>
                  <button ref={i === 0 && !(areas && areas.length) ? firstRef : undefined} type="button"
                    onClick={() => { setOpen(false); onJump(d.id) }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left bg-white hover:bg-gray-50 focus:bg-gray-50"
                    style={{ minHeight: 52, borderLeft: `6px solid ${d.color}` }}>
                    <span className="w-8 h-8 rounded-xl flex items-center justify-center flex-none" style={{ background: "#F7F1EE" }}>
                      {d.iconSrc ? <img src={d.iconSrc} alt="" className="w-5 h-5 object-contain" /> : <span aria-hidden>{d.emoji}</span>}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-extrabold leading-tight" style={{ color: INK }}>{d.name}</span>
                      <span className="block text-xs font-semibold mt-0.5" style={{ color: "#5d5885" }}>
                        <span style={{ color: d.statusColor }}>{d.locked ? "Locked" : d.status}</span>
                        {` · ${d.actions} action${d.actions === 1 ? "" : "s"}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            </div>
          </nav>
        </div>,
        document.body,
      )}
    </>
  )
}
