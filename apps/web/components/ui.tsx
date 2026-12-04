"use client"

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import { X, RotateCw } from "lucide-react"
import { SMPTE, SMPTE_LIST, type StatusStyle } from "@/lib/theme"
import { parseApiError } from "@/lib/errors"
import { useI18n } from "@/lib/i18n"

/* ── SMPTE atoms (ported from the design mockups) ─────────────── */

export const SmpteBar = ({ h = 4 }: { h?: number }) => (
  <div aria-hidden="true" style={{ display: "flex", height: h, width: "100%", flexShrink: 0 }}>
    {SMPTE_LIST.map((c, i) => (
      <div key={i} style={{ flex: 1, background: c }} />
    ))}
  </div>
)

export const Logo = ({ size = "md", compact = false }: { size?: "sm" | "md" | "lg"; compact?: boolean }) => {
  const { t } = useI18n()
  const sizes = {
    sm: { dot: 4, gap: 2, br: 10, word: 20, sub: 8, subTrack: "0.26em", subMt: 4 },
    md: { dot: 6, gap: 3, br: 14, word: 30, sub: 10, subTrack: "0.28em", subMt: 5 },
    lg: { dot: 7, gap: 3.5, br: 18, word: 44, sub: 11, subTrack: "0.30em", subMt: 7 },
  }
  const s = sizes[size]
  return (
    <div style={{ display: "flex", alignItems: "center", gap: s.br }}>
      <div
        aria-hidden="true"
        style={{
          display: "flex", flexDirection: "column", gap: s.gap, paddingRight: s.br,
          borderRight: "1px solid #1E1E1E", flexShrink: 0,
        }}
      >
        {SMPTE_LIST.map((c, i) => (
          <div key={i} style={{ width: s.dot, height: s.dot, borderRadius: "50%", background: c, opacity: 0.85 }} />
        ))}
      </div>
      <div>
        <span
          className="font-display"
          style={{ fontWeight: 700, fontSize: s.word, letterSpacing: "0.28em", color: "#F0F0F0", lineHeight: 1, display: "block" }}
        >
          FRAME
        </span>
        {compact ? null : (
          <div
            className="font-display text-muted"
            style={{ fontWeight: 400, fontSize: s.sub, letterSpacing: s.subTrack, textTransform: "uppercase", marginTop: s.subMt }}
          >
            {t("brand.tagline")}
          </div>
        )}
      </div>
    </div>
  )
}

export const StatusBadge = ({ status, size = "sm" }: { status: StatusStyle | undefined; size?: "sm" | "md" }) => {
  if (!status) return null
  return (
    <span
      className="font-display inline-flex items-center whitespace-nowrap uppercase"
      style={{
        gap: 5,
        padding: size === "sm" ? "2px 8px" : "3px 11px",
        borderRadius: 3,
        background: status.color + "14",
        border: `1px solid ${status.color}33`,
        color: status.color,
        fontWeight: 600,
        fontSize: size === "sm" ? 9 : 11,
        letterSpacing: "0.08em",
      }}
    >
      <span aria-hidden="true" style={{ width: 4, height: 4, borderRadius: "50%", background: status.color, flexShrink: 0 }} />
      {status.label}
    </span>
  )
}

export const MonoChip = ({ children, color = SMPTE.cyan }: { children: React.ReactNode; color?: string }) => (
  <span
    className="font-mono whitespace-nowrap"
    style={{
      fontSize: 10, color, background: color + "10", border: `1px solid ${color}28`,
      padding: "2px 7px", borderRadius: 2, letterSpacing: "0.03em",
    }}
  >
    {children}
  </span>
)

export const Avatar = ({ name, size = 20 }: { name: string; size?: number }) => {
  const initials = name.split(" ").map((n) => n[0]).slice(0, 2).join("")
  const cols = [SMPTE.cyan, SMPTE.yellow, SMPTE.magenta, SMPTE.green, SMPTE.blue]
  const col = cols[name.charCodeAt(0) % cols.length]!
  return (
    <span
      title={name}
      role="img"
      aria-label={name}
      className="font-mono inline-flex items-center justify-center rounded-full"
      style={{
        width: size, height: size, fontSize: size * 0.38, flexShrink: 0,
        background: col + "18", border: `1px solid ${col}40`, color: col,
      }}
    >
      {initials}
    </span>
  )
}

