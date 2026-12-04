"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { MailCheck } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { authErrorMessage } from "@/lib/authErrors"
import { Button, Card, Field, Input, ErrorNote } from "@/components/ui"
import { useDocumentTitle, useI18n } from "@/lib/i18n"
import { SMPTE } from "@/lib/theme"

export default function RegisterPage() {
  const router = useRouter()
  const { t } = useI18n()
  useDocumentTitle(t("auth.createAccount"))
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // email confirmation is on: signUp succeeds without a session
  const [confirmSent, setConfirmSent] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const { data, error } = await supabase().auth.signUp({
        email,
        password,
        options: { data: { name } },
      })
      if (error) setError(authErrorMessage(error))
      else if (data.session) router.replace("/projects")
      else setConfirmSent(true)
    } catch (err) {
      setError(authErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  if (confirmSent) {
    return (
      <Card>
        <div role="status" className="flex flex-col items-center text-center">
          <MailCheck size={28} aria-hidden="true" style={{ color: SMPTE.green }} />
          <h1 className="font-display mt-4 text-sm font-bold uppercase tracking-[0.2em]">{t("auth.checkEmail")}</h1>
          <p className="mt-3 text-xs leading-relaxed text-muted">{t("auth.checkEmailHint", { email })}</p>
        </div>
        <p className="mt-6 text-center text-xs text-muted">
          <Link href="/login" className="text-smpte-cyan hover:underline">
            {t("auth.backToSignIn")}
          </Link>
        </p>
      </Card>
    )
  }

  return (
    <Card>
      <h1 className="font-display mb-5 text-center text-sm font-bold uppercase tracking-[0.2em]">{t("auth.createAccount")}</h1>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={t("field.name")}>
          <Input name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ana Riera" />
        </Field>
        <Field label={t("auth.email")}>
          <Input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder="you@production.co"
          />
        </Field>
        <Field label={t("auth.password")}>
          <Input
            type="password"
            name="new-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            placeholder={t("auth.passwordHint")}
          />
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
