"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  formatNaira as formatNairaExact,
  parseDecimal,
} from "@/lib/rates/decimal";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type AdminAsset = {
  id: string;
  symbol: string;
  name: string;
  asset_type: "crypto" | "stablecoin";
  decimals: number;
  enabled: boolean;
  coingecko_id: string | null;
  mark: string;
  tone: string;
};

type AssetSettings = {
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
  minimum_ngn: string;
  maximum_ngn: string | null;
  buy_fee_bps: number;
  sell_fee_bps: number;
  quote_paused: boolean;
  rate_status: string;
  rate_source: string | null;
  rate_updated_at: string | null;
  trading_enabled: boolean;
};

type MarketRate = {
  asset_id: string;
  reference_rate_ngn: string | null;
  source: string | null;
  status: string;
  updated_at: string;
};

type ProviderConfig = {
  provider: string;
  enabled: boolean;
  priority: number;
  health_status: string;
  health_message: string;
  last_checked_at: string | null;
};

type EngineControls = {
  rates_frozen: boolean;
  maximum_market_movement_bps: number;
  stale_after_seconds: number;
  minimum_p2p_liquidity_ngn: string;
  minimum_p2p_listings: number;
};

type RateHistory = {
  id: string;
  asset_id: string;
  reference_rate_ngn: string | null;
  customer_buy_rate_ngn: string | null;
  customer_sell_rate_ngn: string | null;
  source: string | null;
  status: string;
  change_reason: string;
  created_at: string;
};

type AdminData = {
  assets: AdminAsset[];
  settings: AssetSettings[];
  market: MarketRate[];
  providers: ProviderConfig[];
  controls: EngineControls;
  history: RateHistory[];
  adapterStatus: Record<string, string>;
};

type AssetDraft = {
  automaticRatesEnabled: boolean;
  customerBuyFixedMarginNgn: string;
  customerBuyMarginPercent: string;
  customerSellFixedMarginNgn: string;
  customerSellMarginPercent: string;
  manualCustomerBuyRateNgn: string;
  manualCustomerSellRateNgn: string;
  minimumNgn: string;
  maximumNgn: string;
  buyFeePercent: string;
  sellFeePercent: string;
  quotePaused: boolean;
};

function percentageFromBps(value: number | undefined) {
  return value === undefined ? "0" : (value / 100).toFixed(2).replace(/\.?0+$/, "");
}

function percentToBps(value: string) {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) {
    throw new Error("Enter a percentage with up to two decimal places.");
  }
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return Number(BigInt(match[1]) * 100n + BigInt(fraction || "0"));
}

function formatNaira(value: string | null | undefined) {
  if (!value) {
    return "Not available";
  }
  return formatNairaExact(parseDecimal(value));
}

