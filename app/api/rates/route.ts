import { connection } from "next/server";
import { isRateFresh } from "@/lib/rates/engine";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type AssetRow = {
  id: string;
  symbol: string;
  name: string;
  mark: string;
  tone: string;
};

type SettingsRow = {
  asset_id: string;
  minimum_ngn: string;
  maximum_ngn: string | null;
  buy_fee_bps: number;
  sell_fee_bps: number;
  customer_buy_rate_ngn: string | null;
  customer_sell_rate_ngn: string | null;
  rate_status: "live" | "manual" | "unavailable" | "stale" | "paused";
  rate_source: string | null;
  rate_updated_at: string | null;
  quote_paused: boolean;
};

type MarketRow = {
  asset_id: string;
  reference_rate_ngn: string | null;
  source: string | null;
  status: "live" | "unavailable" | "stale" | "paused";
  updated_at: string;
  provider_prices: { coingeckoChange24h?: string | null } | null;
};

export async function GET() {
  await connection();

  try {
    const supabase = createSupabaseServiceClient();
    const [assetsResult, settingsResult, marketResult, controlsResult] =
      await Promise.all([
        supabase
          .from("assets")
          .select("id, symbol, name, mark, tone")
          .eq("enabled", true)
          .order("symbol"),
        supabase
          .from("exchange_settings")
          .select(
            "asset_id, minimum_ngn, maximum_ngn, buy_fee_bps, sell_fee_bps, customer_buy_rate_ngn, customer_sell_rate_ngn, rate_status, rate_source, rate_updated_at, quote_paused",
          ),
        supabase
          .from("market_rates")
          .select("asset_id, reference_rate_ngn, source, status, updated_at, provider_prices"),
        supabase
          .from("rate_engine_controls")
          .select("rates_frozen, stale_after_seconds")
          .eq("id", true)
          .single(),
      ]);

    for (const error of [
      assetsResult.error,
      settingsResult.error,
      marketResult.error,
      controlsResult.error,
    ]) {
      if (error) {
        throw new Error(`Unable to read configured rates: ${error.message}`);
      }
    }

    const assets = (assetsResult.data ?? []) as AssetRow[];
    const settings = (settingsResult.data ?? []) as SettingsRow[];
    const market = (marketResult.data ?? []) as MarketRow[];
    const controls = controlsResult.data as {
      rates_frozen: boolean;
      stale_after_seconds: number;
    };
    const settingsByAsset = new Map(settings.map((row) => [row.asset_id, row]));
    const marketByAsset = new Map(market.map((row) => [row.asset_id, row]));
    const now = Date.now();

    const rates = assets.map((asset) => {
      const setting = settingsByAsset.get(asset.id);
      const currentMarket = marketByAsset.get(asset.id);
      const updatedAt = setting?.rate_updated_at ?? currentMarket?.updated_at ?? null;
      const stale =
        (setting?.rate_status === "live" || setting?.rate_status === "manual") &&
        !isRateFresh(updatedAt, now, controls.stale_after_seconds);
      const marketFresh =
        currentMarket?.status === "live" &&
        isRateFresh(
          currentMarket.updated_at,
          now,
          controls.stale_after_seconds,
        );
      const status = controls.rates_frozen
        ? "paused"
        : setting?.quote_paused
          ? "paused"
          : stale
            ? "stale"
            : setting?.rate_status ?? "unavailable";
      const available = status === "live" || status === "manual";

      return {
        symbol: asset.symbol,
        name: asset.name,
        mark: asset.mark,
        tone: asset.tone,
        marketReferenceRateNgn:
          available && marketFresh
            ? currentMarket.reference_rate_ngn
            : null,
        change24h:
          marketFresh && currentMarket?.provider_prices
            ? currentMarket.provider_prices.coingeckoChange24h ?? null
            : null,
        customerBuyRateNgn: available
          ? setting?.customer_buy_rate_ngn ?? null
          : null,
        customerSellRateNgn: available
          ? setting?.customer_sell_rate_ngn ?? null
          : null,
        minimumNgn: setting?.minimum_ngn ?? "0",
        maximumNgn: setting?.maximum_ngn ?? null,
        buyFeeBps: setting?.buy_fee_bps ?? 0,
        sellFeeBps: setting?.sell_fee_bps ?? 0,
        status,
        source: setting?.rate_source ?? currentMarket?.source ?? null,
        updatedAt,
      };
    });

    return Response.json({
      rates,
      updatedAt: new Date().toISOString(),
      warning: rates.some((rate) => rate.status === "paused")
        ? "Quotes are paused by the rate safety controls."
        : rates.some((rate) => rate.status === "stale")
          ? "Some market rates are stale or unavailable."
          : rates.every((rate) => rate.status === "unavailable")
            ? "No current market rates are connected. Configure an authorized P2P provider to enable NGN quotes."
            : null,
    });
  } catch (error) {
    console.error("Unable to load public rates:", error);
    return Response.json(
      {
        rates: [],
        error:
          error instanceof Error
            ? error.message
            : "Rate data is temporarily unavailable.",
      },
      { status: 503 },
    );
  }
}
