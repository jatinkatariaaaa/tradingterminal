"use client"
import { useEffect, useState } from "react"
type Entry = { ms: number; ok: boolean; action: string }
const name = "tpp:execution"
const samples: Entry[] = []
export async function executionFetch(url: string, init: RequestInit) {
  const start = performance.now()
  let ok = false
  try {
    const response = await fetch(url, init)
    ok = response.ok
    return response
  } finally {
    samples.push({ ms: Math.round(performance.now() - start), ok, action: url.split("/").pop()! })
    if (samples.length > 50) samples.shift()
    window.dispatchEvent(new Event(name))
  }
}
export function ExecutionMonitor() {
  const [rows, setRows] = useState<Entry[]>([])
  useEffect(() => {
    const update = () => setRows(samples.slice())
    update()
    window.addEventListener(name, update)
    return () => window.removeEventListener(name, update)
  }, [])
  const sorted = rows.map((r) => r.ms).sort((a, b) => a - b)
  const last = rows.at(-1)
  return (
    <details className="relative shrink-0 text-[11px]">
      <summary className="cursor-pointer tabular-nums">
        {last ? "Order " + last.ms + " ms" : "Order timing"}
      </summary>
      <div className="absolute right-0 top-6 z-50 w-52 rounded-lg bg-popover text-popover-foreground shadow-lg border p-3">
        <b>Request round trip</b>
        <p>Browser to server response headers. Last {rows.length} trade requests.</p>
        {last && (
          <p className="mt-2">
            {last.action} · {last.ok ? "Accepted" : "Failed"} · {last.ms} ms
            <br />
            Median {sorted[Math.ceil(rows.length / 2) - 1]} ms · P95 {sorted[Math.ceil(rows.length * 0.95) - 1]} ms
            <br />
            {rows.filter((r) => !r.ok).length} failed
          </p>
        )}
      </div>
    </details>
  )
}