export const SectionLabel = ({ label, color = SMPTE.cyan }: { label: string; color?: string }) => (
  <div className="mb-3 flex items-center gap-2">
    <div aria-hidden="true" style={{ width: 3, height: 13, background: color, borderRadius: 1 }} />
    <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">{label}</span>
  </div>
)

/* ── Generic controls ─────────────────────────────────────────── */

export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const styles = {
    primary: "bg-text text-bg hover:bg-white border border-transparent",
    ghost: "bg-transparent text-text border border-border hover:border-muted",
    danger: "bg-transparent text-smpte-red border border-smpte-red/40 hover:bg-smpte-red/10",
  }
  return (
    <button
      className={`font-display cursor-pointer rounded-[3px] px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]} ${className}`}
      {...props}
    />
  )
}

/** Icon-only button: always pass a (translated) `label` — it becomes aria-label + tooltip. */
export function IconButton({
  label,
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`cursor-pointer rounded-[2px] text-muted transition-colors hover:text-text ${className}`}
      {...props}
    />
  )
}

/**
 * Classes for controls that only appear on hover: they also show when the row
 * has keyboard focus, and always on touch devices (no hover).
 */
export const revealOnHover =
  "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"

// Visible focus: the cyan border plus the global :focus-visible outline (globals.css).
const fieldClass =
  "w-full rounded-[3px] border border-border bg-surface-2 px-3 py-2 text-sm text-text placeholder:text-muted focus:border-smpte-cyan"

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${fieldClass} ${props.className ?? ""}`} />
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${fieldClass} min-h-20 ${props.className ?? ""}`} />
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${fieldClass} ${props.className ?? ""}`} />
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="font-mono mb-1.5 block text-[10px] uppercase tracking-[0.14em] text-muted">{label}</span>
      {children}
    </label>
  )
}

/* ── Layout blocks ────────────────────────────────────────────── */

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-md border border-border bg-surface p-5 ${className}`}>{children}</div>
}

/* ── Dialog behaviour: focus in, focus trap, Escape, focus return ── */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Stack of open dialogs — only the topmost one reacts to Escape / Tab.
const dialogStack: symbol[] = []

/**
 * Accessible dialog behaviour for any container: moves focus inside on open
 * (respecting an existing autoFocus), traps Tab, closes on Escape and returns
 * focus to the previously focused element (the trigger) on close.
 */
export function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Capture the trigger during the render where `open` flips to true — i.e.
  // before commit, when a field with autoFocus inside the dialog would
  // already have stolen focus by the time the effect below runs.
  const triggerRef = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current && typeof document !== "undefined") {
    triggerRef.current = document.activeElement as HTMLElement | null
  }
  wasOpen.current = open

  useEffect(() => {
    if (!open) return
    const id = Symbol("dialog")
    dialogStack.push(id)
    const node = ref.current
    const trigger = triggerRef.current

    // focus the first focusable element unless something inside already has focus (autoFocus)
    const raf = requestAnimationFrame(() => {
      if (!node || node.contains(document.activeElement)) return
      const visible = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
      const first = node.querySelector<HTMLElement>("[autofocus]") ?? visible[0]
      ;(first ?? node).focus()
    })

    const onKey = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== id || !node) return
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== "Tab") return
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (!items.length) { e.preventDefault(); node.focus(); return }
      const first = items[0]!
      const last = items[items.length - 1]!
      if (e.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) {
        e.preventDefault(); first.focus()
      }
    }
    document.addEventListener("keydown", onKey)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener("keydown", onKey)
      const i = dialogStack.indexOf(id)
      if (i >= 0) dialogStack.splice(i, 1)
      if (trigger && document.contains(trigger)) trigger.focus()
    }
  }, [open])

  return ref
}

