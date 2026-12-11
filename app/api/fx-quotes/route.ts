import { NextResponse } from "next/server"
import { createSupabaseServiceClient } from "@/lib/supabase/service"
import { ASSET_MAP } from "@/lib/trading/assets"

export const dynamic = "force-dynamic"

/** Return the last stored quote and its original timestamp for each requested symbol. */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const requested = new Set(
    (url.searchParams.get("symbols") ?? "")
      .split(",")
      .map((symbol) => symbol.trim().toUpperCase())
      .filter(Boolean),
  )
  const prices: Record<string, number> = {}
  const updatedAt: Record<string, string> = {}

  try {
    const supabase = createSupabaseServiceClient()
    const { data, error } = await supabase.from("prices").select("symbol, price, updated_at")

    if (!error) {
      for (const row of data ?? []) {
        if (requested.size > 0 && !requested.has(row.symbol)) continue
        if (!Object.prototype.hasOwnProperty.call(ASSET_MAP, row.symbol)) continue

        const price = Number(row.price)
        if (!Number.isFinite(price) || price <= 0 || price === ASSET_MAP[row.symbol].basePrice) continue

        prices[row.symbol] = price
        if (typeof row.updated_at === "string" && Number.isFinite(Date.parse(row.updated_at))) {
          updatedAt[row.symbol] = row.updated_at
        }
      }
    }
  } catch {
    // Keep the quote snapshot shape available when the backing store cannot be reached.
  }

  return NextResponse.json({ prices, updatedAt }, { headers: { "Cache-Control": "no-store" } })
}
