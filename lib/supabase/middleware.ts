import { NextResponse, type NextRequest } from "next/server"
import { createServerClient } from "@supabase/ssr"

// Routes reachable without a session. Everything else requires authentication.
const PUBLIC_PATHS = ["/login", "/signup", "/api/admin", "/api/health"]
// These routes validate and refresh the session through requireUser().
const AUTHENTICATED_TRADE_ROUTES = new Set(
  ["open", "place-order", "close", "partial-close", "modify", "cancel", "modify-order"]
    .map((route) => `/api/trade/${route}`),
)

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * Refreshes the Supabase auth session on every request, keeps the auth cookies
 * in sync, and enforces the route gate:
 *   - Unauthenticated users hitting any non-public route are sent to /login.
 *   - Authenticated users hitting /login or /signup are sent to the terminal.
 * Call this from the root middleware so Server Components always see a fresh
 * session and protected routes are never rendered for anonymous users.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })
  if (AUTHENTICATED_TRADE_ROUTES.has(request.nextUrl.pathname)) return response

  // Unlisted educational replays render the same page for visitors and signed-in traders.
  if (request.nextUrl.pathname.startsWith("/replay/")) return response

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  // If Supabase isn't configured yet, skip auth entirely — the app still runs
  // locally without a backend (the gate would otherwise lock everyone out).
  if (!url || !anonKey) return response

  // The login cookie is shared with the website on the parent domain (".thepeopleprop.live"). A refresh
  // written without the domain would leave a trade-only copy that shadows the shared one.
  const cookieDomain = process.env.NEXT_PUBLIC_COOKIE_DOMAIN
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet: any[]) => {
        for (const { name, value } of toSet) {
          request.cookies.set(name, value)
        }
        response = NextResponse.next({ request })
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, options)
        }
      },
    },
    cookieOptions: cookieDomain ? { domain: cookieDomain } : undefined,
  })

  // Verify the session without a round trip to Supabase Auth: getClaims checks the access token's
  // signature against the project's published signing key (cached in memory) and its expiry. An
  // expired access token is still refreshed via the cookie, exactly as before. The trade routes
  // (requireUser) and the admin routes still confirm the session with Auth (getUser) themselves.
  const { data } = await supabase.auth.getClaims()
  const user = data?.claims ?? null

  const { pathname } = request.nextUrl
  const onPublicPath = isPublicPath(pathname)

  // Strict gate: no session + protected route → redirect to /login, preserving
  // the intended destination so we can return there after sign-in.
  if (!user && !onPublicPath) {
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = "/login"
    loginUrl.search = ""
    if (pathname !== "/") loginUrl.searchParams.set("redirectTo", pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Already signed in but sitting on an auth page → send to the terminal.
  if (user && onPublicPath) {
    const homeUrl = request.nextUrl.clone()
    homeUrl.pathname = "/"
    homeUrl.search = ""
    return NextResponse.redirect(homeUrl)
  }

  return response
}
