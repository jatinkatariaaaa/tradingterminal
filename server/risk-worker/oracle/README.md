# Oracle risk worker

Run from server/risk-worker. Build outside the production VM if resources are limited.

```sh
npm ci
npm run typecheck
npm test
node --test oracle/router.test.mjs oracle/preflight.test.mjs
docker build -f oracle/Dockerfile -t tpp-risk-worker:resilience .
```

Use the matching compiled engine and launcher together. The old engine cannot handle partial feeds. Keep the old image, original container settings and previous host collector to roll back.

## Preflight

Biquote supplies FX and XAUUSD. Binance supplies BTC and ETH. USOIL is excluded. The secondary stream is off by default. Obtain approval for commercial display and simulated execution, check the subscription limits and verify symbol mapping and market coverage. Crypto spot USD and USDT instruments can diverge. Enable only the approved instruments.

Supply a protected file outside the repository containing TPP_BACKUP_PROVIDER=twelvedata, TWELVEDATA_API_KEY and optionally TPP_BACKUP_SYMBOLS (comma-separated internal names such as EURUSD,USDJPY,XAUUSD). Include required conversion pairs. If omitted the subscription requests all 21 instruments. Never include a service key, writer token or CRM secret in the preflight.

```sh
docker run --rm --env-file /secure/backup.env tpp-risk-worker:resilience check
```

Run during overlapping open sessions. Check mode listens for 125 seconds and uses an isolated in-memory risk book. Require advancing event times across all 21 channels and warm standby for each configured channel. Exercise primary disconnection and recovery on a staging network. Confirm no unexpected account changes in shadow testing.

The router considers backup after 10 seconds of primary silence. It needs three advancing ticks spanning at least two seconds. The maximum change on takeover from the last accepted quote is 0.5% for FX/metals or 1% for crypto. A recovering primary normally needs 30 seconds of steady quotes. If backup fails too, the warm primary can return sooner. Quotes expire at 20 seconds. Entries can be unavailable sooner if the last database snapshot is older. Stops cannot execute on a symbol without a usable price. Previously set stops remain in place.

## Approved rollout only

1. Check outstanding exposure, recent errors and the infrastructure cron. Confirm the existing fenced oracle_risk RPC, the writer lease and the operations migrations. Schedule a controlled change.
2. Replace the single worker, preserving private networking, auto-restart, existing service-role and webhook environment, and read-only /home/node/.tpp-writer mount accessible by the node user. Retire old launcher overrides. Never run a second live writer. Wait for lease acquisition, advancing cycles, current timestamps and authenticated client quotes.
3. Apply the terminal resilience migration transactionally, then the website performance profiles migration. Update ops/health/collector.py on the Oracle host. Release the two frontends. Verify stale-entry rejection, conversion coverage, user-scoped stop changes, alert delivery and recovery, and the 17:00 New York reset. A disabled standby or missing symbols should appear in the health view.
4. Trailing uses persisted price updates. A skipped locked position waits for a subsequent price change. Break-even uses gross entry price. Browser timing covers HTTP acknowledgement only.

## Revert

Prefer reverting the UI and disabling the standby with a controlled single-worker restart while keeping entry guards. If a SQL revert is necessary, remove the website first, run its performance_profiles rollback and then the terminal_resilience rollback in the respective supabase/rollbacks directories. The latter refuses to remove active trailing instructions. Resolve these with the affected traders first. The website rollback invalidates links and retains recorded plan data, so restore that migration with an additive follow-up. Reverting the entry guards removes stale-quote protection. Keep entries paused until coverage is verified. Restore the host collector and prior image and configuration if needed. Recheck the lease, quotes and cycle reports before reopening.
