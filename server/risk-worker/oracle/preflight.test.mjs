import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, copyFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { join, dirname } from "node:path"

// Run the production check entrypoint against isolated sockets and a fixed weekday clock.
// The test package contains no production .env file, credentials, Supabase SDK or real network client.
const worker = fileURLToPath(new URL("../", import.meta.url))
test("compiled snapshot, backup takeover and primary recovery on XAUUSD", () => {
  const dir = mkdtempSync(join(tmpdir(), "tpp-preflight-"))
  try {
    execFileSync(
      process.execPath,
      ["node_modules/typescript/bin/tsc", "--rootDir", "src", "--outDir", join(dir, "dist")],
      { cwd: worker },
    )
    for (const file of ["launch.mjs", "router.mjs"]) copyFileSync(join(worker, "oracle", file), join(dir, file))
    const ws = join(dir, "node_modules", "ws")
    mkdirSync(ws, { recursive: true })
    writeFileSync(join(dir, "package.json"), '{"type":"module"}')
    writeFileSync(join(ws, "package.json"), '{"type":"module","main":"index.js"}')
    copyFileSync(join(worker, "oracle/fixtures/socket.mjs"), join(ws, "index.js"))
    copyFileSync(join(worker, "oracle/fixtures/clock.mjs"), join(dir, "preload.mjs"))
    const log = execFileSync(process.execPath, ["--import", "./preload.mjs", "launch.mjs", "check"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
      env: { SystemRoot: process.env.SystemRoot },
    })
    const events = log
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line))
    assert.deepEqual(
      events.filter((e) => e.event === "feed_switch").map((e) => [e.symbol, e.source]),
      [
        ["XAUUSD", "backup"],
        ["XAUUSD", "primary"],
      ],
    )
    const result = events.at(-1)
    assert.equal(result.passed, true)
    assert.equal(result.persisted, 21)
    assert.equal(result.errors, 0)
  } finally {
    if (dirname(dir) === tmpdir()) rmSync(dir, { recursive: true, force: true })
  }
})
