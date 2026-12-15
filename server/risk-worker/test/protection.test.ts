import { test } from "node:test"
import assert from "node:assert/strict"
import { PGlite } from "@electric-sql/pglite"
import { readFileSync } from "node:fs"
import { RiskEngine } from "../src/engine.js"
import type { RiskDb, AccountRow, PositionRow } from "../src/types.js"

test("stale leg neither marks nor breaches; a different account still receives stop checks", async () => {
  const account = {
    phase: "funded",
    status: "funded",
    balance: 100,
    equity: 100,
    starting_balance: 100,
    daily_start_balance: 100,
    max_daily_drawdown: 0.05,
    max_overall_drawdown: 0.1,
    profit_target: 0,
    min_trading_days: 0,
    leverage: 100,
  }
  const positions = ["EURUSD", "BTC/USD"].map((symbol, i) => ({
    symbol,
    id: symbol,
    account_id: String(i),
    volume: 1,
    direction: "buy",
    open_price: 100,
    contract_size: 1,
    digits: 2,
    stop_loss: 95,
    take_profit: null,
    commission: 1,
    margin: 1,
  })) as PositionRow[]
  const hits: string[] = []
  const database: Partial<RiskDb> = {
    async riskCycle(ticks) {
      assert.ok(ticks.every((t) => t.id !== "0"))
      return {
        now: new Date().toISOString(),
        ticks: [],
        accounts: [
          { ...account, id: "0" },
          { ...account, id: "1" },
        ] as AccountRow[],
        positions: positions.filter((p) => !hits.includes(p.id)),
        orders: [],
        fp: { accounts: "a", orders: "b", positions: "p" },
        due_daily_reset: [],
        next_daily_reset_at: new Date(Date.now() + 600000).toISOString(),
      }
    },
    async closePosition(p) {
      hits.push(p.positionId)
    },
    async breachAccount() {
      hits.push("unexpected breach")
    },
  }
  const engine = new RiskEngine(
    database as RiskDb,
    { all: () => ({ "BTC/USD": 90 }), available: (s) => s === "BTC/USD", get: () => 90, isReal: () => true },
    async () => {},
  )
  await engine.step()
  assert.deepEqual(hits, ["BTC/USD"])
  assert.equal(engine.stats.errors, 0)
})

test("Postgres entry protection, ownership, trailing direction, stale quotes, lease and rollover alerts", async () => {
  const db = new PGlite()
  const sql = (s: string) => db.exec(s)
  const read = async (s: string) => (await db.query<{ v: unknown }>(s)).rows[0]!.v
  const user = "'11111111-1111-4111-8111-111111111111'",
    acct = "'22222222-2222-4222-8222-222222222222'",
    pos = "'33333333-3333-4333-8333-333333333333'"
  try {
    await sql(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create schema private;grant usage on schema private to service_role;
 create table private.tpp_writer(singleton boolean,enabled boolean,valid_until timestamptz);
 insert into private.tpp_writer values(true,true,now()+interval '1 hour');
 create table public.accounts(id uuid,user_id uuid,status text,last_daily_reset_at timestamptz);
 insert into accounts values(${acct},${user},'active',now()-interval '2 days');
 create table public.positions(id uuid primary key default gen_random_uuid(),account_id uuid,symbol text,direction text,open_price numeric,digits smallint,stop_loss numeric,take_profit numeric);
 create table public.orders(account_id uuid,symbol text,status text);
 create table public.prices(symbol text primary key,price numeric,updated_at timestamptz);
 insert into public.prices values('XAUUSD',2010,now()-interval '2 seconds'),('EURJPY',160,now());
 create function public.forex_session_anchor(timestamptz) returns timestamptz language sql as $$ select $1-interval '1 hour' $$;
 create function public.needs_daily_reset(timestamptz,timestamptz) returns boolean language sql as $$select $1<public.forex_session_anchor($2)$$;
 create function private.evaluate_infrastructure() returns void language plpgsql as $$
 declare component_key text;item jsonb;check_set jsonb:='{}';begin for component_key,item in select * from jsonb_each(check_set) loop null;end loop;end;$$;
 `)
    const migration = readFileSync(
      new URL("../../../supabase/migrations/20261215020231_terminal_resilience.sql", import.meta.url),
      "utf8",
    )
    await sql("begin;" + migration + "commit;")
    const entry = `select public.protect_position(${user},${pos},'entry')`
    await sql(
      `insert into positions(id,account_id,symbol,direction,open_price,digits,take_profit)values(${pos},${acct},'XAUUSD','buy',2000,2,2050)`,
    )
    await assert.rejects(sql(`insert into orders values(${acct},'EURJPY','working')`), /Waiting/)
    await sql("set role authenticated")
    await assert.rejects(sql(entry), /permission denied/)
    await sql("set role service_role")
    await assert.rejects(sql(entry.replace(user, acct)), /insufficient/i)
    await sql(entry)
    await sql("reset role")
    assert.equal(Number(await read("select stop_loss v from positions")), 2000)
    await sql(`select public.protect_position(${user},${pos},'trail',20)`)
    assert.equal(Number(await read("select stop_loss v from positions")), 2008)
    await sql(
      `update prices set price=2020,updated_at=now() where symbol='XAUUSD';update prices set price=2019,updated_at=now()+interval '10 ms' where symbol='XAUUSD'`,
    )
    assert.equal(Number(await read("select stop_loss v from positions")), 2018)
    assert.equal(Number(await read("select take_profit v from positions")), 2050)
    await assert.rejects(sql("update positions set stop_loss=null"), /Disable trailing/)
    await sql(
      `select public.protect_position(${user},${pos},'off');update positions set direction='sell',stop_loss=null,open_price=2040;select public.protect_position(${user},${pos},'trail',20);update prices set price=2000,updated_at=now()+interval '1 second' where symbol='XAUUSD'`,
    )
    assert.equal(Number(await read("select stop_loss v from positions")), 2002)
    await sql("update prices set updated_at=now()-interval '30 seconds'")
    await assert.rejects(sql(entry), /live quote/)
    await sql("update private.tpp_writer set valid_until=now()-interval '1 minute'")
    await assert.rejects(sql(`insert into orders values(${acct},'XAUUSD','working')`), /reconnect/)
    await sql("select private.evaluate_infrastructure()")
    for (const key of ["writer", "rollover"])
      assert.equal(await read("select private.resilience_checks()->'" + key + "'->>'state' v"), "critical")
    await sql(
      "update accounts set last_daily_reset_at=now();update private.tpp_writer set valid_until=now()+interval '10 seconds'",
    )
    for (const key of ["writer", "rollover"])
      assert.equal(await read("select private.resilience_checks()->'" + key + "'->>'state' v"), "ok")
    const rollback = readFileSync(
      new URL("../../../supabase/rollbacks/terminal_resilience.sql", import.meta.url),
      "utf8",
    )
    await assert.rejects(sql(rollback), /Resolve active trailing/)
    await sql("rollback")
    await sql(`select public.protect_position(${user},${pos},'off')`)
    await sql(rollback)
    await sql("select private.evaluate_infrastructure()")
    assert.equal(Number(await read("select stop_loss v from positions")), 2002)
  } finally {
    await db.close()
  }
})