export function Modal({
  title,
  open,
  onClose,
  children,
  wide = false,
  role = "dialog",
}: {
  title: string
  open: boolean
  onClose: () => void
  children: React.ReactNode
  wide?: boolean
  role?: "dialog" | "alertdialog"
}) {
  const { t } = useI18n()
  const ref = useDialog(open, onClose)
  const titleId = useId()
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-6" onClick={onClose}>
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`mt-6 w-full sm:mt-10 ${wide ? "max-w-3xl" : "max-w-lg"} rounded-md border border-border bg-surface shadow-2xl outline-none`}
        onClick={(e) => e.stopPropagation()}
      >
        <SmpteBar h={3} />
        <div className="flex items-center justify-between border-b border-border-dim px-5 py-4">
          <h2 id={titleId} className="font-display text-sm font-bold uppercase tracking-[0.12em]">{title}</h2>
          <IconButton label={t("common.close")} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

/* ── Confirmation dialog ──────────────────────────────────────── */

export interface ConfirmOptions {
  title: string
  message?: string
  /** defaults to "Delete" */
  confirmLabel?: string
  /** red confirm button (default true) */
  danger?: boolean
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmOptions & { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useI18n()
  return (
    <Modal title={title} open={open} onClose={onCancel} role="alertdialog">
      {message ? <p className="mb-5 text-xs leading-relaxed text-muted">{message}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} autoFocus>
          {t("common.cancel")}
        </Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm}>
          {confirmLabel ?? t("common.delete")}
        </Button>
      </div>
    </Modal>
  )
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>

const ConfirmCtx = createContext<ConfirmFn | null>(null)

/** Mount once (app shell); then `const confirm = useConfirm(); if (await confirm({...})) …` */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null)
  const confirm = useCallback<ConfirmFn>(
    (opts) => new Promise<boolean>((resolve) => setState({ ...opts, resolve })),
    []
  )
  const settle = (v: boolean) => {
    state?.resolve(v)
    setState(null)
  }
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={state !== null}
        title={state?.title ?? ""}
        message={state?.message}
        confirmLabel={state?.confirmLabel}
        danger={state?.danger}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    </ConfirmCtx.Provider>
  )
}

/** Promise-based accessible confirmation (falls back to window.confirm outside the provider). */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmCtx)
  return ctx ?? (async (o) => window.confirm(o.message ? `${o.title}\n\n${o.message}` : o.title))
}

/* ── States ───────────────────────────────────────────────────── */

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-border px-4 py-16 text-center">
      <p className="font-display text-sm font-semibold text-muted">{title}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

export function Spinner() {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-center py-20" role="status" aria-label={t("common.loading")}>
      <div className="flex gap-1.5" aria-hidden="true">
        {SMPTE_LIST.map((c, i) => (
          <span
            key={i}
            className="h-2 w-2 animate-pulse rounded-full"
            style={{ background: c, animationDelay: `${i * 100}ms` }}
          />
        ))}
      </div>
    </div>
  )
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-[3px] border border-smpte-red/40 bg-smpte-red/10 px-3 py-2 text-xs text-smpte-red">
      {message}
    </p>
  )
}

interface QueryLike {
  isError: boolean
  error: unknown
  refetch: () => unknown
  isFetching?: boolean
}

/**
 * Loading / error placeholder for a query without data yet. Use as
 * `if (!q.data) return <QueryState query={q} />` — it shows the spinner while
 * loading and a translated error with Retry when the query failed (instead of
 * spinning forever).
 */
export function QueryState({ query }: { query: QueryLike }) {
  const { t } = useI18n()
  if (!query.isError) return <Spinner />
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <ErrorNote message={parseApiError(query.error)} />
      <Button variant="ghost" onClick={() => query.refetch()} disabled={query.isFetching}>
        <span className="flex items-center gap-1.5">
          <RotateCw size={12} aria-hidden="true" /> {t("common.retry")}
        </span>
      </Button>
    </div>
  )
}

/** "Not found / no access" view with a way back to the project list. */
export function NotFoundView({ title, hint }: { title?: string; hint?: string }) {
  const { t } = useI18n()
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-24 text-center">
      <p className="font-mono mb-3 text-[10px] uppercase tracking-[0.2em] text-smpte-red">404</p>
      <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{title ?? t("notFound.title")}</h1>
      <p className="mt-2 text-xs text-muted">{hint ?? t("notFound.hint")}</p>
      <Link
        href="/projects"
        className="font-display mt-6 rounded-[3px] border border-border px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] hover:border-muted"
      >
        {t("notFound.back")}
      </Link>
    </div>
  )
}
