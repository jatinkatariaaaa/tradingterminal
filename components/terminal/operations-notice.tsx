"use client"

import { useEffect, useState } from "react"
import { createSupabaseBrowserClient } from "@/lib/supabase/client"
import { useTradingState } from "./trading-provider"

type Notice = { symbol: string | null; starts: string; ends: string; active: boolean; reason: string }
const stamp = (value: string) => new Date(value).toLocaleString("en-GB", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
})

/** This is advisory. Entry restrictions are enforced by the database, even on older terminals. */
export function OperationsNotice() {
  const { accountId } = useTradingState()
  const [notices, setNotices] = useState<Notice[]>([])
  const [hidden, hide] = useState("")
  useEffect(() => {
    if (!accountId) return
    const client = createSupabaseBrowserClient()
    let running = false
    let stopped = false
    const refresh = async () => {
      if (stopped || running || document.hidden) return
      running = true
      try {
        const { data, error } = await client.rpc("ops_terminal", { p_account: accountId })
          .abortSignal(AbortSignal.timeout(10000))
        if (!stopped) setNotices(!error && Array.isArray(data) ? data : [])
      } catch {
        if (!stopped) setNotices([])
        // Presence failures must not block trade management or reconnect the price stream.
      } finally { running = false }
    }
    void refresh()
    const timer = setInterval(refresh, 40000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [accountId])
  const key = JSON.stringify(notices)
  if (!accountId || !notices.length || key === hidden) return null
  return <aside role="status" className="fixed top-2 left-1/2 -translate-x-1/2 z-50 w-[94vw] max-w-lg rounded-xl bg-amber-100 text-amber-950 shadow-xl text-xs">
    <button aria-label="Dismiss trading notice" className="absolute right-0 top-0 px-4 py-3 font-bold" onClick={() => hide(key)}>✕</button>
    <div className="max-h-32 overflow-y-auto p-3 pr-10 space-y-1">
      {notices.map(n => <p key={(n.symbol ?? "all") + n.starts}>
        <b>{n.symbol ?? "All instruments"} · {n.active ? "Close only" : "Close only from " + stamp(n.starts)} until {stamp(n.ends)} IST.</b> {n.reason}
      </p>)}
      <p>New trades and pending fills pause during the window. Exits and order cancellations remain available.</p>
    </div>
  </aside>
}
