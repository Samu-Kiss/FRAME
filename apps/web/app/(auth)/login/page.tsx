"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { authErrorMessage } from "@/lib/authErrors"
import { Button, Card, Field, Input, ErrorNote } from "@/components/ui"
import { SHOW_DEMO_LOGIN } from "@/components/auth-redirect"
import { useDocumentTitle, useI18n } from "@/lib/i18n"

export default function LoginPage() {
  const router = useRouter()
  const { t } = useI18n()
  useDocumentTitle(t("auth.signIn"))
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const { error } = await supabase().auth.signInWithPassword({ email, password })
      if (error) setError(authErrorMessage(error))
      else router.replace("/projects")
    } catch (err) {
      setError(authErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <h1 className="font-display mb-5 text-center text-sm font-bold uppercase tracking-[0.2em]">{t("auth.signIn")}</h1>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={t("auth.email")}>
          <Input
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
            placeholder="you@production.co"
          />
        </Field>
        <Field label={t("auth.password")}>
          <Input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            placeholder="••••••••"
          />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? t("auth.signingIn") : t("auth.signIn")}
        </Button>
      </form>
      <p className="mt-5 text-center text-xs text-muted">
        {t("auth.noAccount")}{" "}
        <Link href="/register" className="text-smpte-cyan hover:underline">
          {t("auth.createOne")}
        </Link>
      </p>
      {SHOW_DEMO_LOGIN ? (
        <p className="mt-2 text-center text-[10px] text-muted">
          {t("auth.demo")}: demo@frame.app / frame-demo-1234
        </p>
      ) : null}
    </Card>
  )
}
