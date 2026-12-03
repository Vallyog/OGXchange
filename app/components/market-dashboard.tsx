"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  calculateInputForQuote,
  calculateQuote,
  decimalString,
  formatNaira,
  parseDecimal,
} from "@/lib/rates/decimal";
import { isWithinNgnLimits } from "@/lib/rates/engine";
import type { MarketRate, MarketRatesResponse } from "@/lib/market-assets";

function isMarketRatesResponse(value: unknown): value is MarketRatesResponse {
  if (
    typeof value !== "object" ||
    value === null ||
    !("rates" in value) ||
    !("updatedAt" in value) ||
    !Array.isArray(value.rates) ||
    typeof value.updatedAt !== "string"
  ) {
    return false;
  }

  return value.rates.every(
    (rate: unknown): rate is MarketRate =>
      typeof rate === "object" &&
      rate !== null &&
      "symbol" in rate &&
      "name" in rate &&
      "mark" in rate &&
      "tone" in rate &&
      "marketReferenceRateNgn" in rate &&
      "customerBuyRateNgn" in rate &&
      "customerSellRateNgn" in rate &&
      "change24h" in rate &&
      "minimumNgn" in rate &&
      "maximumNgn" in rate &&
      "buyFeeBps" in rate &&
      "sellFeeBps" in rate &&
      "status" in rate &&
      "source" in rate &&
      "updatedAt" in rate &&
      typeof rate.symbol === "string" &&
      typeof rate.name === "string" &&
      typeof rate.mark === "string" &&
      typeof rate.tone === "string" &&
      (typeof rate.marketReferenceRateNgn === "string" ||
        rate.marketReferenceRateNgn === null) &&
      (typeof rate.customerBuyRateNgn === "string" ||
        rate.customerBuyRateNgn === null) &&
      (typeof rate.customerSellRateNgn === "string" ||
        rate.customerSellRateNgn === null) &&
        (typeof rate.change24h === "string" || rate.change24h === null) &&
      typeof rate.minimumNgn === "string" &&
      (typeof rate.maximumNgn === "string" || rate.maximumNgn === null) &&
      typeof rate.buyFeeBps === "number" &&
      typeof rate.sellFeeBps === "number" &&
      ["live", "manual", "unavailable", "stale", "paused"].includes(
        String(rate.status),
      ) &&
      (typeof rate.source === "string" || rate.source === null) &&
      (typeof rate.updatedAt === "string" || rate.updatedAt === null),
  );
}

