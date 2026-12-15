"use client"
import { useState } from "react"
import type { OpenPosition } from "@/lib/trading/types"
import { useTrading } from "./trading-provider"
import { pipsToPrice } from "./ticket/pip-utils"
export function Protection({ position: p }: { position: OpenPosition }) {
  const { modifyPosition, isSubmitting } = useTrading()
  const [distance, setDistance] = useState(String(p.trailingPips ?? 30))
  const valid = /^[1-9]\d{0,5}$/.test(distance) && Number(distance) <= 100000
  const save = (mode: "trail" | "off" | "entry") =>
    modifyPosition(p.id, null, null, { mode, pips: mode === "trail" ? Number(distance) : undefined })
  return (
    <section className="rounded-xl border p-3 text-xs space-y-2">
      <div className="flex items-center justify-between">
        <b>Stop protection</b>
        <button className="text-primary font-semibold" disabled={isSubmitting} onClick={() => save("entry")}>
          Break even
        </button>
      </div>
      <p className="text-muted-foreground">
        Break even sets SL to entry before fees. Trailing runs on server quote snapshots, even when you leave.
      </p>
      <div className="flex items-center gap-2">
        <input
          aria-label="Trailing distance in pips"
          className="bg-secondary rounded-lg w-20 p-2"
          type="number"
          min={1}
          max={100000}
          value={distance}
          onChange={(e) => setDistance(e.target.value)}
        />{" "}
        pips
        <button
          className="bg-primary text-primary-foreground px-3 py-2 rounded-lg disabled:opacity-40"
          disabled={isSubmitting || !valid}
          onClick={() => save("trail")}
        >
          {p.trailingPips ? "Update" : "Trail"}
        </button>
        {p.trailingPips && (
          <button className="underline" disabled={isSubmitting} onClick={() => save("off")}>
            Off
          </button>
        )}
      </div>
      {valid && (
        <p>
          Current SL {p.stopLoss == null ? "—" : p.stopLoss.toFixed(p.digits)} · Distance{" "}
          {pipsToPrice(p.symbol, Number(distance)).toFixed(p.digits)} ·{" "}
          {p.trailingPips ? "Active " + p.trailingPips + " pips" : "Off"}
        </p>
      )}
    </section>
  )
}