function buildDraft(setting?: AssetSettings): AssetDraft {
  return {
    automaticRatesEnabled: setting?.automatic_rates_enabled ?? true,
    customerBuyFixedMarginNgn: String(setting?.customer_buy_fixed_margin_ngn ?? "0"),
    customerBuyMarginPercent: percentageFromBps(setting?.customer_buy_margin_bps ?? 290),
    customerSellFixedMarginNgn: String(setting?.customer_sell_fixed_margin_ngn ?? "0"),
    customerSellMarginPercent: percentageFromBps(setting?.customer_sell_margin_bps ?? 286),
    manualCustomerBuyRateNgn:
      setting?.manual_customer_buy_rate_ngn === null ||
      setting?.manual_customer_buy_rate_ngn === undefined
        ? ""
        : String(setting.manual_customer_buy_rate_ngn),
    manualCustomerSellRateNgn:
      setting?.manual_customer_sell_rate_ngn === null ||
      setting?.manual_customer_sell_rate_ngn === undefined
        ? ""
        : String(setting.manual_customer_sell_rate_ngn),
    minimumNgn: String(setting?.minimum_ngn ?? "0"),
    maximumNgn:
      setting?.maximum_ngn === null || setting?.maximum_ngn === undefined
        ? ""
        : String(setting.maximum_ngn),
    buyFeePercent: percentageFromBps(setting?.buy_fee_bps ?? 0),
    sellFeePercent: percentageFromBps(setting?.sell_fee_bps ?? 0),
    quotePaused: setting?.quote_paused ?? false,
  };
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  step,
  min,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "number" | "password";
  step?: string;
  min?: string;
}) {
  return (
    <label className="admin-field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        step={step}
        min={min}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="admin-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function AssetEditor({
  asset,
  setting,
  market,
  saving,
  onSave,
  onRemove,
}: {
  asset: AdminAsset;
  setting?: AssetSettings;
  market?: MarketRate;
  saving: boolean;
  onSave: (asset: AdminAsset, draft: AssetDraft) => void;
  onRemove: (asset: AdminAsset) => void;
}) {
  const [draft, setDraft] = useState(() => buildDraft(setting));

  const update = (key: keyof AssetDraft, value: string | boolean) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <article className={`admin-asset-card${asset.enabled ? "" : " is-disabled"}`}>
      <div className="admin-asset-heading">
        <div>
          <span className={`market-coin coin-${asset.tone}`}>{asset.mark}</span>
          <div>
            <h3>{asset.name} <small>{asset.symbol}</small></h3>
            <p>{asset.enabled ? "Supported asset" : "Disabled asset"}</p>
          </div>
        </div>
        <span className={`admin-status status-${setting?.rate_status ?? market?.status ?? "unavailable"}`}>
          {setting?.rate_status ?? market?.status ?? "unavailable"}
        </span>
      </div>

      <div className="admin-rate-summary">
        <div><span>Market reference</span><strong>{formatNaira(market?.reference_rate_ngn)}</strong></div>
        <div><span>Customer buys</span><strong>{formatNaira(setting?.customer_buy_rate_ngn)}</strong></div>
        <div><span>Customer sells</span><strong>{formatNaira(setting?.customer_sell_rate_ngn)}</strong></div>
        <div><span>Last rate update</span><strong>{setting?.rate_updated_at ? new Date(setting.rate_updated_at).toLocaleString("en-NG") : "Never"}</strong></div>
      </div>
      <p className="admin-source">
        Source: {market?.source ?? setting?.rate_source ?? "No connected market source"}
        {market?.updated_at ? ` · checked ${new Date(market.updated_at).toLocaleTimeString("en-NG")}` : ""}
      </p>

      <div className="admin-toggle-row">
        <Toggle
          label="Automatic rate calculation"
          checked={draft.automaticRatesEnabled}
          onChange={(value) => update("automaticRatesEnabled", value)}
        />
        <Toggle
          label="Pause quotes for this asset"
          checked={draft.quotePaused}
          onChange={(value) => update("quotePaused", value)}
        />
      </div>

      <div className="admin-fields-grid">
        <Field label="Customer-buy fixed margin (₦)" value={draft.customerBuyFixedMarginNgn} type="number" step="any" min="0" onChange={(value) => update("customerBuyFixedMarginNgn", value)} />
        <Field label="Customer-buy margin (%)" value={draft.customerBuyMarginPercent} type="number" step="0.01" min="0" onChange={(value) => update("customerBuyMarginPercent", value)} />
        <Field label="Customer-sell fixed margin (₦)" value={draft.customerSellFixedMarginNgn} type="number" step="any" min="0" onChange={(value) => update("customerSellFixedMarginNgn", value)} />
        <Field label="Customer-sell margin (%)" value={draft.customerSellMarginPercent} type="number" step="0.01" min="0" onChange={(value) => update("customerSellMarginPercent", value)} />
        <Field label="Manual customer-buy rate (₦)" value={draft.manualCustomerBuyRateNgn} type="number" step="any" min="0" onChange={(value) => update("manualCustomerBuyRateNgn", value)} />
        <Field label="Manual customer-sell rate (₦)" value={draft.manualCustomerSellRateNgn} type="number" step="any" min="0" onChange={(value) => update("manualCustomerSellRateNgn", value)} />
        <Field label="Minimum transaction (₦)" value={draft.minimumNgn} type="number" step="any" min="0" onChange={(value) => update("minimumNgn", value)} />
        <Field label="Maximum transaction (₦)" value={draft.maximumNgn} type="number" step="any" min="0" onChange={(value) => update("maximumNgn", value)} />
        <Field label="Customer-buy fee (%)" value={draft.buyFeePercent} type="number" step="0.01" min="0" onChange={(value) => update("buyFeePercent", value)} />
        <Field label="Customer-sell fee (%)" value={draft.sellFeePercent} type="number" step="0.01" min="0" onChange={(value) => update("sellFeePercent", value)} />
      </div>

      <div className="admin-card-actions">
        <button
          className="admin-primary-button"
          type="button"
          disabled={saving}
          onClick={() => onSave(asset, draft)}
        >
          {saving ? "Saving…" : "Save rate settings"}
        </button>
        <button
          className="admin-secondary-button"
          type="button"
          disabled={saving}
          onClick={() => onRemove(asset)}
        >
          {asset.enabled ? "Disable asset" : "Enable asset"}
        </button>
      </div>
      <p className="admin-note">
        Trading execution is disabled. Changes update indicative prices and quote previews only.
      </p>
    </article>
  );
}