function getInitialTheme(): "light" | "dark" {
  if (typeof window === "undefined") {
    return "light";
  }

  const savedTheme = localStorage.getItem("ogxchange-theme");
  if (savedTheme === "dark" || savedTheme === "light") {
    return savedTheme;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function isAmountInput(value: string, direction: "buy" | "sell") {
  return direction === "buy"
    ? /^\d+(?:\.\d{1,2})?$/.test(value)
    : /^\d+(?:\.\d*)?$/.test(value);
}

function isResultInput(value: string, direction: "buy" | "sell") {
  return direction === "buy"
    ? /^\d+(?:\.\d{1,8})?$/.test(value)
    : /^\d+(?:\.\d{1,2})?$/.test(value);
}

function formatCrypto(value: string, symbol: string) {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `${new Intl.NumberFormat("en-US", {
        maximumFractionDigits: symbol === "BTC" ? 8 : 6,
      }).format(amount)} ${symbol}`
    : `— ${symbol}`;
}

export default function MarketDashboard() {
  const [market, setMarket] = useState<MarketRatesResponse | null>(null);
  const [amount, setAmount] = useState("1");
  const [resultValueDraft, setResultValueDraft] = useState<string | null>(null);
  const [direction, setDirection] = useState<"buy" | "sell">("sell");
  const [selectedSymbol, setSelectedSymbol] = useState("BTC");
  const [search, setSearch] = useState("");
  const [showAllRates, setShowAllRates] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">(() => getInitialTheme());

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ogxchange-theme", theme);
  }, [theme]);

  const refreshRates = useCallback(async () => {
    setIsRefreshing(true);

    try {
      const response = await fetch("/api/rates", { cache: "no-store" });
      const result: unknown = await response.json();

      if (!response.ok) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Unable to load current rates.";
        throw new Error(message);
      }

      if (!isMarketRatesResponse(result)) {
        throw new Error("The rate response was invalid. Please try again.");
      }

      setMarket(result);
      setSelectedSymbol((current) =>
        result.rates.some((rate) => rate.symbol === current)
          ? current
          : result.rates[0]?.symbol ?? "",
      );
      setError("");
    } catch (refreshError) {
      setMarket(null);
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : "Unable to load current rates.",
      );
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initialRefreshId = window.setTimeout(() => void refreshRates(), 0);
    const intervalId = window.setInterval(() => void refreshRates(), 60_000);
    return () => {
      window.clearTimeout(initialRefreshId);
      window.clearInterval(intervalId);
    };
  }, [refreshRates]);

  const filteredRates = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (market?.rates ?? []).filter(
      (rate) =>
        rate.name.toLowerCase().includes(query) ||
        rate.symbol.toLowerCase().includes(query),
    );
  }, [market, search]);
  const visibleRates =
    showAllRates || search.trim() ? filteredRates : filteredRates.slice(0, 5);
  const selectedRate = market?.rates.find(
    (rate) => rate.symbol === selectedSymbol,
  );
  const rateNgn =
    direction === "buy"
      ? selectedRate?.customerBuyRateNgn
      : selectedRate?.customerSellRateNgn;
  const feeBps =
    direction === "buy"
      ? selectedRate?.buyFeeBps
      : selectedRate?.sellFeeBps;
  const amountIsValid =
    isAmountInput(amount, direction) && parseDecimal(amount) > 0n;
  const quote =
    selectedRate &&
    rateNgn &&
    feeBps !== undefined &&
    amountIsValid &&
    (selectedRate.status === "live" || selectedRate.status === "manual")
      ? calculateQuote({ direction, amount, rateNgn, feeBps })
      : null;
  const calculatedResult =
    quote && selectedRate
      ? direction === "buy"
        ? formatCrypto(quote.cryptoAmount, selectedRate.symbol)
        : formatNaira(parseDecimal(quote.ngnAmount))
      : "";
  const resultValue = resultValueDraft ?? calculatedResult;
  const transactionNgn =
    quote ? parseDecimal(quote.grossNgn) : null;
  const outsideLimits =
    transactionNgn !== null &&
    selectedRate !== undefined &&
    !isWithinNgnLimits(
      decimalString(transactionNgn),
      selectedRate.minimumNgn,
      selectedRate.maximumNgn,
    );
  const rateLabel =
    selectedRate && rateNgn
      ? `${direction === "buy" ? "Customer-buy rate" : "Customer-sell rate"}: ${formatNaira(parseDecimal(rateNgn))} / ${selectedSymbol}`
      : selectedRate?.status === "paused"
        ? "Quotes paused by rate safety controls"
        : selectedRate?.status === "stale"
          ? "Rate is stale; waiting for a fresh update"
          : "Waiting for a connected market reference";
  const tradeMessage =
    quote && selectedRate && !outsideLimits
      ? direction === "sell"
        ? `Hello, I want to sell ${formatCrypto(quote.cryptoAmount, selectedSymbol)} at ${formatNaira(parseDecimal(quote.ngnAmount))}. Are you active?`
        : `Hello, I want to buy ${formatCrypto(quote.cryptoAmount, selectedSymbol)} for ${formatNaira(parseDecimal(amount))}. Are you active?`
      : null;
  const tradeUrl = tradeMessage
    ? `https://wa.me/2347036212091?text=${encodeURIComponent(tradeMessage)}`
    : null;

  function changeDirection(nextDirection: "buy" | "sell") {
    setDirection(nextDirection);
    setAmount(nextDirection === "buy" ? "50000" : "1");
    setResultValueDraft(null);
  }

  function updateResult(value: string) {
    setResultValueDraft(value);
    if (
      !selectedRate ||
      !rateNgn ||
      feeBps === undefined ||
      value === "" ||
      !isResultInput(value, direction)
    ) {
      return;
    }

    setAmount(
      calculateInputForQuote({
        direction,
        outputAmount: value,
        rateNgn,
        feeBps,
      }),
    );
  }

  return (
    <main className="rates-page" id="top">
      <header className="rates-header">
        <Link className="rates-brand" href="/" aria-label="Ogxchange home">
          <Image
            src="/ogxchange-logo.png"
            alt="Ogxchange"
            width={635}
            height={187}
            priority
            className="rates-brand-logo-light"
          />
          <Image
            src="/ogxchange-logo-dark.png"
            alt=""
            aria-hidden="true"
            width={635}
            height={187}
            className="rates-brand-logo-dark"
          />
        </Link>
        <nav className="rates-nav" aria-label="Main navigation">
          <a className="rates-nav-active" href="#rates">Rates</a>
          <a href="#converter">Convert</a>
        </nav>
        <div className="rates-header-actions">
          <Link className="rates-live-label" href="/admin">Admin</Link>
          <button
            type="button"
            className="theme-toggle"
            onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            aria-pressed={theme === "dark"}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <a className="rates-live-label" href="#contact">Contact Us</a>
        </div>
      </header>

      <section className="rates-hero">
        <div className="rates-hero-copy">
          <div className="rates-eyebrow">CRYPTO PRICES IN NGN</div>
          <h1>Crypto rates.<br /><span>Clear in naira.</span></h1>
          <p>Compare Ogxchange customer buy and sell rates from current approved market sources.</p>
        </div>
        <div className="rates-hero-side">
          <div className="rates-clock-mark" aria-hidden="true">₦</div>
          <span>One market.<br />Priced in naira.</span>
        </div>
      </section>

      <section className="converter-panel" id="converter" aria-labelledby="converter-title">
        <div className="converter-intro">
          <span className="panel-kicker">QUICK QUOTE</span>
          <h2 id="converter-title">What’s it worth?</h2>
          <p>Indicative only; no order, payment, custody, or transfer is created here.</p>
        </div>
        <div className="converter-workspace">
          <div className="converter-asset-picker">
            <label htmlFor="converter-asset">Crypto asset</label>
            <div className="converter-asset-field">
              <select
                id="converter-asset"
                value={selectedSymbol}
                onChange={(event) => {
                  setResultValueDraft(null);
                  setSelectedSymbol(event.target.value);
                }}
                disabled={!market?.rates.length}
              >
                {market?.rates.map((asset) => (
                  <option value={asset.symbol} key={asset.symbol}>
                    {asset.symbol} · {asset.name}
                  </option>
                ))}
              </select>
              <span className="converter-select-chevron" aria-hidden="true">⌄</span>
            </div>
          </div>
          <div className="quote-direction-tabs" role="group" aria-label="Quote direction">
            <button type="button" aria-pressed={direction === "buy"} className={direction === "buy" ? "is-active" : ""} onClick={() => changeDirection("buy")}>Buy crypto</button>
            <button type="button" aria-pressed={direction === "sell"} className={direction === "sell" ? "is-active" : ""} onClick={() => changeDirection("sell")}>Sell crypto</button>
          </div>
          <div className="converter-controls">
            <label className="converter-input">
              <span>{direction === "buy" ? "You pay" : "You send"}</span>
              <div className="converter-field">
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => {
                    setResultValueDraft(null);
                    setAmount(event.target.value);
                  }}
                  aria-label={direction === "buy" ? "Naira amount to spend" : `Crypto amount to sell`}
                />
                <span className="converter-currency">{direction === "buy" ? "₦ NGN" : selectedSymbol}</span>
              </div>
            </label>
            <span className="quote-swap-marker" aria-hidden="true">→</span>
            <div className="converter-result" aria-live="polite">
              <span>{direction === "buy" ? "You receive" : "Estimated payout"}</span>
              <div className={`converter-editable-value${direction === "sell" ? " is-naira" : ""}`}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={resultValue}
                  placeholder="—"
                  disabled={!quote}
                  onChange={(event) => updateResult(event.currentTarget.value)}
                  onBlur={() => setResultValueDraft(null)}
                  aria-label={direction === "buy" ? `Crypto amount in ${selectedSymbol}` : "Naira payout"}
                />
                <span>{direction === "buy" ? selectedSymbol : "₦"}</span>
              </div>
              <small>{rateLabel}</small>
              {quote && (
                <small>
                  Fee: {formatNaira(parseDecimal(quote.feeNgn))} · Limits:{" "}
                  {formatNaira(parseDecimal(selectedRate!.minimumNgn))}
                  {selectedRate!.maximumNgn
                    ? ` – ${formatNaira(parseDecimal(selectedRate!.maximumNgn))}`
                    : " and above"}
                </small>
              )}
              {outsideLimits && <small className="quote-warning">Amount is outside this asset’s transaction limits.</small>}
              {tradeUrl ? (
                <a className="converter-trade-button" href={tradeUrl} target="_blank" rel="noopener noreferrer">
                  Contact to {direction} {selectedSymbol}
                </a>
              ) : (
                <button className="converter-trade-button" type="button" disabled>
                  {selectedRate?.status === "paused" ? "Quotes paused" : "Quote unavailable"}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="market-panel" id="rates" aria-labelledby="market-title">
        <div className="market-panel-header">
          <div>
            <span className="panel-kicker">SUPPORTED ASSETS</span>
            <h2 id="market-title">Customer rates</h2>
          </div>
          <div className="market-actions">
            <label className="market-search">
              <span className="search-icon" aria-hidden="true">⌕</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search assets"
                aria-label="Search supported assets"
              />
            </label>
            <button className="refresh-button" type="button" onClick={() => void refreshRates()} disabled={isRefreshing}>
              <span aria-hidden="true" className={isRefreshing ? "refresh-icon spinning" : "refresh-icon"}>↻</span>
              {isRefreshing ? "Updating" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="market-status" aria-live="polite">
          <span className={`status-dot ${market?.rates.some((rate) => rate.status === "live") ? "status-live" : ""}`} />
          {error ? (
            <span>{error}</span>
          ) : isLoading ? (
            <span>Checking approved market rates…</span>
          ) : market?.warning ? (
            <span>{market.warning}</span>
          ) : (
            <span>
              Rates update automatically
              {market?.updatedAt && <> · Checked {new Date(market.updatedAt).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}</>}
            </span>
          )}
        </div>

        <div className="market-table" role="table" aria-label="Ogxchange customer rates in Nigerian naira">
          <div className="market-table-head" role="row">
            <span role="columnheader">Asset</span>
            <span role="columnheader">Customer buys</span>
            <span role="columnheader">Customer sells</span>
            <span role="columnheader">Convert</span>
          </div>
          {visibleRates.map((rate) => (
            <div className="market-table-row" role="row" key={rate.symbol}>
              <div className="market-asset" role="cell">
                <span className={`market-coin coin-${rate.tone}`}>{rate.mark}</span>
                <span>
                  <strong>{rate.name}</strong>
                  <small>{rate.symbol} · {rate.status}</small>
                  {rate.change24h !== null && (
                    <small className={parseDecimal(rate.change24h) < 0n ? "change-down" : "change-up"}>
                      24h {parseDecimal(rate.change24h) > 0n ? "+" : ""}{decimalString(parseDecimal(rate.change24h), 2)}%
                    </small>
                  )}
                </span>
              </div>
              <strong className="market-price" role="cell">
                <span className="market-price-buy">
                {rate.customerBuyRateNgn ? formatNaira(parseDecimal(rate.customerBuyRateNgn)) : "Unavailable"}
                </span>
                <small>per {rate.symbol}</small>
              </strong>
              <strong className="market-price market-price-sell" role="cell">
                {rate.customerSellRateNgn ? formatNaira(parseDecimal(rate.customerSellRateNgn)) : "Unavailable"}
                <small>per {rate.symbol}</small>
              </strong>
              <button
                className="table-convert-button"
                type="button"
                onClick={() => {
                  setSelectedSymbol(rate.symbol);
                  document.getElementById("converter")?.scrollIntoView({ behavior: "smooth" });
                }}
                aria-label={`Get a quote for ${rate.symbol}`}
              >
                Quote
              </button>
            </div>
          ))}
          {!isLoading && filteredRates.length === 0 && (
            <div className="market-empty">
              {market ? "No supported assets match your search." : "Rates could not be loaded."}
            </div>
          )}
          {isLoading && !market && <div className="market-empty">Loading supported asset rates…</div>}
        </div>
        {!search.trim() && filteredRates.length > 5 && (
          <button
            className="market-see-more"
            type="button"
            onClick={() => setShowAllRates((showAll) => !showAll)}
            aria-expanded={showAllRates}
          >
            {showAllRates ? "See less" : "See more"}
          </button>
        )}
        <p className="market-disclaimer">
          Prices are indicative and depend on connected market sources. Quotes pause automatically when data is missing, stale, or outside configured movement limits. No trades, deposits, or payouts are available on this page.
        </p>
      </section>

      <section className="contact-panel" id="contact" aria-labelledby="contact-title">
        <div className="contact-intro">
          <span className="panel-kicker">TRADE WITH US</span>
          <h2 id="contact-title">Questions about a quote?</h2>
          <p>Contact Ogxchange to discuss an indicative rate. No transaction is created by this website.</p>
        </div>
        <div className="contact-details">
          <div className="contact-detail">
            <span className="contact-icon" aria-hidden="true">◉</span>
            <a href="https://wa.me/2347036212091" target="_blank" rel="noopener noreferrer">
              <div><small>WHATSAPP</small><strong>Chat With Us</strong></div>
            </a>
          </div>
          <div className="contact-detail">
            <span className="contact-icon" aria-hidden="true">⌕</span>
            <a href="tel:+2347036212091"><div><small>CALL US</small><strong>+2347036212091</strong></div></a>
          </div>
          <div className="contact-detail">
            <span className="contact-icon" aria-hidden="true">◎</span>
            <a href="https://www.instagram.com/ogx_change" target="_blank" rel="noopener noreferrer">
              <div><small>INSTAGRAM</small><strong>Visit Our Page</strong></div>
            </a>
          </div>
        </div>
      </section>

      <footer className="rates-footer">
        <span>© 2026 Ogxchange</span>
        <div className="rates-footer-links">
          <Link href="/privacy-policy">Privacy Policy</Link>
          <Link href="/admin">Rate management</Link>
          <span>Market data · Indicative only</span>
        </div>
      </footer>
      <a className="back-to-top" href="#top" aria-label="Back to top" title="Back to top">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 19V5m-6 6 6-6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    </main>
  );
}
