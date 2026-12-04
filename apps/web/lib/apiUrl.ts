// Single source of truth for the API origin. Local dev default matches
// apps/api (PORT 4001); set NEXT_PUBLIC_API_URL in every deployed env.
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4001").replace(/\/+$/, "")

/** Absolute URL for an API path, e.g. apiUrl("/upload"). */
export function apiUrl(path: string): string {
  return `${API_URL}${path.startsWith("/") ? path : `/${path}`}`
}

/** `url` when it is an absolute http(s) URL, otherwise undefined (safe for href). */
export function safeHttpUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  try {
    const { protocol } = new URL(url)
    return protocol === "http:" || protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}