export default function AdminRatesDashboard() {
  const [data, setData] = useState<AdminData | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [providerDrafts, setProviderDrafts] = useState<Record<string, { enabled: boolean; priority: string }>>({});
  const [controlsDraft, setControlsDraft] = useState({
    ratesFrozen: true,
    maximumMarketMovementPercent: "10",
    staleAfterSeconds: "180",
    minimumP2pLiquidityNgn: "100000",
    minimumP2pListings: "3",
  });
  const [newAsset, setNewAsset] = useState({
    symbol: "",
    name: "",
    coingeckoId: "",
    mark: "◈",
    tone: "blue",
    assetType: "crypto",
    decimals: "8",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/rates", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Unable to load rate-management data.";
        throw new Error(message);
      }

      const parsed = result as AdminData;
      setData(parsed);
      setProviderDrafts(Object.fromEntries(
        parsed.providers.map((provider) => [
          provider.provider,
          { enabled: provider.enabled, priority: String(provider.priority) },
        ]),
      ));
      if (parsed.controls) {
        setControlsDraft({
          ratesFrozen: parsed.controls.rates_frozen,
          maximumMarketMovementPercent: percentageFromBps(
            parsed.controls.maximum_market_movement_bps,
          ),
          staleAfterSeconds: String(parsed.controls.stale_after_seconds),
          minimumP2pLiquidityNgn: String(parsed.controls.minimum_p2p_liquidity_ngn),
          minimumP2pListings: String(parsed.controls.minimum_p2p_listings),
        });
      }
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load rate-management data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoadId = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(initialLoadId);
  }, [loadData]);

  const settingsByAsset = useMemo(
    () => new Map((data?.settings ?? []).map((setting) => [setting.asset_id, setting])),
    [data],
  );
  const marketByAsset = useMemo(
    () => new Map((data?.market ?? []).map((rate) => [rate.asset_id, rate])),
    [data],
  );
  const assetById = useMemo(
    () => new Map((data?.assets ?? []).map((asset) => [asset.id, asset])),
    [data],
  );

  async function sendPatch(payload: unknown, key: string) {
    setSaving(key);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/rates", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Unable to save rate settings.";
        throw new Error(message);
      }
      setNotice("Settings saved.");
      await loadData();
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save rate settings.");
      return false;
    } finally {
      setSaving("");
    }
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving("sign-in");
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        throw new Error(signInError.message);
      }
      setPassword("");
      await loadData();
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "Unable to sign in.");
    } finally {
      setSaving("");
    }
  }

  async function handleSignOut() {
    setSaving("sign-out");
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        throw new Error(signOutError.message);
      }
      setData(null);
      setNotice("");
      await loadData();
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : "Unable to sign out.");
    } finally {
      setSaving("");
    }
  }

  async function handleRefresh() {
    setSaving("refresh");
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/rates/refresh", { method: "POST" });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Rate refresh failed.";
        throw new Error(message);
      }
      setNotice("Rate refresh completed. Provider health and current rates have been reloaded.");
      await loadData();
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Rate refresh failed.");
    } finally {
      setSaving("");
    }
  }

  async function saveAsset(asset: AdminAsset, draft: AssetDraft) {
    try {
      await sendPatch(
        {
          kind: "asset",
          asset: {
            id: asset.id,
            symbol: asset.symbol,
            name: asset.name,
            assetType: asset.asset_type,
            decimals: asset.decimals,
            enabled: asset.enabled,
            coingeckoId: asset.coingecko_id,
            mark: asset.mark,
            tone: asset.tone,
          },
          settings: {
            automaticRatesEnabled: draft.automaticRatesEnabled,
            customerBuyFixedMarginNgn: draft.customerBuyFixedMarginNgn,
            customerBuyMarginBps: percentToBps(draft.customerBuyMarginPercent),
            customerSellFixedMarginNgn: draft.customerSellFixedMarginNgn,
            customerSellMarginBps: percentToBps(draft.customerSellMarginPercent),
            manualCustomerBuyRateNgn: draft.manualCustomerBuyRateNgn,
            manualCustomerSellRateNgn: draft.manualCustomerSellRateNgn,
            minimumNgn: draft.minimumNgn,
            maximumNgn: draft.maximumNgn,
            buyFeeBps: percentToBps(draft.buyFeePercent),
            sellFeeBps: percentToBps(draft.sellFeePercent),
            quotePaused: draft.quotePaused,
          },
        },
        asset.id,
      );
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Invalid percentage.");
    }
  }

  async function saveNewAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const emptyDraft = buildDraft();
    const saved = await sendPatch(
      {
        kind: "asset",
        asset: {
          ...newAsset,
          symbol: newAsset.symbol.trim().toUpperCase(),
          decimals: Number(newAsset.decimals),
          enabled: true,
        },
        settings: {
          automaticRatesEnabled: emptyDraft.automaticRatesEnabled,
          customerBuyFixedMarginNgn: emptyDraft.customerBuyFixedMarginNgn,
          customerBuyMarginBps: 290,
          customerSellFixedMarginNgn: emptyDraft.customerSellFixedMarginNgn,
          customerSellMarginBps: 286,
          manualCustomerBuyRateNgn: "",
          manualCustomerSellRateNgn: "",
          minimumNgn: "0",
          maximumNgn: "",
          buyFeeBps: 0,
          sellFeeBps: 0,
          quotePaused: true,
        },
      },
      "new-asset",
    );
    if (saved) {
      setNewAsset({
        symbol: "",
        name: "",
        coingeckoId: "",
        mark: "◈",
        tone: "blue",
        assetType: "crypto",
        decimals: "8",
      });
    }
  }

  async function saveControls(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await sendPatch(
        {
          kind: "controls",
          controls: {
            ratesFrozen: controlsDraft.ratesFrozen,
            maximumMarketMovementBps: percentToBps(
              controlsDraft.maximumMarketMovementPercent,
            ),
            staleAfterSeconds: Number(controlsDraft.staleAfterSeconds),
            minimumP2pLiquidityNgn: controlsDraft.minimumP2pLiquidityNgn,
            minimumP2pListings: Number(controlsDraft.minimumP2pListings),
          },
        },
        "controls",
      );
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Invalid movement threshold.");
    }
  }

  async function saveProvider(provider: ProviderConfig) {
    const draft = providerDrafts[provider.provider];
    if (!draft) {
      return;
    }
    if (!/^\d+$/.test(draft.priority)) {
      setError("Provider priority must be a whole non-negative number.");
      return;
    }
    await sendPatch(
      {
        kind: "provider",
        provider: provider.provider,
        enabled: draft.enabled,
        priority: Number(draft.priority),
      },
      provider.provider,
    );
  }

  if (loading && !data && !error) {
    return <main className="rates-page admin-page"><p className="admin-loading">Loading rate management…</p></main>;
  }

  if (!data) {
    return (
      <main className="rates-page admin-page">
        <header className="rates-header">
          <Link className="rates-brand" href="/" aria-label="Ogxchange home">
            <Image src="/ogxchange-logo.png" alt="Ogxchange" width={635} height={187} priority className="rates-brand-logo-light" />
            <Image src="/ogxchange-logo-dark.png" alt="" aria-hidden="true" width={635} height={187} className="rates-brand-logo-dark" />
          </Link>
          <Link className="admin-secondary-button" href="/">Back to website</Link>
        </header>
        <section className="admin-login-panel">
          <span className="panel-kicker">SECURE ADMINISTRATION</span>
          <h1>Rate management</h1>
          <p>Sign in with an active Supabase administrator account to manage prices and provider settings.</p>
          {error && <p className="admin-alert" role="alert">{error}</p>}
          <form onSubmit={handleSignIn} className="admin-login-form">
            <Field label="Administrator email" value={email} onChange={setEmail} />
            <Field label="Password" value={password} type="password" onChange={setPassword} />
            <button className="admin-primary-button" type="submit" disabled={saving === "sign-in"}>
              {saving === "sign-in" ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <p className="admin-note">Administrator accounts must be provisioned by a trusted operator in Supabase. Customer signup cannot grant admin privileges.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="rates-page admin-page">
      <header className="rates-header">
        <Link className="rates-brand" href="/" aria-label="Ogxchange home">
          <Image src="/ogxchange-logo.png" alt="Ogxchange" width={635} height={187} priority className="rates-brand-logo-light" />
          <Image src="/ogxchange-logo-dark.png" alt="" aria-hidden="true" width={635} height={187} className="rates-brand-logo-dark" />
        </Link>
        <nav className="rates-nav" aria-label="Main navigation">
          <Link href="/">Rates website</Link>
          <span className="rates-nav-active">Admin</span>
        </nav>
        <button className="admin-secondary-button" type="button" onClick={() => void handleSignOut()} disabled={saving === "sign-out"}>
          Sign out
        </button>
      </header>

      <section className="admin-page-heading">
        <div>
          <span className="panel-kicker">OGXCHANGE CONTROL CENTRE</span>
          <h1>Rate management</h1>
          <p>Configure indicative customer rates, monitor sources, and pause quotes. No trade or transfer is executed here.</p>
        </div>
        <button className="admin-primary-button" type="button" onClick={() => void handleRefresh()} disabled={saving === "refresh"}>
          {saving === "refresh" ? "Refreshing…" : "Refresh market data"}
        </button>
      </section>

      {error && <p className="admin-alert" role="alert">{error}</p>}
      {notice && <p className="admin-success" role="status">{notice}</p>}

      <section className="admin-panel">
        <div className="admin-section-heading">
          <div><span className="panel-kicker">SAFETY & DATA QUALITY</span><h2>Engine controls</h2></div>
          <span className={`admin-status ${controlsDraft.ratesFrozen ? "status-paused" : "status-live"}`}>
            {controlsDraft.ratesFrozen ? "All quotes frozen" : "Quotes unfrozen"}
          </span>
        </div>
        <form onSubmit={saveControls}>
          <div className="admin-toggle-row">
            <Toggle
              label="Freeze all customer quotes"
              checked={controlsDraft.ratesFrozen}
              onChange={(value) => setControlsDraft((current) => ({ ...current, ratesFrozen: value }))}
            />
          </div>
          <div className="admin-fields-grid">
            <Field label="Maximum market movement before pause (%)" value={controlsDraft.maximumMarketMovementPercent} type="number" step="0.01" min="0.01" onChange={(value) => setControlsDraft((current) => ({ ...current, maximumMarketMovementPercent: value }))} />
            <Field label="Maximum rate age (seconds)" value={controlsDraft.staleAfterSeconds} type="number" step="1" min="60" onChange={(value) => setControlsDraft((current) => ({ ...current, staleAfterSeconds: value }))} />
            <Field label="Minimum P2P listing liquidity (₦)" value={controlsDraft.minimumP2pLiquidityNgn} type="number" step="any" min="0" onChange={(value) => setControlsDraft((current) => ({ ...current, minimumP2pLiquidityNgn: value }))} />
            <Field label="Minimum qualifying P2P listings" value={controlsDraft.minimumP2pListings} type="number" step="1" min="1" onChange={(value) => setControlsDraft((current) => ({ ...current, minimumP2pListings: value }))} />
          </div>
          <button className="admin-primary-button" type="submit" disabled={saving === "controls"}>
            {saving === "controls" ? "Saving…" : "Save engine controls"}
          </button>
        </form>
      </section>

      <section className="admin-panel">
        <div className="admin-section-heading">
          <div><span className="panel-kicker">SOURCE PRIORITY</span><h2>Market-data providers</h2></div>
        </div>
        <p className="admin-note">
          P2P adapters are intentionally shown as disconnected until an authorized provider integration is implemented and approved. Enabling one here does not make private endpoints or credentials available.
        </p>
        <div className="admin-provider-list">
          {data.providers.map((provider) => {
            const draft = providerDrafts[provider.provider] ?? {
              enabled: provider.enabled,
              priority: String(provider.priority),
            };
            return (
              <article className="admin-provider-row" key={provider.provider}>
                <div>
                  <strong>{provider.provider === "coingecko" ? "CoinGecko spot" : `${provider.provider} P2P`}</strong>
                  <small>{data.adapterStatus[provider.provider] ?? provider.health_message}</small>
                  <span className={`admin-status status-${provider.health_status}`}>{provider.health_status}</span>
                </div>
                <div className="admin-provider-controls">
                  <Toggle
                    label="Enabled"
                    checked={draft.enabled}
                    onChange={(enabled) => setProviderDrafts((current) => ({
                      ...current,
                      [provider.provider]: { ...draft, enabled },
                    }))}
                  />
                  <Field
                    label="Priority"
                    value={draft.priority}
                    type="number"
                    step="1"
                    min="0"
                    onChange={(priority) => setProviderDrafts((current) => ({
                      ...current,
                      [provider.provider]: { ...draft, priority },
                    }))}
                  />
                  <button className="admin-secondary-button" type="button" onClick={() => void saveProvider(provider)} disabled={saving === provider.provider}>
                    Save
                  </button>
                </div>
                <small className="admin-provider-checked">
                  Last check: {provider.last_checked_at ? new Date(provider.last_checked_at).toLocaleString("en-NG") : "Never"}
                </small>
              </article>
            );
          })}
        </div>
      </section>

      <section className="admin-panel">
        <div className="admin-section-heading">
          <div><span className="panel-kicker">SUPPORTED TOKENS</span><h2>Assets and customer rates</h2></div>
        </div>
        <div className="admin-asset-list">
          {data.assets.map((asset) => (
            <AssetEditor
              key={asset.id}
              asset={asset}
              setting={settingsByAsset.get(asset.id)}
              market={marketByAsset.get(asset.id)}
              saving={saving === asset.id}
              onSave={(target, draft) => void saveAsset(target, draft)}
              onRemove={(target) => void sendPatch(
                { kind: "asset_status", assetId: target.id, enabled: !target.enabled },
                target.id,
              )}
            />
          ))}
        </div>
      </section>

      <section className="admin-panel">
        <div className="admin-section-heading">
          <div><span className="panel-kicker">CATALOG MANAGEMENT</span><h2>Add a cryptocurrency</h2></div>
        </div>
        <form className="admin-fields-grid" onSubmit={saveNewAsset}>
          <Field label="Symbol" value={newAsset.symbol} onChange={(value) => setNewAsset((current) => ({ ...current, symbol: value.toUpperCase() }))} />
          <Field label="Name" value={newAsset.name} onChange={(value) => setNewAsset((current) => ({ ...current, name: value }))} />
          <Field label="CoinGecko ID (for asset/USDT spot)" value={newAsset.coingeckoId} onChange={(value) => setNewAsset((current) => ({ ...current, coingeckoId: value }))} />
          <Field label="Icon mark" value={newAsset.mark} onChange={(value) => setNewAsset((current) => ({ ...current, mark: value }))} />
          <Field label="Color tone" value={newAsset.tone} onChange={(value) => setNewAsset((current) => ({ ...current, tone: value }))} />
          <Field label="Decimals" value={newAsset.decimals} type="number" step="1" min="0" onChange={(value) => setNewAsset((current) => ({ ...current, decimals: value }))} />
          <label className="admin-field"><span>Asset type</span><select value={newAsset.assetType} onChange={(event) => setNewAsset((current) => ({ ...current, assetType: event.target.value }))}><option value="crypto">Crypto</option><option value="stablecoin">Stablecoin</option></select></label>
          <button className="admin-primary-button" type="submit" disabled={saving === "new-asset"}>
            {saving === "new-asset" ? "Adding…" : "Add cryptocurrency"}
          </button>
        </form>
      </section>

      <section className="admin-panel">
        <div className="admin-section-heading">
          <div><span className="panel-kicker">AUDIT TRAIL</span><h2>Rate history</h2></div>
        </div>
        {data.history.length === 0 ? (
          <p className="admin-note">No rate changes have been recorded yet.</p>
        ) : (
          <div className="admin-history-list">
            {data.history.map((entry) => (
              <article className="admin-history-row" key={entry.id}>
                <div><strong>{assetById.get(entry.asset_id)?.symbol ?? "Asset"}</strong><small>{new Date(entry.created_at).toLocaleString("en-NG")} · {entry.change_reason}</small></div>
                <div><span>Reference</span><strong>{formatNaira(entry.reference_rate_ngn)}</strong></div>
                <div><span>Customer buys</span><strong>{formatNaira(entry.customer_buy_rate_ngn)}</strong></div>
                <div><span>Customer sells</span><strong>{formatNaira(entry.customer_sell_rate_ngn)}</strong></div>
                <span className={`admin-status status-${entry.status}`}>{entry.status}</span>
              </article>
            ))}
          </div>
        )}
      </section>

      <p className="admin-note">
        Provider credentials are never stored in this dashboard. Configure secrets server-side, apply the database migration, and set up the one-minute scheduled refresh before expecting automated prices.
      </p>
    </main>
  );
}
