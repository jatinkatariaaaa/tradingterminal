// Timestamps are provider event times, never reception times.
export const MAX_AGE = 20000
const FAILOVER_MS = 10000
export class QuoteRouter {
  constructor(symbols, emit, clock = Date.now) {
    this.symbols = new Set(symbols)
    this.emit = emit
    this.clock = clock
    this.book = new Map()
  }
  push(source, symbol, price, timestamp) {
    const now = this.clock()
    if (
      !this.symbols.has(symbol) ||
      !["primary", "backup"].includes(source) ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(timestamp) ||
      timestamp > now + 2000 ||
      now - timestamp >= MAX_AGE
    )
      return
    const state = this.book.get(symbol) ?? { source: "primary" }
    this.book.set(symbol, state)
    const prior = state[source]
    if (prior && timestamp <= prior.timestamp) return
    const consecutive = prior && timestamp - prior.timestamp < FAILOVER_MS
    state[source] = {
      price,
      timestamp,
      first: consecutive ? prior.first : timestamp,
      count: consecutive ? prior.count + 1 : 1,
    }
    this.tick(symbol)
  }
  tick(symbol) {
    const state = this.book.get(symbol)
    if (!state) return
    const { primary: p, backup: b, last } = state,
      now = this.clock()
    const fresh = (q) => q && now - q.timestamp < FAILOVER_MS
    const warm = (q) => fresh(q) && q.count >= 3 && q.timestamp - q.first >= 2000
    const aligned = (q) => !last || Math.abs(q.price / last.price - 1) <= (symbol.includes("/") ? 0.01 : 0.005)
    let selected = state.source
    if (selected === "primary" && !fresh(p) && warm(b) && aligned(b)) selected = "backup"
    if (selected === "backup" && warm(p) && aligned(p) && (!fresh(b) || p.timestamp - p.first >= 30000))
      selected = "primary"
    const quote = selected === "primary" ? p : b
    if (!quote || now - quote.timestamp >= MAX_AGE || (last && quote.timestamp <= last.timestamp)) return
    // Do not resume with one tick following a long gap or switch to an outlier.
    if (last && quote.timestamp - last.timestamp >= MAX_AGE && !warm(quote)) return
    if (selected === "backup" && (!warm(quote) || !aligned(quote))) return
    if (selected !== state.source) {
      console.info(JSON.stringify({ event: "feed_switch", symbol, source: selected }))
      state.source = selected
    }
    state.last = quote
    this.emit(symbol, quote.price, quote.timestamp, selected)
  }
  standby(symbol) {
    const state = this.book.get(symbol)
    const q = state?.backup
    if (!q || this.clock() - q.timestamp >= FAILOVER_MS || q.count < 3 || q.timestamp - q.first < 2000)
      return false
    return !state.last || Math.abs(q.price / state.last.price - 1) <= (symbol.includes("/") ? 0.01 : 0.005)
  }
  backupSymbols() {
    return [...this.book]
      .filter(([, v]) => v.source === "backup" && this.clock() - v.last.timestamp < MAX_AGE)
      .map(([s]) => s)
  }
}
export function streamBackup(WebSocket, symbols, router, env = process.env) {
  // Explicit opt-in. Never send provider credentials to the browser or include a URL in logs.
  if (env.TPP_BACKUP_PROVIDER !== "twelvedata") return
  const key = env.TWELVEDATA_API_KEY?.trim()
  if (!key) throw Error("Backup was enabled without a server credential")
  const fromWire = new Map(symbols.map((s) => [s.includes("/") ? s : s.slice(0, 3) + "/" + s.slice(3), s]))
  const wanted = env.TPP_BACKUP_SYMBOLS?.split(",").map((s) => s.trim()) ?? symbols
  if (wanted.some((s) => !symbols.includes(s))) throw Error("Unknown backup symbol")
  const subscribe = [...fromWire]
    .filter(([, s]) => wanted.includes(s))
    .map(([s]) => s)
    .join(",")
  let backoff = 2000
  let shutdown = () => {},
    stopped = false
  function connect() {
    if (stopped) return
    const socket = new WebSocket("wss://ws.twelvedata.com/v1/quotes/price?apikey=" + encodeURIComponent(key), {
      handshakeTimeout: 8000,
    })
    let last = Date.now()
    socket.on("open", () => socket.send(JSON.stringify({ action: "subscribe", params: { symbols: subscribe } })))
    const timer = setInterval(() => {
      if (Date.now() - last > 35000) socket.terminate()
      else if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ action: "heartbeat" }))
    }, 10000)
    shutdown = () => {
      stopped = true
      clearInterval(timer)
      socket.terminate?.()
    }
    socket.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        last = Date.now()
        if (msg.event === "subscribe-status" && msg.status !== "ok") console.warn("Backup subscription incomplete")
        const symbol = fromWire.get(msg.symbol)
        if (msg.event !== "price" || !symbol || !wanted.includes(symbol)) return
        backoff = 2000
        router.push("backup", symbol, Number(msg.price), Number(msg.timestamp) * 1000)
      } catch {
        socket.terminate()
      }
    })
    socket.on("error", () => socket.terminate())
    socket.once("close", () => {
      clearInterval(timer)
      if (stopped) return
      setTimeout(connect, backoff)
      backoff = Math.min(60000, backoff * 2)
    })
  }
  connect()
  return () => shutdown()
}
