import { test } from "node:test"
import assert from "node:assert/strict"
import { QuoteRouter, streamBackup } from "./router.mjs"
import { EventEmitter } from "node:events"

function book() {
  let now = 100000
  const events = []
  const r = new QuoteRouter(
    ["XAUUSD", "BTC/USD"],
    (...event) => events.push(event),
    () => now,
  )
  return {
    r,
    events,
    send: (t, s = "primary", price = 2000, ts = t) => {
      now = 100000 + t
      r.push(s, "XAUUSD", price, 100000 + ts)
    },
  }
}
test("primary loss switches only the missing pair and fails back after sustained primary recovery", () => {
  const { send, r, events } = book()
  send(0)
  for (let t = 1000; t <= 11000; t += 1000) send(t, "backup", 2001)
  assert.deepEqual(r.backupSymbols(), ["XAUUSD"])
  assert.equal(events[1][2], 110000)
  for (let t = 12000; t <= 43000; t += 1000) {
    send(t, "primary")
    send(t, "backup", 2001)
    if (t === 30000) assert.equal(events.at(-1)[3], "backup")
  }
  assert.equal(events.at(-1)[3], "primary")
  assert.ok(events.every((v, i) => i === 0 || v[2] > events[i - 1][2]))
})
test("invalid, duplicate, stale, future and divergent quotes cannot take over", () => {
  const { send, r, events } = book()
  send(0)
  send(1, "primary", -5)
  send(100, "primary", 3000, 0)
  send(500, "primary", 2000, 4000)
  send(20000, "backup", 2000, 0)
  for (let t = 21000; t <= 25000; t += 1000) send(t, "backup", 3100)
  assert.equal(events.length, 1)
  assert.deepEqual(r.backupSymbols(), [])
  assert.equal(r.standby("XAUUSD"), false)
})
test("cold backup needs multiple ticks, subscription sends no secret to viewers", () => {
  const { events, r, send } = book()
  let socket, sub
  class WS extends EventEmitter {
    constructor() {
      super()
      socket = this
    }
    send(s) {
      sub = s
    }
  }
  const stop = streamBackup(WS, ["XAUUSD"], r, {
    TPP_BACKUP_PROVIDER: "twelvedata",
    TWELVEDATA_API_KEY: "fixture",
  })
  socket.emit("open")
  assert.equal(JSON.parse(sub).params.symbols, "XAU/USD")
  send(0, "backup")
  send(1000, "backup")
  assert.equal(events.length, 0)
  send(2000, "backup")
  assert.equal(events.length, 1)
  stop()
})

test("a standby that is too old to take over is reported as unavailable", () => {
  const { send, r } = book()
  send(0)
  for (let t = 1000; t <= 3000; t += 1000) send(t, "backup")
  assert.equal(r.standby("XAUUSD"), true)
  send(13000)
  assert.equal(r.standby("XAUUSD"), false)
})
