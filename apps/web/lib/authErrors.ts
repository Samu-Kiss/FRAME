import { translate } from "./i18n-core"
import { isNetworkError } from "./errors"

/** Shape of a Supabase AuthError we care about (code is set by GoTrue ≥ 2.x). */
interface AuthErrorLike {
  message?: string
  code?: string
  status?: number
}

/**
 * Translated, user-facing message for a Supabase auth error — never the raw
 * English GoTrue text. Pure: exported for tests.
 */
export function authErrorKey(error: unknown): string {
  const e = (error ?? {}) as AuthErrorLike
  const code = e.code ?? ""
  const message = e.message ?? ""

  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "auth.err.invalidCredentials"
  if (code === "email_not_confirmed" || /email not confirmed/i.test(message)) return "auth.err.emailNotConfirmed"
  if (code === "user_already_exists" || code === "email_exists" || /already (been )?registered|already exists/i.test(message))
    return "auth.err.emailTaken"
  if (code === "weak_password" || /password (should|must)|weak password/i.test(message)) return "auth.err.weakPassword"
  if (code === "email_address_invalid" || /invalid email|unable to validate email/i.test(message)) return "auth.err.invalidEmail"
  if (
    e.status === 429 ||
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    /rate limit|too many requests/i.test(message)
  )
    return "auth.err.rateLimit"
  if (code === "signup_disabled" || /signups? not allowed/i.test(message)) return "auth.err.signupDisabled"
  if (isNetworkError(error)) return "error.NETWORK"
  return "auth.err.generic"
}

export function authErrorMessage(error: unknown): string {
  return translate(authErrorKey(error))
}
