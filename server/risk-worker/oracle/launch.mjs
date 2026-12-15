// Requires the matching resilience engine build, not the legacy base image.
import { QuoteRouter, streamBackup, MAX_AGE } from "./router.mjs"
import { WebSocketServer, WebSocket } from "ws"
import { ASSETS, ASSET_MAP, isMarketOpen } from "./dist/assets.js"
import { RiskEngine, configFromEnv, SUPPORTS_PARTIAL_FEEDS } from "./dist/engine.js"
import { computeEquity } from "./dist/valuation.js"
import { setTimeout as sleep } from "node:timers/promises"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"

assert.equal(SUPPORTS_PARTIAL_FEEDS, true, "Incompatible risk engine")
const checking = process.argv[2] === "check"
if (process.argv.length > 2 && !checking) throw Error("Unexpected launch mode")
if (checking && process.env.TPP_BACKUP_PROVIDER && process.env.TPP_BACKUP_PROVIDER !== "twelvedata")
  throw Error("Unsupported standby provider")
const symbols = ASSETS.filter((a) => a.category === "forex" || a.symbol === "XAUUSD").map((a) => a.symbol)
const binance = new Map(ASSETS.filter((a) => a.feed === "binance").map((a) => [a.binanceSymbol, a.symbol]))
const core = ["BTC/USD", "ETH/USD", "EURUSD", "USDJPY", "XAUUSD"]
const received = new Map()
const started = Date.now()
const maxAge = MAX_AGE
const universe = [...symbols, ...binance.values()]
const backupEnabled = process.env.TPP_BACKUP_PROVIDER === "twelvedata"
const standbySet = process.env.TPP_BACKUP_SYMBOLS?.split(",").map((s) => s.trim()) ?? universe
let standbyFailed = false
const missingBackup = () =>
  standbyFailed
    ? ["configuration"]
    : standbySet.filter((s) => ASSET_MAP[s] && isMarketOpen(ASSET_MAP[s].category) && !router.standby(s))
const router = new QuoteRouter(universe, accept)
function startStreams() {
  void connect(true)
  void connect(false)
  try {
    streamBackup(WebSocket, universe, router)
  } catch {
    if (checking) throw Error("Check backup configuration before rollout")
    standbyFailed = true
    console.warn("Backup configuration failed. Continuing primary feeds.")
  }
  setInterval(() => {
    for (const symbol of universe) router.tick(symbol)
  }, 1000)
}
const endpoint = "https://api.biquote.io/hubs/tick"
const sep = "\x1e"
const viewers = new Set()
let ready = false

function current(symbol) {
  const q = received.get(symbol)
  if (q && Date.now() - q.timestamp < maxAge && isMarketOpen(ASSET_MAP[symbol].category)) return q
}

function accept(symbol, price, timestamp) {
  const previous = received.get(symbol)
  const now = Date.now()
  if (
    !Number.isFinite(timestamp) ||
    timestamp < started - 2000 ||
    timestamp > now + 2000 ||
    now - timestamp >= maxAge ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !isMarketOpen(ASSET_MAP[symbol].category) ||
    timestamp < (previous?.timestamp ?? 0)
  )
    return
  const gap = previous ? timestamp - previous.timestamp : 0
  const count = (previous?.count ?? 0) + (gap || !previous ? 1 : 0)
  received.set(symbol, { price, timestamp, count, maxGap: Math.max(gap, previous?.maxGap ?? 0) })
  if (!ready || !viewers.size) return
  const message = JSON.stringify({ symbol, price, timestamp })
  for (const client of viewers) {
    if (client.bufferedAmount > 128000 || client.expires <= now) client.terminate()
    else if (client.readyState === WebSocket.OPEN) client.send(message)
  }
}

function ingestFx(tick) {
  if (
    !symbols.includes(tick?.symbol) ||
    tick.marketState === "closed" ||
    tick.stale === true ||
    tick.ask - tick.bid > tick.bid * 0.01 ||
    !Number.isFinite(tick.bid) ||
    !Number.isFinite(tick.ask) ||
    tick.bid <= 0 ||
    tick.ask < tick.bid
  )
    return
  router.push("primary", tick.symbol, (tick.bid + tick.ask) / 2, Date.parse(tick.timestamp))
}

