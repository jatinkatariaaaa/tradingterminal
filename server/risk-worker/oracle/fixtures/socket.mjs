import { EventEmitter } from "node:events"
import { ASSETS } from "../../dist/assets.js"
export class WebSocketServer {
  constructor() {
    throw Error("No live server allowed")
  }
}
const sockets = []
export class WebSocket extends EventEmitter {
  static OPEN = 1
  readyState = 1
  constructor(url) {
    super()
    this.src = url.includes("biquote") ? "fx" : url.includes("binance") ? "crypto" : "backup"
    sockets.push(this)
    queueMicrotask(() => this.emit("open"))
  }
  send(m) {
    if (m.includes("protocol")) this.emit("message", "{}\x1e")
    if (m.includes("subscribe")) this.names = JSON.parse(m).params.symbols.split(",")
  }
  terminate() {
    throw Error("disconnect during test")
  }
}
globalThis.fetch = async () => ({ ok: true, json: async () => ({ connectionToken: "mock" }) })
let t = Date.parse("2026-12-15T11:00:00Z")
const D = globalThis.Date
globalThis.Date = class extends D {
  constructor(...args) {
    super(...(args.length ? args : [t]))
  }
  static now() {
    return t
  }
}
globalThis.pump = async () => {
  await new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 125; i++) {
    t += 1000
    for (const socket of sockets)
      for (const a of ASSETS) {
        if (a.symbol === "USOIL") continue
        const price = a.basePrice
        const wire = a.twelveDataSymbol ?? a.symbol
        if (socket.src === "backup" && socket.names?.includes(wire))
          socket.emit("message", JSON.stringify({ event: "price", price, symbol: wire, timestamp: t / 1000 }))
        if (socket.src === "crypto" && a.feed === "binance")
          socket.emit("message", JSON.stringify({ data: { s: a.binanceSymbol, T: t, p: price } }))
        if (socket.src === "fx" && a.feed !== "binance" && !(a.symbol === "XAUUSD" && i > 15 && i < 50))
          socket.emit(
            "message",
            JSON.stringify({
              type: 1,
              target: "ReceiveTick",
              arguments: [{ symbol: a.symbol, bid: price, ask: price, timestamp: new Date().toISOString() }],
            }) + "\x1e",
          )
      }
  }
}
