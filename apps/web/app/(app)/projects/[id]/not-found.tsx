"use client"

import { NotFoundView } from "@/components/ui"
import { useI18n } from "@/lib/i18n"

export default function ProjectNotFound() {
  const { t } = useI18n()
  return <NotFoundView title={t("notFound.pageTitle")} hint={t("notFound.pageHint")} />
}
