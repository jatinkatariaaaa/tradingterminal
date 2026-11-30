import type { NextRequest, NextResponse } from "next/server"
import { updateSession } from "@/lib/supabase/middleware"

export async function proxy(request: NextRequest) {
  return clearHostOnlyAuthCookies(request, await updateSession(request))
}

/** Marks a browser whose host-only login cookies were already cleared. */
const SCOPE_MARK = "tpp_auth_scope"

/**
 * After the move to a new Vercel team (2026-11-30) the terminal ran for a while without
 * NEXT_PUBLIC_COOKIE_DOMAIN, and its middleware never passed the domain when it refreshed a session,
 * so the login cookie could be written for trade.thepeopleprop.live only. Next to the shared
 * .thepeopleprop.live cookie that copy makes the browser refresh a dead token in a loop. Once per
 * browser, expire every host-only sb-* cookie; the shared cookie (it has a Domain) stays.
 */
function clearHostOnlyAuthCookies(request: NextRequest, response: NextResponse) {
  const domain = process.env.NEXT_PUBLIC_COOKIE_DOMAIN
  if (!domain || request.cookies.has(SCOPE_MARK)) return response
  const names = new Set(request.cookies.getAll().map((c) => c.name).filter((n) => n.startsWith("sb-")))
  // set the mark first: cookies.set rewrites the Set-Cookie headers, the raw ones below must come after
  response.cookies.set(SCOPE_MARK, "1", { domain, path: "/", maxAge: 60 * 60 * 24 * 400, sameSite: "lax", secure: true, httpOnly: true })
  for (const name of names) response.headers.append("set-cookie", `${name}=; Path=/; Max-Age=0; SameSite=Lax; Secure`)
  return response
}

export const config = {
  // Run on all routes except static assets and image optimisation.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
}
