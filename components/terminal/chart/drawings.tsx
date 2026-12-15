"use client"
import { useEffect, useState, type RefObject } from "react"
import type { IChartApi, UTCTimestamp } from "lightweight-charts"
import type { ChartApi } from "../chart-api"
export type Tool = "Pan" | "Trend" | "Level" | "Box" | "Fib"
type Point = { time: number; price: number }
type Drawing = { tool: Tool; a: Point; b: Point }
export function Drawings({
  chart,
  bridge,
  tool,
  done,
  storage,
  undo,
}: {
  chart: RefObject<IChartApi | null>
  bridge: RefObject<ChartApi | null>
  tool: Tool
  done: () => void
  storage: string
  undo: number
}) {
  const [lines, setLines] = useState<Drawing[]>([])
  const [first, setFirst] = useState<Point | null>(null)
  const [prev, setPrev] = useState(undo)
  const [, paint] = useState(0)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? "[]")
      if (Array.isArray(saved))
        setLines(
          saved
            .filter((d) => [d?.a?.price, d?.a?.time, d?.b?.price, d?.b?.time].every(Number.isFinite))
            .slice(-30),
        )
    } catch {}
  }, [storage])
  useEffect(() => setFirst(null), [tool])
  useEffect(() => {
    if (!lines.length && !first) return
    const redraw = () => {
      if (!document.hidden) paint((n) => n + 1)
    }
    const ts = chart.current?.timeScale()
    ts?.subscribeVisibleLogicalRangeChange(redraw)
    const interval = setInterval(redraw, 180)
    return () => {
      clearInterval(interval)
      if (chart.current) ts?.unsubscribeVisibleLogicalRangeChange(redraw)
    }
  }, [chart, lines, first])
  const save = (next: Drawing[]) => {
    setLines(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {}
  }
  useEffect(() => {
    if (undo !== prev) {
      setPrev(undo)
      setFirst(null)
      save(lines.slice(0, -1))
    }
  }, [undo, prev, lines])
  const xy = (p: Point) => {
    const x = chart.current?.timeScale().timeToCoordinate(p.time as UTCTimestamp),
      y = bridge.current?.priceToY(p.price)
    return x == null || y == null ? null : { x, y }
  }
  const dot = first ? xy(first) : null
  return (
    <svg
      className="absolute inset-0 z-20 w-full h-full"
      style={{
        pointerEvents: tool === "Pan" ? "none" : "auto",
        touchAction: "none",
        cursor: "crosshair",
        height: bridge.current?.paneHeight() || "100%",
      }}
      onPointerDown={(e) => {
        if (tool === "Pan" || e.button !== 0) return
        const box = e.currentTarget.getBoundingClientRect()
        const time = chart.current?.timeScale().coordinateToTime(e.clientX - box.left)
        const price = bridge.current?.yToPrice(e.clientY - box.top)
        if (typeof time !== "number" || price == null || price <= 0) return
        const p = { time, price }
        if (!first && tool !== "Level") {
          setFirst(p)
          return
        }
        save([...lines, { tool, a: first ?? p, b: p }].slice(-30))
        setFirst(null)
        done()
      }}
    >
      {lines.map((d, i) => {
        const a = xy(d.a),
          b = xy(d.b)
        if (!a || !b) return null
        return (
          <g key={i} stroke="#36afed" fill="none" strokeWidth={1.5}>
            {d.tool === "Box" ? (
              <rect
                x={Math.min(a.x, b.x)}
                y={Math.min(a.y, b.y)}
                width={Math.abs(a.x - b.x)}
                height={Math.abs(a.y - b.y)}
                fill="#36afed22"
              />
            ) : d.tool === "Fib" ? (
              [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((r) => {
                const y = a.y + r * (b.y - a.y)
                return (
                  <g key={r}>
                    <line x1={a.x} x2={b.x} y1={y} y2={y} />
                    <text x={Math.min(a.x, b.x) + 2} y={y - 3} fontSize="10" fill="#36afed" stroke="none">
                      {r}
                    </text>
                  </g>
                )
              })
            ) : (
              <line x1={d.tool === "Level" ? 0 : a.x} x2={d.tool === "Level" ? "100%" : b.x} y1={a.y} y2={b.y} />
            )}
          </g>
        )
      })}
      {dot && <circle cx={dot.x} cy={dot.y} r={4} fill="#36afed" />}
      {tool !== "Pan" && (
        <text x={10} y={38} fontSize={12} fill="#36afed">
          {first ? "Select the end point" : "Select a point on a candle"}
        </text>
      )}
    </svg>
  )
}
