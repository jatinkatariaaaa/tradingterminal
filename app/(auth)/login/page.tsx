"use client"

import { useActionState } from "react"
import { AlertCircle, ArrowUpRight } from "lucide-react"
import { signIn, type AuthActionState } from "../actions"
import { AuthShell, AuthField } from "@/components/auth/auth-shell"
import { SITE_URL } from "@/components/terminal/brand"

const initial: AuthActionState = { error: null }

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" width={18} height={18} aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.7 4.6-6 8-11.3 8a12 12 0 1 1 0-24c3 0 5.7 1.1 7.8 3l5.7-5.7A20 20 0 0 0 24 4a20 20 0 1 0 19.6 16.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 16 19 13 24 13c3 0 5.7 1.1 7.8 3l5.7-5.7A20 20 0 0 0 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44a20 20 0 0 0 13.4-5.2l-6.2-5.2A12 12 0 0 1 12.7 28l-6.5 5A20 20 0 0 0 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2c-.4.4 6.6-4.8 6.6-14.8 0-1.3-.1-2.3-.4-3.5z" />
    </svg>
  )
}

export default function LoginPage() {
  const [state, action, pending] = useActionState(signIn, initial)

  return (
    <AuthShell>
      <div className="w-full max-w-[380px]">
        <h1 className="text-[28px] leading-tight font-bold tracking-[-0.03em]">Sign in</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-muted-foreground">Use the same login as your dashboard.</p>

        {/* Traders who joined with Google have no password. The website signs them in and sends them straight back here. */}
        <a
          href={`${SITE_URL}/go/terminal`}
          className="mt-8 flex h-12 items-center justify-center gap-2.5 rounded-xl border border-border bg-card text-[15px] font-semibold transition-colors hover:bg-accent"
        >
          <GoogleIcon />
          Continue with Google
        </a>

        <div className="my-6 flex items-center gap-3 text-[12px] font-medium text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          or with email and password
          <span className="h-px flex-1 bg-border" />
        </div>

        <form action={action} className="flex flex-col gap-4">
          <AuthField label="Email" name="email" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" required />
          <AuthField label="Password" name="password" type="password" autoComplete="current-password" placeholder="Your password" required />

          {state.error ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-loss/30 bg-loss/10 px-3.5 py-3 text-[13px] font-medium text-loss">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{state.error}</span>
            </div>
          ) : null}

          <button type="submit" disabled={pending} className="mt-1 h-12 rounded-xl bg-primary text-[15px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
            {pending ? "Signing in\u2026" : "Sign in"}
          </button>
          <a href={`${SITE_URL}/login`} className="text-center text-[13px] font-medium text-muted-foreground hover:text-foreground">
            Forgot your password?
          </a>
        </form>

        <div className="mt-8 rounded-2xl border border-border bg-card p-4">
          <p className="text-[13.5px] font-semibold">New to The People Prop?</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">Create your login on the website, pick an account type, and it appears here once it is issued.</p>
          <a href={`${SITE_URL}/login?mode=signup`} className="mt-3 inline-flex items-center gap-1 text-[13.5px] font-semibold text-foreground underline decoration-volt decoration-2 underline-offset-4">
            Create an account <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </AuthShell>
  )
}
