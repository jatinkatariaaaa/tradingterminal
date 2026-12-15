import { syncBuiltinESMExports } from "node:module"
import timers from "node:timers/promises"
timers.setTimeout = async (ms) => {
  if (ms !== 125000) throw Error("unexpected sleep")
  await globalThis.pump()
}
syncBuiltinESMExports()
process.env.TPP_BACKUP_PROVIDER = "twelvedata"
process.env.TWELVEDATA_API_KEY = "test"
delete process.env.TPP_BACKUP_SYMBOLS