async function stream(fx) {
  let url
  if (fx) {
    const response = await fetch(endpoint + "/negotiate?negotiateVersion=1", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw Error("Negotiation failed")
    const { connectionToken } = await response.json()
    if (!connectionToken) throw Error("Token missing")
    url = endpoint.replace("https:", "wss:") + "?id=" + encodeURIComponent(connectionToken)
  } else {
    const streams = [...binance.keys()].map((s) => s.toLowerCase() + "@aggTrade")
    url = "wss://stream.binance.com:9443/stream?streams=" + streams.join("/")
  }
  const socket = new WebSocket(url, { handshakeTimeout: 10000 })
  const send = (frame) => socket.send(JSON.stringify(frame) + sep)
  let handshake = false
  let last = Date.now()
  const heartbeat = setInterval(() => {
    if (Date.now() - last > 35000) socket.terminate()
    else if (fx && handshake && socket.readyState === WebSocket.OPEN) send({ type: 6 })
  }, 10000)
  socket.on("open", () => {
    if (fx) send({ protocol: "json", version: 1 })
  })
  socket.on("message", (raw) => {
    last = Date.now()
    try {
      if (!fx) {
        const trade = JSON.parse(raw.toString()).data
        const symbol = binance.get(trade?.s)
        if (symbol) router.push("primary", symbol, Number(trade.p), trade.T)
        return
      }
      for (const part of raw.toString().split(sep).filter(Boolean)) {
        const frame = JSON.parse(part)
        if (frame.error || frame.type === 7) return socket.terminate()
        if (!handshake && frame.type === undefined) {
          handshake = true
          send({ type: 1, invocationId: "feed", target: "Subscribe", arguments: [symbols] })
        } else if (frame.type === 1 && frame.target === "ReceiveTick") {
          ingestFx(frame.arguments?.[0])
        }
      }
    } catch {
      socket.terminate()
    }
  })
  socket.on("error", () => socket.terminate())
  await new Promise((resolve) => socket.once("close", resolve))
  clearInterval(heartbeat)
}

async function connect(fx) {
  for (;;) {
    try {
      await stream(fx)
    } catch {
      console.warn(fx ? "FX connection lost" : "Crypto connection lost")
    }
    await sleep(2500)
  }
}

function sessionToken(cookie) {
  const name = "sb-hwojukqnjripkvaiucex-auth-token"
  const parts = new Map(
    cookie.split(/;\s*/).map((part) => {
      const eq = part.indexOf("=")
      return [part.slice(0, eq), part.slice(eq + 1)]
    }),
  )
  let value = parts.get(name) || ""
  if (!value) {
    for (let i = 0; parts.has(name + "." + i); i++) value += parts.get(name + "." + i)
  }
  if (!value) return null
  value = decodeURIComponent(value)
  if (value.startsWith("base64-")) value = Buffer.from(value.slice(7), "base64url").toString()
  return JSON.parse(value).access_token
}

function serve(auth) {
  const server = new WebSocketServer({ port: 8080, maxPayload: 1024, perMessageDeflate: false })
  server.on("connection", async (client, request) => {
    client.on("error", () => client.terminate())
    client.on("close", () => viewers.delete(client))
    try {
      if (request.headers.origin !== "https://trade.thepeopleprop.live") return client.close(1008)
      const token = sessionToken(request.headers.cookie || "")
      if (!token) return client.close(1008)
      const { data, error } = await auth.getClaims(token)
      const claims = data?.claims
      if (
        error ||
        claims?.role !== "authenticated" ||
        claims.is_anonymous ||
        !claims.sub ||
        !Number.isFinite(claims.exp) ||
        claims.exp * 1000 <= Date.now()
      )
        return client.close(1008)
      if (client.readyState !== WebSocket.OPEN) return
      client.expires = claims.exp * 1000
      viewers.add(client)
    } catch {
      client.close(1008)
    }
  })
  return server
}

let positions = []
let orders = []
function missing() {
  const needed = new Set(core)
  for (const { symbol } of [...positions, ...orders]) {
    needed.add(symbol)
    if (ASSET_MAP[symbol]?.category !== "forex") continue
    const quote = symbol.slice(3)
    if (quote !== "USD") needed.add(ASSET_MAP[quote + "USD"] ? quote + "USD" : "USD" + quote)
  }
  return [...needed].filter((s) => !current(s))
}

const feed = {
  available(symbol) {
    if (!current(symbol)) return false
    if (symbol.endsWith("USD") || ASSET_MAP[symbol]?.category !== "forex") return true
    const quote = symbol.slice(3)
    return !!(current(quote + "USD") || current("USD" + quote))
  },
  get: (symbol) => current(symbol)?.price,
  isReal: (symbol) => !!current(symbol),
  all() {
    return Object.fromEntries([...received].filter(([s]) => current(s)).map(([s, q]) => [s, q.price]))
  },
}

function guardedDb(db) {
  let nextReset = Infinity
  let accounts = []
  // Use the same balance anchor as private.risk_tick before the first in-memory
  // breach check after a restart. The normal forced tick persists the reset.
  return {
    ...db,
    async breachAccount(args) {
      if (Date.now() >= nextReset) throw Error("Refresh the session before checking drawdown")
      return db.breachAccount(args)
    },
    async riskCycle(ticks, prices, known) {
      const rows = prices.map((row) => {
        const quote = current(row.symbol)
        if (!quote || quote.price !== row.price) throw Error("Quote changed before publication")
        return { ...row, updated_at: new Date(quote.timestamp).toISOString() }
      })
      const result = await db.riskCycle(ticks, rows, known)
      const boundary = Date.parse(result.next_daily_reset_at)
      if (!Number.isFinite(boundary)) throw Error("Missing session boundary")
      nextReset = boundary
      if (result.accounts) accounts = result.accounts
      if (result.due_daily_reset?.length) {
        const due = new Set(result.due_daily_reset)
        result.accounts = accounts.map((account) =>
          due.has(account.id) ? { ...account, daily_start_balance: account.balance } : account,
        )
      }
      if (result.positions) positions = result.positions
      if (result.orders) orders = result.orders
      return result
    },
  }
}

// All engine writes use the same fenced route. Never fall back to legacy writes.
async function oracleDb(supabase, fetchAccountSnapshot) {
  const token = readFileSync("/home/node/.tpp-writer", "utf8")
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error("Missing writer credential")
  const instance = randomUUID()
  async function rpc(action, params = {}) {
    const { data, error } = await supabase
      .rpc("oracle_risk", {
        p_action: action,
        p_params: params,
        p_instance: instance,
      })
      .setHeader("x-tpp-writer", token)
    if (error) {
      // A superseded process must discard all cached positions before retrying.
      if (error.code === "42501") process.exit(1)
      if (action === "claim" && error.code === "55P03") return false
      throw Error("Risk RPC failed: " + (error.code || "network"))
    }
    return data
  }
  // The last process may still own its 20-second lease after a controlled restart.
  // Wait for expiry without forcing a takeover or sending any trading writes.
  const deadline = Date.now() + 25000
  while ((await rpc("claim")) !== true) {
    if (Date.now() >= deadline) throw Error("Could not acquire risk lease")
    await sleep(1000)
  }
  return {
    fetchAccountSnapshot,
    riskCycle: (ticks, prices, known) => rpc("risk_cycle", { ticks, prices, known }),
    fillOrder: (order) => rpc("fill_order", order),
    closePosition: (position) => rpc("close_position", position),
    passAccount: (account) => rpc("pass_account", account),
    breachAccount: (account) => rpc("breach_account", account),
  }
}

async function check() {
  const testCookie = "base64-" + Buffer.from(JSON.stringify({ access_token: "test" })).toString("base64url")
  const cookieName = "sb-hwojukqnjripkvaiucex-auth-token"
  assert.equal(
    sessionToken(cookieName + ".1=" + testCookie.slice(8) + "; " + cookieName + ".0=" + testCookie.slice(0, 8)),
    "test",
  )
  assert.equal(sessionToken(""), null)
  const testTick = { symbol: "EURUSD", bid: 1, ask: 1.01, timestamp: new Date().toISOString() }
  for (const invalid of [
    { stale: true },
    { marketState: "closed" },
    { bid: 2 },
    { timestamp: new Date(Date.now() - 60000).toISOString() },
  ]) {
    ingestFx({ ...testTick, ...invalid })
    assert.equal(current("EURUSD"), undefined)
  }
  const prior = { id: "overdue", balance: 9965.69, daily_start_balance: 10212.89 }
  const rollover = guardedDb({
    riskCycle: async () => ({
      accounts: [prior],
      due_daily_reset: ["overdue"],
      next_daily_reset_at: new Date(Date.now() + 60000).toISOString(),
    }),
  })
  const rolled = await rollover.riskCycle([], [], {})
  assert.equal(rolled.accounts[0].daily_start_balance, 9965.69)
  assert.equal(prior.daily_start_balance, 10212.89)
  assert.ok(rolled.accounts[0].daily_start_balance * 0.96 < 9644.1)
  startStreams()
  await sleep(125000)
  const insufficient = [...symbols, ...binance.values()].filter((s) => {
    const q = current(s)
    return !q || q.maxGap > maxAge || q.count < 5
  })
  console.log(JSON.stringify({ channels: received.size, insufficient, coreMissing: missing() }))
  assert.equal(insufficient.length, 0)
  if (backupEnabled) assert.deepEqual(missingBackup(), [], "Backup coverage incomplete")
  const prices = feed.all()
  const account = {
    id: "isolated",
    phase: "funded",
    status: "funded",
    balance: 25000,
    equity: 25000,
    starting_balance: 25000,
    daily_start_balance: 25000,
    highest_equity: 25000,
    max_daily_drawdown: 0.05,
    max_overall_drawdown: 0.1,
    last_daily_reset_at: new Date().toISOString(),
    profit_target: 0,
    leverage: 100,
  }
  const book = ["EURUSD", "XAUUSD", "BTC/USD"].map((symbol) => ({
    id: symbol,
    account_id: account.id,
    symbol,
    direction: "buy",
    volume: 0.01,
    open_price: prices[symbol] * 0.999,
    contract_size: ASSET_MAP[symbol].contractSize,
    digits: ASSET_MAP[symbol].digits,
    stop_loss: null,
    take_profit: null,
    margin: 0,
    commission: 0,
  }))
  const expected = computeEquity(
    account.balance,
    book.map((p) => ({ ...p, openPrice: p.open_price, contractSize: p.contract_size })),
    prices,
  )
  let now = Date.now()
  let matched = false
  const written = new Set()
  const db = {
    async riskCycle(ticks, rows) {
      for (const row of rows) {
        assert.equal(Date.parse(row.updated_at), current(row.symbol).timestamp)
        written.add(row.symbol)
      }
      matched ||= ticks.some((t) => Math.abs(t.equity - expected) < 0.011)
      return {
        ticks: ticks.map((t) => ({ ...t, highest_equity: t.peak, status: "funded" })),
        now: new Date(now).toISOString(),
        next_daily_reset_at: new Date(now + 86400000).toISOString(),
        due_daily_reset: [],
        fp: {},
        accounts: [account],
        positions: book,
        orders: [],
      }
    },
  }
  const engine = new RiskEngine(
    guardedDb(db),
    feed,
    async () => assert.fail(),
    undefined,
    () => now,
  )
  for (let i = 0; i < 15; i++) {
    await engine.step()
    now += 500
  }
  assert.ok(matched && written.size === 21 && engine.stats.cycles > 0 && engine.stats.errors === 0)
  received.delete("XAUUSD")
  assert.equal(feed.available("XAUUSD"), false)
  assert.ok(feed.available("BTC/USD"))
  console.log(JSON.stringify({ passed: true, matched, persisted: written.size, ...engine.stats }))
  process.exit(0)
}

async function live() {
  const { supabase, liveDb } = await import("./dist/db.js")
  const { postCrmWebhook } = await import("./dist/crm.js")
  if (typeof supabase.auth.getClaims !== "function") throw Error("Incompatible SDK")
  const [book, pending] = await Promise.all([
    supabase.from("positions").select("symbol"),
    supabase.from("orders").select("symbol").eq("status", "working"),
  ])
  if (book.error || pending.error) throw Error("Book unavailable")
  positions = book.data
  orders = pending.data
  startStreams()
  const writer = await oracleDb(supabase, liveDb.fetchAccountSnapshot)
  serve(supabase.auth)
  const engine = new RiskEngine(guardedDb(writer), feed, postCrmWebhook, {
    ...configFromEnv(process.env),
    priceRefreshMs: 10000,
  })
  let previousCycles = 0
  setInterval(() => {
    const { cycles, errors } = engine.stats
    console.log(
      JSON.stringify({
        cycles,
        errors,
        backup: router.backupSymbols(),
        standbyMissing: backupEnabled ? missingBackup() : null,
        missing: missing().filter((s) => ASSET_MAP[s] && isMarketOpen(ASSET_MAP[s].category)),
        viewers: viewers.size,
        fresh: Object.keys(ASSET_MAP).filter((s) => current(s)).length,
      }),
    )
    if (cycles === previousCycles) ready = false
    previousCycles = cycles
  }, 30000)
  for (;;) {
    const before = Date.now()
    {
      try {
        const errors = engine.stats.errors
        await engine.step()
        ready = engine.stats.cycles > 0 && engine.stats.errors === errors
      } catch {
        ready = false
      }
    }
    await sleep(Math.max(0, 500 - (Date.now() - before)))
  }
}

;(checking ? check() : live()).catch((err) => {
  console.error(checking ? err.message : "Worker startup failed")
  process.exit(1)
})
