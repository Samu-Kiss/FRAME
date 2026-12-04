"use client"

import { use, useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  LayoutDashboard, List, Users, MapPin, Package, Camera, Calendar, History, Settings, Layers, FileText, Image as ImageIcon, Download, DollarSign, HelpCircle, Menu, X,
} from "lucide-react"
import { trpc } from "@/lib/trpc"
import { isProjectAccessError } from "@/lib/errors"
import { IconButton, NotFoundView, QueryState, StatusBadge, useDialog } from "@/components/ui"
import { PresenceBar } from "@/components/presence"
import { Tour, useTour, hasSeenTour } from "@/components/tour"
import { useDocumentTitle, useI18n } from "@/lib/i18n"
import { useProjectLiveSync } from "@/lib/realtime"
import { GREY, PROJECT_STATUS, SMPTE } from "@/lib/theme"

const NAV = [
  { href: "", tkey: "nav.dashboard", icon: LayoutDashboard, color: SMPTE.white },
  { href: "/script", tkey: "nav.script", icon: FileText, color: SMPTE.white },
  { href: "/shotlist", tkey: "nav.shotlist", icon: List, color: SMPTE.blue },
  { href: "/moodboard", tkey: "nav.moodboard", icon: ImageIcon, color: SMPTE.magenta },
  { href: "/people", tkey: "nav.people", icon: Users, color: SMPTE.yellow },
  { href: "/locations", tkey: "nav.locations", icon: MapPin, color: SMPTE.cyan },
  { href: "/props", tkey: "nav.props", icon: Package, color: SMPTE.magenta },
  { href: "/stylings", tkey: "nav.styling", icon: Layers, color: SMPTE.magenta },
  { href: "/equipment", tkey: "nav.equipment", icon: Camera, color: SMPTE.cyan },
  { href: "/schedule", tkey: "nav.schedule", icon: Calendar, color: SMPTE.blue },
  { href: "/budget", tkey: "nav.budget", icon: DollarSign, color: SMPTE.green },
  { href: "/exports", tkey: "nav.exports", icon: Download, color: SMPTE.white },
  { href: "/changelog", tkey: "nav.changelog", icon: History, color: SMPTE.green },
  { href: "/settings", tkey: "nav.settings", icon: Settings, color: GREY },
]

function useIsDesktop() {
  const [desktop, setDesktop] = useState(true)
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)")
    const update = () => setDesktop(mq.matches)
    update()
    mq.addEventListener("change", update)
    return () => mq.removeEventListener("change", update)
  }, [])
  return desktop
}

export default function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)
  const pathname = usePathname()
  const project = trpc.project.get.useQuery(
    { projectId: id },
    // no point retrying "you can't see this project"
    { retry: (count, err) => !isProjectAccessError(err) && count < 1 }
  )
  const { t } = useI18n()
  const tour = useTour()
  const base = `/projects/${id}`
  const isDesktop = useIsDesktop()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const closeDrawer = () => setDrawerOpen(false)
  const drawerModal = !isDesktop && drawerOpen
  const drawerRef = useDialog(drawerModal, closeDrawer)

  // Collaborators' edits land live: postgres_changes → tRPC invalidation.
  useProjectLiveSync(id)

  // First visit to a project → auto-launch the guided tour once (desktop only:
  // the coach-marks point at the sidebar).
  useEffect(() => {
    if (project.data && isDesktop && !hasSeenTour()) tour.start()
  }, [project.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // Navigating closes the mobile drawer.
  useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  const activeItem = NAV.find((item) =>
    item.href === "" ? pathname === base : pathname.startsWith(`${base}${item.href}`)
  )
  useDocumentTitle(activeItem ? t(activeItem.tkey) : null, project.data?.title)

  if (project.isError && isProjectAccessError(project.error)) {
    return <NotFoundView title={t("notFound.projectTitle")} hint={t("notFound.projectHint")} />
  }
  if (project.isError && !project.data) {
    return (
      <div className="flex-1 px-4 py-7 md:px-8">
        <QueryState query={project} />
      </div>
    )
  }

  return (
    <div className="flex flex-1">
      {drawerModal ? (
        <div className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={closeDrawer} aria-hidden="true" />
      ) : null}
      <aside
        id="project-nav"
        ref={drawerRef}
        role={drawerModal ? "dialog" : undefined}
        aria-modal={drawerModal ? true : undefined}
        aria-label={t("nav.projectNav")}
        tabIndex={-1}
        inert={!isDesktop && !drawerOpen}
        className={`fixed inset-y-0 left-0 z-50 w-64 shrink-0 overflow-y-auto border-r border-border-dim bg-bg-deep outline-none transition-transform md:static md:z-auto md:w-56 md:translate-x-0 md:overflow-visible ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="border-b border-border-dim px-4 py-4">
          <div className="flex items-start justify-between gap-2">
            <p className="font-display truncate text-xs font-bold" title={project.data?.title}>
              {project.data?.title ?? "…"}
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <IconButton label={t("tour.take")} onClick={tour.start} className="hidden md:inline-flex">
                <HelpCircle size={13} />
              </IconButton>
              <IconButton label={t("nav.closeMenu")} onClick={closeDrawer} className="md:hidden">
                <X size={15} />
              </IconButton>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            {project.data ? <StatusBadge status={PROJECT_STATUS[project.data.status]} /> : null}
            <PresenceBar projectId={id} />
          </div>
        </div>
        <nav className="p-2" aria-label={t("nav.projectNav")}>
          {NAV.map((item) => {
            const href = `${base}${item.href}`
            const active = item === activeItem
            return (
              <Link
                key={item.href}
                href={href}
                aria-current={active ? "page" : undefined}
                data-tour={item.tkey.replace(".", "-")}
                className={`mb-0.5 flex items-center gap-2.5 rounded-[3px] px-3 py-2 text-xs transition-colors ${
                  active ? "bg-surface text-text" : "text-muted hover:bg-surface-2 hover:text-text"
                }`}
              >
                <item.icon size={13} aria-hidden="true" style={{ color: active ? item.color : undefined }} />
                {t(item.tkey)}
              </Link>
            )
          })}
        </nav>
      </aside>
      <section className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-7">
        {/* Mobile: hamburger + project title (sidebar is a drawer below md) */}
        <div className="mb-4 flex items-center gap-3 md:hidden">
          <IconButton
            label={t("nav.openMenu")}
            aria-expanded={drawerOpen}
            aria-controls="project-nav"
            onClick={() => setDrawerOpen(true)}
            className="rounded-[3px] border border-border p-1.5"
          >
            <Menu size={16} />
          </IconButton>
          <p className="font-display min-w-0 truncate text-xs font-bold">{project.data?.title ?? "…"}</p>
          {activeItem ? <span className="truncate text-[11px] text-muted">· {t(activeItem.tkey)}</span> : null}
        </div>
        {children}
      </section>
      <Tour active={tour.active} onClose={tour.stop} />
    </div>
  )
}
