import {
  decimalString,
  multiplyDecimal,
  parseDecimal,
} from "@/lib/rates/decimal";
import {
  marketMovementExceeded,
  resolveCustomerRates,
  selectP2PReference,
} from "@/lib/rates/engine";
import {
  coinGeckoSpotProvider,
  getP2PProviderAdapters,
  inspectP2PProvider,
  type ProviderHealth,
} from "@/lib/rates/providers";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type AssetRow = {
  id: string;
  symbol: string;
  coingecko_id: string | null;
};

type ExchangeSettingsRow = {
  asset_id: string;
  automatic_rates_enabled: boolean;
  customer_buy_fixed_margin_ngn: string;
  customer_buy_margin_bps: number;
  customer_sell_fixed_margin_ngn: string;
  customer_sell_margin_bps: number;
  manual_customer_buy_rate_ngn: string | null;
  manual_customer_sell_rate_ngn: string | null;
  customer_buy_rate_ngn: string | null;
  customer_sell_rate_ngn: string | null;
  quote_paused: boolean;
  rate_status: "live" | "manual" | "unavailable" | "stale" | "paused";
  rate_updated_at: string | null;
};

type MarketRateRow = {
  asset_id: string;
  reference_rate_ngn: string | null;
  source: string | null;
  status: "live" | "unavailable" | "stale" | "paused";
};

type ProviderConfigRow = {
  provider: string;
  enabled: boolean;
  priority: number;
};

type EngineControlsRow = {
  rates_frozen: boolean;
  maximum_market_movement_bps: number;
  minimum_p2p_liquidity_ngn: string;
  minimum_p2p_listings: number;
};

function assertNoDatabaseError(error: { message: string } | null) {
  if (error) {
    throw new Error(`Rate engine database operation failed: ${error.message}`);
  }
}

function sourceLabel(providers: string[]) {
  return providers
    .map((provider) => provider.charAt(0).toUpperCase() + provider.slice(1))
    .join(" + ") + " P2P";
}

