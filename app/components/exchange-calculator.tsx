"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  calculateQuote,
  formatNaira,
  parseDecimal,
} from "@/lib/rates/decimal";
import type { MarketRate, MarketRatesResponse } from "@/lib/market-assets";

function isMarketRatesResponse(value: unknown): value is MarketRatesResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "rates" in value &&
    Array.isArray(value.rates)
  );
}

function formatCrypto(value: string, symbol: string) {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `${new Intl.NumberFormat("en-US", {
        maximumFractionDigits: symbol === "BTC" ? 8 : 6,
      }).format(amount)} ${symbol}`
    : `— ${symbol}`;
}

export default function ExchangeCalculator() {
  const [direction, setDirection] = useState<"buy" | "sell">("buy");
  const [symbol, setSymbol] = useState("BTC");
  const [amount, setAmount] = useState("50000");
  const [rates, setRates] = useState<MarketRate[]>([]);
  const [status, setStatus] = useState("Checking approved market rates…");

  const refreshRates = useCallback(async () => {
    try {
      const response = await fetch("/api/rates", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isMarketRatesResponse(result)) {
        throw new Error(
          typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Current rates are unavailable.",
        );
      }

      setRates(result.rates);
      setStatus(result.warning ?? "Rates update automatically");
      setSymbol((current) =>
        result.rates.some((rate) => rate.symbol === current)
          ? current
          : result.rates[0]?.symbol ?? "",
      );
    } catch (error) {
      setRates([]);
      setStatus(error instanceof Error ? error.message : "Current rates are unavailable.");
    }
  }, []);

  useEffect(() => {
    const initialRequest = window.setTimeout(() => void refreshRates(), 0);
    const interval = window.setInterval(() => void refreshRates(), 60_000);
    return () => {
      window.clearTimeout(initialRequest);
      window.clearInterval(interval);
    };
  }, [refreshRates]);

  const asset = rates.find((item) => item.symbol === symbol);
  const price =
    direction === "buy"
      ? asset?.customerBuyRateNgn
      : asset?.customerSellRateNgn;
  const feeBps =
    direction === "buy" ? asset?.buyFeeBps : asset?.sellFeeBps;
  const amountIsValid =
    (direction === "buy"
      ? /^\d+(?:\.\d{1,2})?$/.test(amount)
      : /^\d+(?:\.\d*)?$/.test(amount)) &&
    parseDecimal(amount) > 0n;
  const quote = asset && price && feeBps !== undefined && amountIsValid &&
    (asset.status === "live" || asset.status === "manual")
    ? calculateQuote({ direction, amount, rateNgn: price, feeBps })
    : null;
  const result = !quote || !asset
    ? "—"
    : direction === "buy"
      ? formatCrypto(quote.cryptoAmount, asset.symbol)
      : formatNaira(parseDecimal(quote.ngnAmount));

  function updateDirection(nextDirection: "buy" | "sell") {
    setDirection(nextDirection);
    setAmount(nextDirection === "buy" ? "50000" : "1");
  }

  return (
    <div className="calculator-card">
      <div className="calculator-top">
        <div className="calculator-title">
          <span className="calculator-mark">↗</span>
          <div><h3>Exchange preview</h3><span>See an indicative conversion</span></div>
        </div>
        <span className="preview-chip"><i /> INDICATIVE</span>
      </div>

      <div className="direction-switch" aria-label="Exchange direction">
        <Button type="button" variant="ghost" size="sm" aria-pressed={direction === "buy"} className={`p-0 ${direction === "buy" ? "active" : ""}`} onClick={() => updateDirection("buy")}>Buy crypto</Button>
        <Button type="button" variant="ghost" size="sm" aria-pressed={direction === "sell"} className={`p-0 ${direction === "sell" ? "active" : ""}`} onClick={() => updateDirection("sell")}>Sell crypto</Button>
      </div>

      <label className="amount-label" htmlFor="exchange-asset">Crypto asset</label>
      <div className="amount-field">
        <select id="exchange-asset" value={symbol} onChange={(event) => setSymbol(event.target.value)} aria-label="Choose a crypto asset">
          {rates.map((item) => <option value={item.symbol} key={item.symbol}>{item.symbol} · {item.name}</option>)}
        </select>
      </div>

      <div className="amount-label"><label htmlFor="exchange-amount">{direction === "buy" ? "You pay" : "You send"}</label><span>{direction === "buy" ? "NGN" : symbol}</span></div>
      <div className="amount-field">
        <input
          id="exchange-amount"
          inputMode="decimal"
          type="number"
          min="0"
          step="any"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-describedby="sample-rate"
        />
        <span className="amount-currency">{direction === "buy" ? <><b>₦</b> NGN</> : symbol}</span>
      </div>

      <div className="swap-indicator"><span className="swap-line" /><span className="swap-button" aria-hidden="true">↓↑</span><span className="swap-line" /></div>

      <div className="amount-label"><span>{direction === "buy" ? "You receive" : "Estimated payout"}</span><span>Indicative amount</span></div>
      <div className="receive-field">
        <strong>{result}</strong>
        {direction === "buy" ? <span className="ngn-chip">{symbol}</span> : <span className="ngn-chip"><b>₦</b> NGN</span>}
      </div>

      <div className="quote-details">
        <div><span>Ogxchange rate</span><strong id="sample-rate">{price ? formatNaira(parseDecimal(price)) : "Unavailable"} <small>/ {symbol}</small></strong></div>
        <div><span>Applicable fee</span><strong>{quote ? formatNaira(parseDecimal(quote.feeNgn)) : "—"}</strong></div>
        <div><span>Transaction limits</span><strong>{asset ? `${formatNaira(parseDecimal(asset.minimumNgn))} – ${asset.maximumNgn ? formatNaira(parseDecimal(asset.maximumNgn)) : "No maximum"}` : "—"}</strong></div>
        <div><span>Quote status</span><strong className="sample-status"><i /> {asset?.status ?? status}</strong></div>
      </div>

      <Button className="button button-dark calculator-submit" type="button" disabled title="Trade settlement is not configured">Trading is not live yet <span>↗</span></Button>
      <p className="calculator-terms">{status} No order is created by this preview.</p>
    </div>
  );
}
