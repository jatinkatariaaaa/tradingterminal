"use client"
import { useEffect, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { Trash2, Undo2 } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { IChartApi, UTCTimestamp } from "lightweight-charts"
import type { ChartApi } from "../chart-api"
export type Tool = "Pan" | "Trend" | "Level" | "Box" | "Fib"
type Point = { time: number; price: number }
type Drawing = { tool: Tool; a: Point; b: Point }
export function Drawings({
  chart,
  bridge,
  controls,
  digits,
  symbol,
  storage,
}: {
  chart: RefObject<IChartApi | null>
  bridge: RefObject<ChartApi | null>
  controls: HTMLDivElement | null
  digits: number
  symbol: string
  storage: string
}) {
  const [lines, setLines] = useState<Drawing[]>([])
  const [first, setFirst] = useState<Point | null>(null)
  const [tool, draw] = useState<Tool>("Pan")
  const [past, setPast] = useState<Drawing[][]>([])
  const [menu, setMenu] = useState(false)
  const [confirmClear, askClear] = useState(false)
  const [highlight, preview] = useState<number | null>(null)
  const [ready, setReady] = useState(false)
  const [, paint] = useState(0)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? "[]")
      if (Array.isArray(saved))
        setLines(
          saved
            .filter(
              (d) =>
                ["Box", "Trend", "Level", "Fib"].includes(d?.tool) &&
                [d?.a?.price, d?.a?.time, d?.b?.price, d?.b?.time].every(Number.isFinite),
            )
            .slice(-30),
        )
    } catch {
    } finally {
      setReady(true)
    }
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
  const persist = (next: Drawing[]) => {
    setLines(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {}
  }
  const save = (next: Drawing[]) => {
    setPast((history) => [...history.slice(-29), lines])
    persist(next)
  }
  const undo = () => {
    if (first) {
      setFirst(null)
      draw("Pan")
      return
    }
    if (past.length) {
      persist(past[past.length - 1])
      setPast((history) => history.slice(0, -1))
    } else if (lines.length) persist(lines.slice(0, -1))
  }
  const close = () => {
    setMenu(false)
    askClear(false)
    preview(null)
  }
  const remove = (index: number | null) => {
    save(index === null ? [] : lines.filter((_, i) => i !== index))
    setFirst(null)
    draw("Pan")
    close()
  }
  const tools: Tool[] = ["Pan", "Trend", "Level", "Box", "Fib"]
  const xy = (p: Point) => {
    const x = chart.current?.timeScale().timeToCoordinate(p.time as UTCTimestamp),
      y = bridge.current?.priceToY(p.price)
    return x == null || y == null ? null : { x, y }
  }
  const dot = first ? xy(first) : null
  return (
    <>
      {controls &&
        createPortal(
          <>
            <select
              aria-label="Drawing tool"
              className="h-8 w-16 min-w-0 rounded-md bg-secondary px-1 font-semibold @min-[510px]:hidden"
              value={tool}
              onChange={(e) => draw(e.target.value as Tool)}
            >
              {tools.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <div className="hidden @min-[510px]:flex" role="group" aria-label="Drawing tools">
              {tools.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => draw(t)}
                  aria-pressed={tool === t}
                  className="h-8 rounded-md px-2 font-medium hover:bg-secondary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                >
                  {t}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Undo drawing"
              title={first ? "Cancel first point" : "Undo last drawing change"}
              disabled={!ready || (!first && !past.length && !lines.length)}
              onClick={undo}
              className="flex h-8 shrink-0 items-center gap-1 rounded-md bg-secondary px-1.5 font-semibold disabled:opacity-55 hover:enabled:bg-accent"
            >
              <Undo2 className="size-3.5" aria-hidden /> Undo
            </button>
            <Popover open={menu} onOpenChange={(open) => (open ? setMenu(true) : close())}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Delete drawings"
                  title="Choose drawings to remove"
                  disabled={!lines.length || !ready}
                  className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border px-1.5 font-semibold disabled:opacity-55 hover:enabled:text-sell"
                >
                  <Trash2 className="size-3.5" aria-hidden /> Delete
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" aria-label="Manage drawings" className="w-[min(17rem,90vw)] p-2 text-xs">
                <div className="flex justify-between px-2 py-2 font-semibold">
                  <span>{symbol} drawings</span>
                  <span className="text-muted-foreground">{lines.length}</span>
                </div>
                {confirmClear ? (
                  <div className="space-y-3 p-2">
                    <p>Remove all drawings on this chart and timeframe?</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="flex-1 rounded-md bg-secondary p-2"
                        onClick={() => askClear(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="flex-1 rounded-md bg-sell p-2 font-semibold text-white"
                        onClick={() => remove(null)}
                      >
                        Delete all
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="max-h-[min(15rem,40dvh)] overflow-y-auto" onMouseLeave={() => preview(null)}>
                      {lines
                        .map((d, i) => (
                          <button
                            type="button"
                            key={i}
                            className="flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-secondary focus:bg-secondary"
                            onMouseEnter={() => preview(i)}
                            onFocus={() => preview(i)}
                            onBlur={() => preview(null)}
                            aria-label={"Delete " + d.tool + " " + (i + 1)}
                            onClick={() => remove(i)}
                          >
                            <span className="min-w-0 flex-1">
                              <b>
                                {d.tool} {i + 1}
                              </b>
                              <span className="block truncate font-mono text-[11px] text-muted-foreground">
                                {d.a.price.toFixed(digits)}
                                {d.tool !== "Level" && " → " + d.b.price.toFixed(digits)}
                              </span>
                            </span>
                            <Trash2 className="size-4 text-sell" aria-hidden />
                          </button>
                        ))
                        .reverse()}
                    </div>
                    <button
                      type="button"
                      className="mt-1 w-full rounded-md border-t border-border py-2.5 font-semibold text-sell"
                      onClick={() => {
                        preview(null)
                        askClear(true)
                      }}
                    >
                      Delete all drawings
                    </button>
                  </>
                )}
              </PopoverContent>
            </Popover>
          </>,
          controls,
        )}
      <svg
        className="absolute inset-0 z-20 w-full h-full"
        style={{
          pointerEvents: tool === "Pan" ? "none" : "auto",
          touchAction: "none",
          cursor: "crosshair",
          height: bridge.current?.paneHeight() || "100%",
        }}
        onPointerDown={(e) => {
          if (!ready || tool === "Pan" || e.button !== 0) return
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
          draw("Pan")
        }}
      >
        {lines.map((d, i) => {
          const a = xy(d.a),
            b = xy(d.b)
          if (!a || !b) return null
          return (
            <g
              key={i}
              stroke={highlight === i ? "#f5ab29" : "#36afed"}
              fill="none"
              strokeWidth={highlight === i ? 3 : 1.5}
            >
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
    </>
  )
}
