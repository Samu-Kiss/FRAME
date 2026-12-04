"use client"

import { useEffect } from "react"
import Link from "next/link"
import { RotateCw } from "lucide-react"
import { parseApiError } from "@/lib/errors"
import { Button, ErrorNote } from "@/components/ui"
import { useI18n } from "@/lib/i18n"

/** Shared body for Next.js error.tsx boundaries. */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n()
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-24 text-center">
      <h1 className="font-display mb-4 text-lg font-bold uppercase tracking-[0.15em]">{t("errorPage.title")}</h1>
      <ErrorNote message={parseApiError(error)} />
      <div className="mt-6 flex gap-2">
        <Button variant="ghost" onClick={reset}>
          <span className="flex items-center gap-1.5"><RotateCw size={12} aria-hidden="true" /> {t("common.retry")}</span>
        </Button>
        <Link
          href="/projects"
          className="font-display rounded-[3px] border border-border px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] hover:border-muted"
        >
          {t("notFound.back")}
        </Link>
      </div>
    </div>
  )
}
