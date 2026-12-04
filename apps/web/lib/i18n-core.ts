// Framework-agnostic i18n core: current language, dictionary lookup,
// pluralization and Intl formatters. No React here so plain modules
// (lib/errors.ts, lib/theme.ts) can translate too. The React layer lives in
// lib/i18n.tsx and keeps `currentLang` in sync with the user's choice.

import { DICT } from "./dict"

export type Lang = "EN" | "ES"

let currentLang: Lang = "EN"

/** Language the UI is currently rendered in (set by I18nProvider). */
export function getLang(): Lang {
  return currentLang
}

/** Called by I18nProvider whenever the language changes. */
export function setCurrentLang(lang: Lang): void {
  currentLang = lang
}

/** BCP-47 locale used for Intl formatting. Spanish targets Latin America. */
export function localeFor(lang: Lang = currentLang): string {
  return lang === "ES" ? "es-419" : "en-US"
}

export type Vars = Record<string, string | number>

function interpolate(s: string, vars?: Vars): string {
  if (!vars) return s
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

/** Returns the translation, or undefined when the key is missing. */
export function lookup(key: string, lang: Lang = currentLang): string | undefined {
  const entry = DICT[key]
  return entry ? (entry[lang] ?? entry.EN) : undefined
}

/** Translate `key` with optional `{var}` interpolation. Falls back to the key. */
export function translate(key: string, vars?: Vars, lang: Lang = currentLang): string {
  return interpolate(lookup(key, lang) ?? key, vars)
}

/**
 * Plural-aware translation. Looks up `${key}.${rule}` where rule comes from
 * Intl.PluralRules (one / other / many…), falling back to `${key}.other`.
 * `{count}` is replaced with the locale-formatted number.
 */
export function translatePlural(key: string, count: number, vars?: Vars, lang: Lang = currentLang): string {
  const rule = new Intl.PluralRules(localeFor(lang)).select(count)
  const s = lookup(`${key}.${rule}`, lang) ?? lookup(`${key}.other`, lang) ?? key
  return interpolate(s, { count: formatNumber(count, lang), ...vars })
}

type DateInput = Date | string | number

/** Short date + time, e.g. "Dec 4, 12:45 PM" / "4 dic, 12:45 p.m." */
export const DATE_TIME_SHORT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
/** Calendar date stored as UTC midnight, e.g. "Thursday, March 5". */
export const DATE_LONG_UTC: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }
/** Calendar date stored as UTC midnight, e.g. "Mar 5". */
export const DATE_SHORT_UTC: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" }

export function formatDate(d: DateInput, lang: Lang = currentLang, opts: Intl.DateTimeFormatOptions = DATE_TIME_SHORT): string {
  const date = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat(localeFor(lang), opts).format(date)
}

export function formatTime(d: DateInput, lang: Lang = currentLang): string {
  return formatDate(d, lang, { hour: "2-digit", minute: "2-digit" })
}

export function formatNumber(n: number, lang: Lang = currentLang, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(localeFor(lang), opts).format(n)
}

export function formatMoney(n: number, lang: Lang = currentLang, currency = "USD", maximumFractionDigits = 0): string {
  return new Intl.NumberFormat(localeFor(lang), {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits,
  }).format(n)
}
