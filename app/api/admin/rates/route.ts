import { parseDecimal } from "@/lib/rates/decimal";
import {
  isRateFresh,
  resolveCustomerRates,
} from "@/lib/rates/engine";
import { requireAdmin } from "@/lib/admin/require-admin";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(
  value: unknown,
  label: string,
  options: { required?: boolean; maximumLength?: number } = {},
) {
  if (typeof value !== "string") {
    if (!options.required && (value === undefined || value === null)) {
      return null;
    }
    throw new Error(`${label} must be a string`);
  }

  const result = value.trim();
  if (options.required && result.length === 0) {
    throw new Error(`${label} is required`);
  }
  if (options.maximumLength && result.length > options.maximumLength) {
    throw new Error(`${label} is too long`);
  }
  return result || null;
}

function getBoolean(value: unknown, label: string) {
  if (typeof value !== "boolean") {
    throw new Error(`${label} must be true or false`);
  }
  return value;
}

function getInteger(value: unknown, label: string, minimum: number, maximum: number) {
  if (typeof value === "string" && value.trim() === "") {
    throw new Error(`${label} is required`);
  }
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${label} must be an integer from ${minimum} to ${maximum}`);
  }
  return number;
}

function getDecimal(
  value: unknown,
  label: string,
  nullable = false,
  maximumFractionDigits = 8,
) {
  if (nullable && (value === null || value === "" || value === undefined)) {
    return null;
  }
  const result = getString(value, label, { required: true });
  const fraction = maximumFractionDigits === 0
    ? ""
    : `(?:\\.\\d{1,${maximumFractionDigits}})?`;
  if (!result || !new RegExp(`^\\d{1,16}${fraction}$`).test(result)) {
    throw new Error(
      `${label} must be a non-negative decimal with up to ${maximumFractionDigits} decimal places`,
    );
  }
  return result;
}

function adminError(error: unknown, fallback: string) {
  console.error(fallback, error);
  return Response.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 500 },
  );
}

function assertWriteError(error: { message: string } | null, label: string) {
  if (error) {
    throw new Error(`${label}: ${error.message}`);
  }
}

export async function GET() {
  try {
    const admin = await requireAdmin();
    if (!admin.ok) {
      return Response.json({ error: admin.message }, { status: admin.status });
    }

    const [assets, settings, market, providers, controls, history] =
      await Promise.all([
        admin.supabase
          .from("assets")
          .select("id, symbol, name, asset_type, decimals, enabled, coingecko_id, mark, tone")
          .order("symbol"),
        admin.supabase.from("exchange_settings").select("*"),
        admin.supabase.from("market_rates").select("*"),
        admin.supabase
          .from("rate_provider_configs")
          .select("*")
          .order("priority"),
        admin.supabase
          .from("rate_engine_controls")
          .select("*")
          .eq("id", true)
          .single(),
        admin.supabase
          .from("rate_history")
          .select(
            "id, asset_id, reference_rate_ngn, customer_buy_rate_ngn, customer_sell_rate_ngn, source, status, change_reason, created_at, actor_id",
          )
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

    const error = assets.error ?? settings.error ?? market.error ??
      providers.error ?? controls.error ?? history.error;
    if (error) {
      throw new Error(`Unable to load admin rate settings: ${error.message}`);
    }

    return Response.json({
      assets: assets.data ?? [],
      settings: settings.data ?? [],
      market: market.data ?? [],
      providers: providers.data ?? [],
      controls: controls.data,
      history: history.data ?? [],
      adapterStatus: {
        bybit: "authorized adapter not connected",
        bitget: "authorized adapter not connected",
        okx: "authorized adapter not connected",
        coingecko: "global asset/USDT spot provider",
      },
    });
  } catch (error) {
    return adminError(error, "Unable to load admin rate settings.");
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireAdmin();
    if (!admin.ok) {
      return Response.json({ error: admin.message }, { status: admin.status });
    }

    const body: unknown = await request.json();
    if (!isRecord(body) || typeof body.kind !== "string") {
      return Response.json({ error: "Invalid rate settings request." }, { status: 400 });
    }

    if (body.kind === "provider") {
      const provider = getString(body.provider, "Provider", { required: true });
      if (!provider || !["coingecko", "bybit", "bitget", "okx"].includes(provider)) {
        return Response.json({ error: "Unknown market-data provider." }, { status: 400 });
      }

      const enabled = getBoolean(body.enabled, "Provider enabled");
      const priority = getInteger(body.priority, "Provider priority", 0, 10_000);
      const result = await admin.supabase
        .from("rate_provider_configs")
        .update({ enabled, priority })
        .eq("provider", provider)
        .select("provider")
        .single();
      if (result.error) {
        throw new Error(`Unable to update provider: ${result.error.message}`);
      }

      const audit = await admin.supabase.from("audit_logs").insert({
        actor_id: admin.user.id,
        action: "rate_provider_updated",
        entity_type: "rate_provider",
        entity_id: provider,
        details: { enabled, priority },
      });
      assertWriteError(audit.error, "Unable to write the admin activity log");

      return Response.json({ provider: result.data });
    }

    if (body.kind === "controls") {
      if (!isRecord(body.controls)) {
        return Response.json({ error: "Rate engine controls are required." }, { status: 400 });
      }
      const input = body.controls;
      const controls = {
        rates_frozen: getBoolean(input.ratesFrozen, "Global rate freeze"),
        maximum_market_movement_bps: getInteger(
          input.maximumMarketMovementBps,
          "Maximum market movement",
          1,
          10_000,
        ),
        stale_after_seconds: getInteger(
          input.staleAfterSeconds,
          "Stale-rate timeout",
          60,
          3600,
        ),
        minimum_p2p_liquidity_ngn: getDecimal(
          input.minimumP2pLiquidityNgn,
          "Minimum P2P liquidity",
          false,
          2,
        ),
        minimum_p2p_listings: getInteger(
          input.minimumP2pListings,
          "Minimum qualifying listings",
          1,
          100,
        ),
        updated_by: admin.user.id,
      };
      const result = await admin.supabase
        .from("rate_engine_controls")
        .update(controls)
        .eq("id", true);
      if (result.error) {
        throw new Error(`Unable to update rate engine controls: ${result.error.message}`);
      }

      const audit = await admin.supabase.from("audit_logs").insert({
        actor_id: admin.user.id,
        action: "rate_engine_controls_updated",
        entity_type: "rate_engine_controls",
        details: controls,
      });
      assertWriteError(audit.error, "Unable to write the admin activity log");

      return Response.json({ controls });
    }

    if (body.kind === "remove_asset") {
      const assetId = getString(body.assetId, "Asset ID", { required: true });
      const result = await admin.supabase
        .from("assets")
        .update({ enabled: false })
        .eq("id", assetId)
        .select("id, symbol")
        .single();
      if (result.error) {
        throw new Error(`Unable to disable asset: ${result.error.message}`);
      }

      const audit = await admin.supabase.from("audit_logs").insert({
        actor_id: admin.user.id,
        action: "supported_asset_disabled",
        entity_type: "asset",
        entity_id: result.data.id,
        details: { symbol: result.data.symbol },
      });
      assertWriteError(audit.error, "Unable to write the admin activity log");

      return Response.json({ asset: result.data });
    }

    if (body.kind === "asset_status") {
      const assetId = getString(body.assetId, "Asset ID", { required: true });
      const enabled = getBoolean(body.enabled, "Asset enabled");
      const result = await admin.supabase
        .from("assets")
        .update({ enabled })
        .eq("id", assetId)
        .select("id, symbol, enabled")
        .single();
      if (result.error) {
        throw new Error(`Unable to update asset status: ${result.error.message}`);
      }

      const audit = await admin.supabase.from("audit_logs").insert({
        actor_id: admin.user.id,
        action: enabled ? "supported_asset_enabled" : "supported_asset_disabled",
        entity_type: "asset",
        entity_id: result.data.id,
        details: { symbol: result.data.symbol },
      });
      assertWriteError(audit.error, "Unable to write the admin activity log");

      return Response.json({ asset: result.data });
    }

    if (body.kind === "asset") {
      if (!isRecord(body.asset) || !isRecord(body.settings)) {
        return Response.json({ error: "Asset and rate settings are required." }, { status: 400 });
      }

      const input = body.asset;
      const settings = body.settings;
      const id = getString(input.id, "Asset ID");
      const symbol = getString(input.symbol, "Symbol", {
        required: true,
        maximumLength: 12,
      });
      const name = getString(input.name, "Name", { required: true, maximumLength: 80 });
      const coingeckoId = getString(input.coingeckoId, "CoinGecko ID", {
        maximumLength: 100,
      });
      const mark = getString(input.mark, "Asset mark", {
        required: true,
        maximumLength: 8,
      });
      const tone = getString(input.tone, "Asset color", {
        required: true,
        maximumLength: 20,
      });
      const assetType = getString(input.assetType, "Asset type", { required: true });

      if (!symbol || !/^[A-Z0-9]{2,12}$/.test(symbol)) {
        return Response.json({ error: "Symbol must use 2–12 uppercase letters or digits." }, { status: 400 });
      }
      if (!assetType || !["crypto", "stablecoin"].includes(assetType)) {
        return Response.json({ error: "Asset type must be crypto or stablecoin." }, { status: 400 });
      }
      if (coingeckoId && !/^[a-z0-9-]+$/.test(coingeckoId)) {
        return Response.json({ error: "CoinGecko ID format is invalid." }, { status: 400 });
      }

      const automaticRatesEnabled = getBoolean(
        settings.automaticRatesEnabled,
        "Automatic rate calculation",
      );
      const manualCustomerBuyRate = getDecimal(
        settings.manualCustomerBuyRateNgn,
        "Manual customer-buy rate",
        true,
      );
      const manualCustomerSellRate = getDecimal(
        settings.manualCustomerSellRateNgn,
        "Manual customer-sell rate",
        true,
      );
      if (!automaticRatesEnabled && (!manualCustomerBuyRate || !manualCustomerSellRate)) {
        return Response.json(
          { error: "Manual mode requires both customer-buy and customer-sell rates." },
          { status: 400 },
        );
      }
      if (
        (manualCustomerBuyRate && parseDecimal(manualCustomerBuyRate) <= 0n) ||
        (manualCustomerSellRate && parseDecimal(manualCustomerSellRate) <= 0n)
      ) {
        return Response.json({ error: "Manual rates must be greater than zero." }, { status: 400 });
      }

      const customerBuyFixedMargin = getDecimal(
        settings.customerBuyFixedMarginNgn,
        "Customer-buy fixed margin",
      )!;
      const customerBuyMarginBps = getInteger(
        settings.customerBuyMarginBps,
        "Customer-buy percentage margin",
        0,
        10_000,
      );
      const customerSellFixedMargin = getDecimal(
        settings.customerSellFixedMarginNgn,
        "Customer-sell fixed margin",
      )!;
      const customerSellMarginBps = getInteger(
        settings.customerSellMarginBps,
        "Customer-sell percentage margin",
        0,
        10_000,
      );
      const minimumNgn = getDecimal(
        settings.minimumNgn,
        "Minimum transaction",
        false,
        2,
      )!;
      const maximumNgn = getDecimal(
        settings.maximumNgn,
        "Maximum transaction",
        true,
        2,
      );
      if (
        maximumNgn &&
        parseDecimal(maximumNgn) < parseDecimal(minimumNgn)
      ) {
        return Response.json(
          { error: "Maximum transaction must be at least the minimum transaction." },
          { status: 400 },
        );
      }
      const buyFeeBps = getInteger(settings.buyFeeBps, "Buy fee", 0, 10_000);
      const sellFeeBps = getInteger(settings.sellFeeBps, "Sell fee", 0, 10_000);
      const quotePaused = getBoolean(settings.quotePaused, "Quote pause");
      const existingMarket = id
        ? await admin.supabase
            .from("market_rates")
            .select("reference_rate_ngn, source, status, updated_at")
            .eq("asset_id", id)
            .maybeSingle()
        : { data: null, error: null };
      if (existingMarket.error) {
        throw new Error(`Unable to read current market reference: ${existingMarket.error.message}`);
      }
      const currentControls = await admin.supabase
        .from("rate_engine_controls")
        .select("rates_frozen, stale_after_seconds")
        .eq("id", true)
        .single();
      if (currentControls.error) {
        throw new Error(`Unable to read rate safety controls: ${currentControls.error.message}`);
      }
      const marketFresh =
        existingMarket.data?.status === "live" &&
        isRateFresh(
          existingMarket.data.updated_at,
          Date.now(),
          currentControls.data.stale_after_seconds,
        );
      const paused = quotePaused || currentControls.data.rates_frozen;

      const resolved = resolveCustomerRates({
        automaticRatesEnabled,
        marketReferenceRateNgn:
          marketFresh && existingMarket.data?.reference_rate_ngn
            ? String(existingMarket.data.reference_rate_ngn)
            : null,
        customerBuyFixedMarginNgn: customerBuyFixedMargin,
        customerBuyMarginBps,
        customerSellFixedMarginNgn: customerSellFixedMargin,
        customerSellMarginBps,
        manualCustomerBuyRateNgn: manualCustomerBuyRate,
        manualCustomerSellRateNgn: manualCustomerSellRate,
        paused,
      });
      const customerBuyRate = resolved.customerBuyRateNgn;
      const customerSellRate = resolved.customerSellRateNgn;
      const rateStatus = resolved.status;

      const assetPayload = {
        symbol,
        name,
        coingecko_id: coingeckoId,
        mark,
        tone,
        asset_type: assetType,
        decimals: getInteger(input.decimals, "Asset decimals", 0, 18),
        enabled: getBoolean(input.enabled, "Asset enabled"),
      };
      const assetResult = id
        ? await admin.supabase
            .from("assets")
            .update(assetPayload)
            .eq("id", id)
            .select("id, symbol, name, asset_type, decimals, enabled, coingecko_id, mark, tone")
            .single()
        : await admin.supabase
            .from("assets")
            .insert(assetPayload)
            .select("id, symbol, name, asset_type, decimals, enabled, coingecko_id, mark, tone")
            .single();
      if (assetResult.error) {
        throw new Error(`Unable to save asset: ${assetResult.error.message}`);
      }

      const assetId = assetResult.data.id;

      const settingsPayload = {
        automatic_rates_enabled: automaticRatesEnabled,
        customer_buy_fixed_margin_ngn: customerBuyFixedMargin,
        customer_buy_margin_bps: customerBuyMarginBps,
        customer_sell_fixed_margin_ngn: customerSellFixedMargin,
        customer_sell_margin_bps: customerSellMarginBps,
        manual_customer_buy_rate_ngn: manualCustomerBuyRate,
        manual_customer_sell_rate_ngn: manualCustomerSellRate,
        customer_buy_rate_ngn: customerBuyRate,
        customer_sell_rate_ngn: customerSellRate,
        minimum_ngn: minimumNgn,
        maximum_ngn: maximumNgn,
        buy_fee_bps: buyFeeBps,
        sell_fee_bps: sellFeeBps,
        quote_paused: quotePaused,
        rate_status: rateStatus,
        rate_source: automaticRatesEnabled
          ? marketFresh && existingMarket.data?.reference_rate_ngn
            ? existingMarket.data.source
            : null
          : "Manual admin override",
        rate_updated_at: automaticRatesEnabled
          ? marketFresh ? existingMarket.data?.updated_at ?? null : null
          : rateStatus === "manual" || rateStatus === "paused"
            ? new Date().toISOString()
            : null,
        updated_by: admin.user.id,
      };
      const settingsResult = await admin.supabase
        .from("exchange_settings")
        .upsert({ asset_id: assetId, ...settingsPayload }, { onConflict: "asset_id" });
      if (settingsResult.error) {
        throw new Error(`Unable to save rate settings: ${settingsResult.error.message}`);
      }

      const audit = await admin.supabase.from("audit_logs").insert({
        actor_id: admin.user.id,
        action: id ? "asset_rate_settings_updated" : "supported_asset_added",
        entity_type: "asset",
        entity_id: assetId,
        details: { symbol, rateStatus, automaticRatesEnabled },
      });
      assertWriteError(audit.error, "Unable to write the admin activity log");
      if (customerBuyRate && customerSellRate) {
        const history = await admin.supabase.from("rate_history").insert({
          asset_id: assetId,
          reference_rate_ngn: existingMarket.data?.reference_rate_ngn ?? null,
          customer_buy_rate_ngn: customerBuyRate,
          customer_sell_rate_ngn: customerSellRate,
          source: settingsPayload.rate_source,
          status: rateStatus,
          change_reason: "admin_rate_settings_updated",
          actor_id: admin.user.id,
        });
        assertWriteError(history.error, "Unable to record the rate change");
      }

      return Response.json({ asset: assetResult.data, settings: settingsPayload });
    }

    return Response.json({ error: "Unsupported rate settings operation." }, { status: 400 });
  } catch (error) {
    return adminError(error, "Unable to save admin rate settings.");
  }
}
