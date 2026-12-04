"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { trpc } from "@/lib/trpc"
import {
  type Lang, type Vars, setCurrentLang, translate, translatePlural, formatDate, formatMoney, formatNumber,
} from "@/lib/i18n-core"

export type { Lang } from "@/lib/i18n-core"
export {
  formatDate, formatMoney, formatNumber, formatTime, translate, translatePlural, getLang,
  DATE_TIME_SHORT, DATE_LONG_UTC, DATE_SHORT_UTC,
} from "@/lib/i18n-core"

// Dictionary lives in lib/dict.ts (flat dot-namespaced keys → { EN, ES }).
// Domain data (shot descriptions, names) stays as entered.

interface I18nCtx {
  lang: Lang
  setLang: (l: Lang) => void
  /** translate a key, with optional {var} interpolation */
  t: (key: string, vars?: Vars) => string
  /** plural-aware translate: uses `${key}.one` / `${key}.other`, {count} is filled in */
  tp: (key: string, count: number, vars?: Vars) => string
  /** Intl date formatting in the current language */
  fmtDate: (d: Date | string | number, opts?: Intl.DateTimeFormatOptions) => string
  /** Intl currency formatting in the current language (USD by default) */
  fmtMoney: (n: number, currency?: string) => string
  fmtNumber: (n: number) => string
}

const Ctx = createContext<I18nCtx>({
  lang: "EN",
  setLang: () => {},
  t: (k, v) => translate(k, v, "EN"),
  tp: (k, n, v) => translatePlural(k, n, v, "EN"),
  fmtDate: (d, o) => formatDate(d, "EN", o),
  fmtMoney: (n, c) => formatMoney(n, "EN", c),
  fmtNumber: (n) => formatNumber(n, "EN"),
})

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("EN")
  const me = trpc.me.useQuery()
  const setLanguage = trpc.setLanguage.useMutation()

  // Keep the module-level language (used by parseApiError, theme labels…)
  // in step before children render.
  setCurrentLang(lang)

  // hydrate from localStorage first (instant), then reconcile with the server
  useEffect(() => {
    const stored = typeof window !== "undefined" ? (window.localStorage.getItem("frame-lang") as Lang | null) : null
    if (stored === "EN" || stored === "ES") setLangState(stored)
  }, [])
  useEffect(() => {
    if (me.data?.language && me.data.language !== lang && !window.localStorage.getItem("frame-lang")) {
      setLangState(me.data.language as Lang)
    }
  }, [me.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // <html lang> follows the UI language (screen readers, hyphenation, spellcheck)
  useEffect(() => {
    document.documentElement.lang = lang === "ES" ? "es" : "en"
  }, [lang])

  const setLang = useCallback(
    (l: Lang) => {
      setLangState(l)
      window.localStorage.setItem("frame-lang", l)
      setLanguage.mutate({ language: l })
    },
    [setLanguage]
  )

  const value = useMemo<I18nCtx>(
    () => ({
      lang,
      setLang,
      t: (key, vars) => translate(key, vars, lang),
      tp: (key, count, vars) => translatePlural(key, count, vars, lang),
      fmtDate: (d, opts) => formatDate(d, lang, opts),
      fmtMoney: (n, currency) => formatMoney(n, lang, currency),
      fmtNumber: (n) => formatNumber(n, lang),
    }),
    [lang, setLang]
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useI18n() {
  return useContext(Ctx)
}

/** Sets document.title to "part · part · FRAME" while mounted. */
export function useDocumentTitle(...parts: (string | null | undefined | false)[]) {
  const title = [...parts.filter(Boolean), "FRAME"].join(" · ")
  useEffect(() => {
    document.title = title
  }, [title])
}