export async function refreshMarketRates() {
  const supabase = createSupabaseServiceClient();
  const [assetsResult, settingsResult, marketResult, providersResult, controlsResult] =
    await Promise.all([
      supabase
        .from("assets")
        .select("id, symbol, coingecko_id")
        .eq("enabled", true),
      supabase
        .from("exchange_settings")
        .select(
          "asset_id, automatic_rates_enabled, customer_buy_fixed_margin_ngn, customer_buy_margin_bps, customer_sell_fixed_margin_ngn, customer_sell_margin_bps, manual_customer_buy_rate_ngn, manual_customer_sell_rate_ngn, customer_buy_rate_ngn, customer_sell_rate_ngn, quote_paused, rate_status, rate_updated_at",
        ),
      supabase
        .from("market_rates")
        .select("asset_id, reference_rate_ngn, source, status"),
      supabase
        .from("rate_provider_configs")
        .select("provider, enabled, priority"),
      supabase
        .from("rate_engine_controls")
        .select("rates_frozen, maximum_market_movement_bps, minimum_p2p_liquidity_ngn, minimum_p2p_listings")
        .eq("id", true)
        .single(),
    ]);

  assertNoDatabaseError(assetsResult.error);
  assertNoDatabaseError(settingsResult.error);
  assertNoDatabaseError(marketResult.error);
  assertNoDatabaseError(providersResult.error);
  assertNoDatabaseError(controlsResult.error);

  const assets = (assetsResult.data ?? []) as AssetRow[];
  const settings = (settingsResult.data ?? []) as ExchangeSettingsRow[];
  const previousRates = (marketResult.data ?? []) as MarketRateRow[];
  const providers = (providersResult.data ?? []) as ProviderConfigRow[];
  const controls = controlsResult.data as EngineControlsRow;
  const settingsByAsset = new Map(settings.map((row) => [row.asset_id, row]));
  const previousByAsset = new Map(previousRates.map((row) => [row.asset_id, row]));
  const providerByName = new Map(providers.map((row) => [row.provider, row]));
  const health: ProviderHealth[] = [];

  const configuredP2PProviders = getP2PProviderAdapters()
    .map((adapter) => ({
      adapter,
      config: providerByName.get(adapter.name),
    }))
    .sort((left, right) =>
      (left.config?.priority ?? Number.MAX_SAFE_INTEGER) -
      (right.config?.priority ?? Number.MAX_SAFE_INTEGER),
    );
  const enabledP2PProviders = configuredP2PProviders.filter(
    (entry) => entry.config?.enabled,
  );
  const p2pBySymbol = new Map<
    string,
    Awaited<ReturnType<typeof inspectP2PProvider>>[]
  >();
  await Promise.all(
    assets.map(async (asset) => {
      const results = await Promise.all(
        enabledP2PProviders.map(({ adapter }) =>
          inspectP2PProvider(adapter.name, true, asset.symbol),
        ),
      );
      p2pBySymbol.set(asset.symbol, results);
    }),
  );

  for (const { adapter, config } of configuredP2PProviders) {
    const results = p2pBySymbol.get("USDT") ?? [];
    const result = results.find((entry) => entry.health.provider === adapter.name);
    health.push(
      result?.health ?? {
        provider: adapter.name,
        status: config?.enabled ? "disconnected" : "disabled",
        message: config?.enabled
          ? "Provider did not return a health result"
          : "Disabled by admin",
      },
    );
  }

  const aggregationOptions = {
    minimumLiquidityNgn: controls.minimum_p2p_liquidity_ngn,
    minimumListings: controls.minimum_p2p_listings,
  };
  const p2pReferences = new Map(
    [...p2pBySymbol].flatMap(([symbol, results]) => {
      const reference = selectP2PReference(
        results.map((result) => ({
          provider: result.health.provider,
          listings: result.listings,
        })),
        aggregationOptions,
      );
      return reference ? [[symbol, reference] as const] : [];
    }),
  );
  const usdtReferenceRate = p2pReferences.get("USDT")?.priceNgn ?? null;

  const coinGeckoConfig = providerByName.get("coingecko");
  let spotPrices: Record<string, string> = {};
  let spotChanges: Record<string, string> = {};

  if (coinGeckoConfig?.enabled) {
    try {
      const coinIds = assets.flatMap((asset) =>
        asset.symbol === "USDT" || !asset.coingecko_id
          ? []
          : [asset.coingecko_id],
      );
      const spotData = await coinGeckoSpotProvider.fetchAssetUsdtPrices(coinIds);
      spotPrices = spotData.prices;
      spotChanges = spotData.change24h;
      const missingPrices = coinIds.filter((coinId) => !spotPrices[coinId]);
      health.push({
        provider: "coingecko",
        status: missingPrices.length > 0 ? "error" : "healthy",
        message: missingPrices.length > 0
          ? `Missing asset/USDT prices: ${missingPrices.join(", ")}`
          : "Global asset/USDT spot prices fetched",
      });
    } catch (error) {
      health.push({
        provider: "coingecko",
        status: "error",
        message: error instanceof Error ? error.message : "Market-data request failed",
      });
    }
  } else {
    health.push({
      provider: "coingecko",
      status: "disabled",
      message: "Disabled by admin",
    });
  }

  const now = new Date().toISOString();
  const updatedAssets: Array<{ symbol: string; status: string }> = [];

  for (const asset of assets) {
    const assetSettings = settingsByAsset.get(asset.id);
    if (!assetSettings) {
      throw new Error(`Rate settings are missing for ${asset.symbol}`);
    }

    let referenceRate: string | null = null;
    let source: string | null = null;
    const directP2PReference = p2pReferences.get(asset.symbol);
    if (directP2PReference) {
      referenceRate = directP2PReference.priceNgn;
      source = sourceLabel(directP2PReference.providers);
    } else if (asset.symbol === "USDT") {
      referenceRate = null;
    } else if (
      usdtReferenceRate &&
      asset.coingecko_id &&
      spotPrices[asset.coingecko_id]
    ) {
      referenceRate = decimalString(
        multiplyDecimal(
          parseDecimal(spotPrices[asset.coingecko_id]),
          parseDecimal(usdtReferenceRate),
        ),
        8,
      );
      source = `${sourceLabel(p2pReferences.get("USDT")?.providers ?? [])} × CoinGecko`;
    }

    const previous = previousByAsset.get(asset.id);
    let assetPaused = assetSettings.quote_paused;
    if (assetSettings.automatic_rates_enabled && referenceRate) {
      const exceededMovement =
        previous?.reference_rate_ngn &&
        marketMovementExceeded(
          previous.reference_rate_ngn,
          referenceRate,
          controls.maximum_market_movement_bps,
        );

      if (exceededMovement) {
        assetPaused = true;
      }
    }

    let paused = assetPaused || controls.rates_frozen;
    let status: ExchangeSettingsRow["rate_status"] = "unavailable";
    let customerBuyRate: string | null = null;
    let customerSellRate: string | null = null;

    try {
      const resolved = resolveCustomerRates({
        automaticRatesEnabled: assetSettings.automatic_rates_enabled,
        marketReferenceRateNgn: referenceRate,
        customerBuyFixedMarginNgn: assetSettings.customer_buy_fixed_margin_ngn,
        customerBuyMarginBps: assetSettings.customer_buy_margin_bps,
        customerSellFixedMarginNgn: assetSettings.customer_sell_fixed_margin_ngn,
        customerSellMarginBps: assetSettings.customer_sell_margin_bps,
        manualCustomerBuyRateNgn: assetSettings.manual_customer_buy_rate_ngn,
        manualCustomerSellRateNgn: assetSettings.manual_customer_sell_rate_ngn,
        paused,
      });
      customerBuyRate = resolved.customerBuyRateNgn;
      customerSellRate = resolved.customerSellRateNgn;
      status = resolved.status;
    } catch (error) {
      paused = true;
      assetPaused = true;
      status = "paused";
      source = error instanceof Error ? `Rate validation: ${error.message}` : source;
    }

    const marketStatus =
      referenceRate === null ? "unavailable" : paused ? "paused" : "live";
    const marketUpsert = await supabase.from("market_rates").upsert(
      {
        asset_id: asset.id,
        reference_rate_ngn: referenceRate,
        source,
        status: marketStatus,
        provider_prices: {
          coingeckoAssetUsdt:
            asset.coingecko_id ? spotPrices[asset.coingecko_id] ?? null : null,
          coingeckoChange24h:
            asset.coingecko_id ? spotChanges[asset.coingecko_id] ?? null : null,
          usdtNgnP2p: usdtReferenceRate,
          directP2pNgn: directP2PReference?.priceNgn ?? null,
          p2pProviders: health,
        },
        updated_at: now,
      },
      { onConflict: "asset_id" },
    );
    assertNoDatabaseError(marketUpsert.error);

    const settingsUpdate = await supabase
      .from("exchange_settings")
      .update({
        ngn_per_unit: referenceRate,
        customer_buy_rate_ngn: customerBuyRate,
        customer_sell_rate_ngn: customerSellRate,
        quote_paused: assetPaused,
        rate_status: status,
        rate_source: assetSettings.automatic_rates_enabled
          ? source
          : "Manual admin override",
        rate_updated_at: assetSettings.automatic_rates_enabled
          ? referenceRate ? now : null
          : assetSettings.rate_updated_at,
      })
      .eq("asset_id", asset.id);
    assertNoDatabaseError(settingsUpdate.error);

    const changed =
      previous?.reference_rate_ngn !== referenceRate ||
      previous?.status !== marketStatus ||
      assetSettings.rate_status !== status ||
      assetSettings.customer_buy_rate_ngn !== customerBuyRate ||
      assetSettings.customer_sell_rate_ngn !== customerSellRate;
    if (changed) {
      const historyInsert = await supabase.from("rate_history").insert({
        asset_id: asset.id,
        reference_rate_ngn: referenceRate,
        customer_buy_rate_ngn: customerBuyRate,
        customer_sell_rate_ngn: customerSellRate,
        source,
        status,
        change_reason: "scheduled_market_refresh",
      });
      assertNoDatabaseError(historyInsert.error);
    }

    updatedAssets.push({ symbol: asset.symbol, status });
  }

  for (const entry of health) {
    const providerUpdate = await supabase
      .from("rate_provider_configs")
      .update({
        health_status: entry.status,
        health_message: entry.message,
        last_checked_at: now,
      })
      .eq("provider", entry.provider);
    assertNoDatabaseError(providerUpdate.error);
  }

  return { updatedAt: now, assets: updatedAssets, providers: health };
}
