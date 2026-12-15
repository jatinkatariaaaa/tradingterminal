"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "@/hooks/use-toast"
import { formatPrice, getAsset } from "@/lib/trading/assets"
import type { Direction } from "@/lib/trading/types"
import { useMarket, useTradingActions, useTradingState } from "../trading-provider"

/**
 * One-click market execution. `executeOrder()` reads the draft from a ref that
 * only refreshes on re-render, so we stage the request, patch the draft, and
 * fire on the next render pass once the draft has actually propagated.
 */
export function useQuickTrade() {
  const { draft, activeSymbol, isSubmitting, accountId, account } = useTradingState()
  const { setDraft, executeOrder } = useTradingActions()
  const { workerLiveSymbols } = useMarket()
  const [enabled, setEnabled] = useState<string | null>(null)
  const armed = !!accountId && accountId === enabled
  useEffect(() => {
    setEnabled(null)
  }, [accountId])
  const toggle = () => {
    if (armed) setEnabled(null)
    else if (
      window.confirm(
        "Enable immediate market orders for this account? The displayed lot size and enabled SL/TP will apply without another confirmation.",
      )
    )
      setEnabled(accountId)
  }
  const [pending, setPending] = useState<{
    direction: Direction
    symbol: string
    volume: number
    account: string | null
  } | null>(null)
  const firingRef = useRef(false)

  const fire = useCallback(
    (direction: Direction) => {
      if (
        !armed ||
        !Number.isFinite(draft.volume) ||
        draft.volume < getAsset(activeSymbol).lotStep ||
        !account.tradable ||
        !workerLiveSymbols.has(activeSymbol) ||
        isSubmitting ||
        firingRef.current ||
        pending
      )
        return
      setDraft({ direction, type: "market" })
      setPending({ direction, symbol: activeSymbol, account: accountId, volume: draft.volume })
    },
    [
      armed,
      account.tradable,
      workerLiveSymbols,
      activeSymbol,
      isSubmitting,
      pending,
      setDraft,
      accountId,
      draft.volume,
    ],
  )

  useEffect(() => {
    if (!pending || firingRef.current) return
    if (
      !armed ||
      !account.tradable ||
      !workerLiveSymbols.has(activeSymbol) ||
      pending.account !== accountId ||
      pending.symbol !== activeSymbol ||
      pending.volume !== draft.volume ||
      draft.direction !== pending.direction ||
      draft.type !== "market"
    ) {
      setPending(null)
      return
    }
    firingRef.current = true
    setPending(null)
    executeOrder()
      .then((result) => {
        if (!result) return
        if (result.ok) {
          const asset = getAsset(result.symbol)
          toast({
            title: `${result.direction === "buy" ? "Bought" : "Sold"} ${result.volume} ${result.symbol}`,
            description: `Filled at ${formatPrice(result.price, asset.digits)}`,
          })
        } else {
          toast({
            title: "Order rejected",
            description: result.reason,
            variant: "destructive",
          })
        }
      })
      .finally(() => {
        firingRef.current = false
      })
  }, [pending, armed, account.tradable, workerLiveSymbols, activeSymbol, accountId, draft, executeOrder])

  return { fire, isSubmitting, activeSymbol, armed, toggle }
}
