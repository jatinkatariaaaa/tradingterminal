"use client"
import { useQuickTrade } from "./chart/use-quick-trade"
import { useMarket, useTradingState } from "./trading-provider"
import { getAsset, roundToLotStep } from "@/lib/trading/assets"
export function MobileQuickBar() {
  const { fire, activeSymbol, isSubmitting, armed, toggle } = useQuickTrade()
  const { account, draft } = useTradingState()
  const { workerLiveSymbols } = useMarket()
  const lots = roundToLotStep(
    Math.max(getAsset(activeSymbol).lotStep, draft.volume),
    getAsset(activeSymbol).lotStep,
  )
  const disabled =
    !Number.isFinite(draft.volume) ||
    draft.volume < getAsset(activeSymbol).lotStep ||
    isSubmitting ||
    !workerLiveSymbols.has(activeSymbol) ||
    !account.tradable
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 border-b text-xs">
      <button onClick={toggle} aria-pressed={armed} className="rounded bg-secondary px-2 py-1">
        1-click {armed ? "on" : "off"}
      </button>
      {armed ? (
        <>
          <button
            className="text-sell font-bold disabled:opacity-40"
            disabled={disabled}
            onClick={() => fire("sell")}
          >
            SELL
          </button>
          <span>{lots} lots</span>
          <button
            className="text-buy font-bold disabled:opacity-40"
            disabled={disabled}
            onClick={() => fire("buy")}
          >
            BUY
          </button>
        </>
      ) : (
        <span className="text-muted-foreground">Market orders · {lots} lots</span>
      )}
    </div>
  )
}
