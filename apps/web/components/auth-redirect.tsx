"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"

/** On /login and /register: an already signed-in user goes straight to their projects. */
export function RedirectIfSignedIn() {
  const router = useRouter()
  useEffect(() => {
    let cancelled = false
    supabase()
      .auth.getSession()
      .then(({ data }) => {
        if (!cancelled && data.session) router.replace("/projects")
      })
    return () => {
      cancelled = true
    }
  }, [router])
  return null
}

/** Demo credentials are shown only where explicitly enabled (local/dev, demo deployments). */
export const SHOW_DEMO_LOGIN = process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN === "true"
