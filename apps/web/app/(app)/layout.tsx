"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { LogOut } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { trpc } from "@/lib/trpc"
import { SmpteBar, Logo, Spinner, MonoChip, IconButton, ConfirmProvider } from "@/components/ui"
import { NotificationBell } from "@/components/notifications"
import { OfflineBanner } from "@/components/offline-banner"
import { useI18n } from "@/lib/i18n"
import { SMPTE, GREY } from "@/lib/theme"

const PLAN_COLOR: Record<string, string> = { FREE: GREY, PRO: SMPTE.blue, TEAM: SMPTE.cyan }

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [authed, setAuthed] = useState<boolean | null>(null)

  useEffect(() => {
    const sb = supabase()
    sb.auth.getSession().then(({ data }) => {
      if (!data.session) router.replace("/login")
      else setAuthed(true)
    })
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace("/login")
    })
    return () => sub.subscription.unsubscribe()
  }, [router])

  if (!authed) return <Spinner />
  return (
    <ConfirmProvider>
      <Shell>{children}</Shell>
    </ConfirmProvider>
  )
}

function LanguageToggle() {
  const { lang, setLang, t } = useI18n()
  return (
    <div role="group" aria-label={t("common.language")} className="flex overflow-hidden rounded-[3px] border border-border">
      {(["EN", "ES"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          aria-label={l === "EN" ? "English" : "Español"}
          lang={l === "EN" ? "en" : "es"}
          className={`font-mono cursor-pointer px-2 py-1 text-[10px] font-semibold tracking-wider ${
            lang === l ? "bg-surface text-text" : "text-muted hover:text-text"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const me = trpc.me.useQuery()
  const { t } = useI18n()

  return (
    <div className="flex min-h-screen flex-col">
      <SmpteBar h={4} />
      <header className="flex items-center justify-between gap-3 border-b border-border-dim bg-bg-deep px-4 py-3 sm:px-6">
        <Link href="/projects" aria-label={t("common.projects")} className="shrink-0">
          <span className="hidden sm:block"><Logo size="sm" /></span>
          <span className="sm:hidden"><Logo size="sm" compact /></span>
        </Link>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {me.data ? (
            <>
              <span className="hidden sm:inline">
                <MonoChip color={PLAN_COLOR[me.data.plan] ?? GREY}>{me.data.plan}</MonoChip>
              </span>
              <span className="hidden truncate text-xs text-muted md:inline">{me.data.email}</span>
            </>
          ) : null}
          <LanguageToggle />
          <NotificationBell />
          <IconButton
            label={t("common.signOut")}
            onClick={async () => {
              await supabase().auth.signOut()
              router.replace("/login")
            }}
          >
            <LogOut size={15} />
          </IconButton>
        </div>
      </header>
      <OfflineBanner />
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  )
}
