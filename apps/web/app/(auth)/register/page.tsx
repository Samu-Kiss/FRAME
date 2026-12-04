"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { Button, Card, Field, Input, ErrorNote } from "@/components/ui"
import { useDocumentTitle, useI18n } from "@/lib/i18n"

export default function RegisterPage() {
  const router = useRouter()
  const { t } = useI18n()
  useDocumentTitle(t("auth.createAccount"))
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const { error } = await supabase().auth.signUp({
      email,
      password,
      options: { data: { name } },
    })
    setLoading(false)
    if (error) setError(error.message)
    else router.replace("/projects")
  }

  return (
    <Card>
      <h1 className="font-display mb-5 text-center text-sm font-bold uppercase tracking-[0.2em]">{t("auth.createAccount")}</h1>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={t("field.name")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ana Riera" />
        </Field>
        <Field label={t("auth.email")}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@production.co" />
        </Field>
        <Field label={t("auth.password")}>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} placeholder={t("auth.passwordHint")} />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? t("common.creating") : t("auth.createAccount")}
        </Button>
      </form>
      <p className="mt-5 text-center text-xs text-muted">
        {t("auth.already")}{" "}
        <Link href="/login" className="text-smpte-cyan hover:underline">
          {t("auth.signIn")}
        </Link>
      </p>
    </Card>
  )
}
