"use client"

import { useEffect, useRef, useState } from "react"
import { ASSETS } from "@/lib/trading/assets"

export interface MarketData {
  prices: Record<string, number>
  binanceConnected: boolean
  workerLiveSymbols: ReadonlySet<string>
}

const quoteMaxAgeMs = 60_000
const knownSymbols = new Set(ASSETS.map((asset) => asset.symbol))
const SEED_PRICES = () =>
  Object.fromEntries(ASSETS.map((a) => [a.symbol, a.basePrice])) as Record<string, number>

export function useMarketData(): MarketData {
  const [prices, setPrices] = useState<Record<string, number>>(SEED_PRICES)
  const [binanceConnected, setBinanceConnected] = useState(false)
  const [workerLiveSymbols, setWorkerLiveSymbols] = useState<ReadonlySet<string>>(() => new Set())

  const latestRef = useRef<Record<string, number>>(SEED_PRICES())
  const workerTicks = useRef<Record<string, { timestamp: number; receivedAt: number }>>({})
  const dirtyRef = useRef(false)

  // --- Throttled flush: push the ref into state ~10x/sec (only when changed).
  useEffect(() => {
    const id = setInterval(() => {
      if (!dirtyRef.current) return
      dirtyRef.current = false
      setPrices({ ...latestRef.current })
    }, 100)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const id = setInterval(() => {
      const now = performance.now()
      const fresh = Object.entries(workerTicks.current)
        .filter(([, tick]) => now - tick.receivedAt <= quoteMaxAgeMs)
        .map(([symbol]) => symbol)
      setWorkerLiveSymbols((previous) =>
        fresh.length === previous.size && fresh.every((symbol) => previous.has(symbol)) ? previous : new Set(fresh),
      )
    }, 2000)
    return () => clearInterval(id)
  }, [])

  // --- Binance combined !ticker@arr stream (all crypto pairs, one socket). ---
  useEffect(() => {
    const tracked = new Set(
      ASSETS.filter((a) => a.feed === "binance" && a.binanceStream).map((a) => a.symbol),
    )
    if (tracked.size === 0) return

    let ws: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false

    const connect = () => {
      ws = new WebSocket("wss://stream.binance.com:9443/ws/!ticker@arr")

      ws.onopen = () => setBinanceConnected(true)

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          // The combined stream delivers an array of 24h ticker objects:
          // [{ s: "BTCUSDT", c: "73000.10", ... }, ...]
          const arr = Array.isArray(data) ? data : data?.data
          if (!Array.isArray(arr)) return
          let changed = false
          for (const t of arr) {
            const sym = t?.s
            if (typeof sym === "string" && tracked.has(sym)) {
              const price = Number.parseFloat(t.c)
              if (Number.isFinite(price)) {
                latestRef.current[sym] = price
                changed = true
              }
            }
          }
          if (changed) dirtyRef.current = true
        } catch {
          // Ignore malformed frames.
        }
      }

      ws.onclose = () => {
        setBinanceConnected(false)
        if (!disposed) reconnectTimer = setTimeout(connect, 2000)
      }

      ws.onerror = () => ws?.close()
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
      ws = null
    }
  }, [])

  // --- Initial Price Sync (Solves Weekend Stale Prices) ---
  // When the WebSocket connects on a weekend, it receives no live updates because markets are closed.
  // This initial fetch ensures the UI immediately displays the last known Friday close price from the DB.
  useEffect(() => {
    let disposed = false
    const pullInitial = async () => {
      try {
        const res = await fetch(`/api/fx-quotes`)
        if (!res.ok) return
        const json = await res.json()
        if (disposed) return
        const fresh = json?.prices ?? {}
        let changed = false
        for (const [symbol, price] of Object.entries(fresh)) {
          if (!knownSymbols.has(symbol) || workerTicks.current[symbol]) continue
          if (!Number.isFinite(Date.parse(json?.updatedAt?.[symbol]))) continue
          if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue
          latestRef.current[symbol] = price
          changed = true
        }
        if (changed) {
          dirtyRef.current = true
          // Force immediate React state override to clear hardcoded fallback values instantly.
          setPrices({ ...latestRef.current })
        }
      } catch {
        // ignore errors
      }
    }
    pullInitial()
    return () => { disposed = true }
  }, [])

  // --- Real, zero-latency WebSocket connection directly to the risk-worker. ---
  useEffect(() => {
    // In production, this should point to your hosted risk-worker's WS URL.
    // Ensure NEXT_PUBLIC_WS_URL is set in Vercel to something like wss://api.yourdomain.com:8080
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080"
    
    let ws: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false

    const connect = () => {
      ws = new WebSocket(wsUrl)

      ws.onmessage = (event) => {
        try {
          const { symbol, price, timestamp } = JSON.parse(event.data)
          if (!knownSymbols.has(symbol) || !Number.isFinite(price) || price <= 0) return
          if (!Number.isFinite(timestamp) || timestamp <= (workerTicks.current[symbol]?.timestamp ?? 0)) return
          workerTicks.current[symbol] = { timestamp, receivedAt: performance.now() }
          latestRef.current[symbol] = price
          dirtyRef.current = true
        } catch {
          // ignore malformed frames
        }
      }

      ws.onclose = () => {
        if (!disposed) reconnectTimer = setTimeout(connect, 2000)
      }

      ws.onerror = () => ws?.close()
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
      ws = null
    }
  }, [])



  return { prices, binanceConnected, workerLiveSymbols }
}
