import { describe, expect, it } from "vitest";
import {
  calculateCustomerRates,
  calculateInputForQuote,
  calculateQuote,
  decimalString,
  formatNaira,
  parseDecimal,
} from "../lib/rates/decimal";
import {
  aggregateP2PPrices,
  isRateFresh,
  isWithinNgnLimits,
  marketMovementExceeded,
  resolveCustomerRates,
  selectP2PReference,
} from "../lib/rates/engine";
import {
  parseCoinGeckoSpotData,
  parseCoinGeckoSpotPrices,
} from "../lib/rates/providers";
import { isActiveAdminProfile } from "../lib/admin/permissions";

describe("decimal-safe rate calculations", () => {
  it("calculates configured customer-buy and customer-sell margins", () => {
    expect(
      calculateCustomerRates({
        marketRateNgn: "1500",
        buyFixedMarginNgn: "10",
        buyMarginBps: 290,
        sellFixedMarginNgn: "15",
        sellMarginBps: 286,
      }),
    ).toEqual({
      customerBuyRateNgn: "1553.5",
      customerSellRateNgn: "1442.1",
    });
  });

  it("rejects a customer-sell margin that consumes the reference rate", () => {
    expect(() =>
      calculateCustomerRates({
        marketRateNgn: "100",
        buyFixedMarginNgn: "0",
        buyMarginBps: 0,
        sellFixedMarginNgn: "100",
        sellMarginBps: 0,
      }),
    ).toThrow("Sell margins must be lower than the market reference rate");
  });

  it("uses manual customer rates only when automatic calculation is disabled", () => {
    expect(
      resolveCustomerRates({
        automaticRatesEnabled: false,
        marketReferenceRateNgn: null,
        customerBuyFixedMarginNgn: "0",
        customerBuyMarginBps: 0,
        customerSellFixedMarginNgn: "0",
        customerSellMarginBps: 0,
        manualCustomerBuyRateNgn: "1550.25",
        manualCustomerSellRateNgn: "1480.75",
        paused: false,
      }),
    ).toEqual({
      customerBuyRateNgn: "1550.25",
      customerSellRateNgn: "1480.75",
      status: "manual",
    });
  });

  it("calculates buy and sell quotes with fees", () => {
    expect(
      calculateQuote({
        direction: "buy",
        amount: "10000",
        rateNgn: "1000",
        feeBps: 100,
      }),
    ).toEqual({
      cryptoAmount: "9.9",
      feeNgn: "100",
      ngnAmount: "10000",
      grossNgn: "10000",
    });
    expect(
      calculateQuote({
        direction: "sell",
        amount: "1",
        rateNgn: "1500",
        feeBps: 100,
      }),
    ).toEqual({
      cryptoAmount: "1",
      feeNgn: "15",
      ngnAmount: "1485",
      grossNgn: "1500",
    });
  });

  it("rounds NGN quotes to cents before calculating fees and payout", () => {
    expect(
      calculateQuote({
        direction: "sell",
        amount: "0.001",
        rateNgn: "1005",
        feeBps: 100,
      }),
    ).toEqual({
      cryptoAmount: "0.001",
      feeNgn: "0.01",
      ngnAmount: "1",
      grossNgn: "1.01",
    });
    expect(
      calculateQuote({
        direction: "buy",
        amount: "1.005",
        rateNgn: "1000",
        feeBps: 100,
      }),
    ).toEqual({
      cryptoAmount: "0.001",
      feeNgn: "0.01",
      ngnAmount: "1.01",
      grossNgn: "1.01",
    });
  });

  it("reverses quoted amounts without floating-point money math", () => {
    expect(
      calculateInputForQuote({
        direction: "buy",
        outputAmount: "9.9",
        rateNgn: "1000",
        feeBps: 100,
      }),
    ).toBe("10000");
    expect(
      calculateInputForQuote({
        direction: "sell",
        outputAmount: "1485",
        rateNgn: "1500",
        feeBps: 100,
      }),
    ).toBe("1");
  });

  it("parses exponent values and rounds to supported decimal precision", () => {
    expect(decimalString(parseDecimal("1.23456789012345"), 12)).toBe(
      "1.234567890123",
    );
    expect(decimalString(parseDecimal("1.5e3"), 2)).toBe("1500");
    expect(formatNaira(parseDecimal("1250000.5"))).toBe("₦1,250,000.50");
    expect(() => parseDecimal("not-a-price")).toThrow("Invalid decimal value");
  });
});

describe("administrator access", () => {
  it("allows only an active admin profile", () => {
    expect(isActiveAdminProfile({ role: "admin", status: "active" })).toBe(true);
    expect(isActiveAdminProfile({ role: "admin", status: "restricted" })).toBe(false);
    expect(isActiveAdminProfile({ role: "support", status: "active" })).toBe(false);
    expect(isActiveAdminProfile(null)).toBe(false);
  });
});

describe("market data validation", () => {
  it("uses qualifying P2P listing medians and rejects low-liquidity outliers", () => {
    const result = aggregateP2PPrices(
      [
        { provider: "bybit", priceNgn: "1500", availableNgn: "200000", minimumOrderNgn: "5000" },
        { provider: "bybit", priceNgn: "1501", availableNgn: "250000", minimumOrderNgn: "5000" },
        { provider: "bitget", priceNgn: "1502", availableNgn: "300000", minimumOrderNgn: "5000" },
        { provider: "okx", priceNgn: "4000", availableNgn: "250000", minimumOrderNgn: "5000" },
        { provider: "okx", priceNgn: "1499", availableNgn: "100", minimumOrderNgn: "5000" },
      ],
      { minimumLiquidityNgn: "100000", minimumListings: 3 },
    );

    expect(result).toEqual({
      priceNgn: "1501",
      providerCount: 2,
      listingCount: 3,
    });
  });

  it("does not produce a reference from too few valid listings", () => {
    expect(
      aggregateP2PPrices(
        [
          { provider: "bybit", priceNgn: "1500", availableNgn: "200000", minimumOrderNgn: "5000" },
          { provider: "bybit", priceNgn: "1501", availableNgn: "250000", minimumOrderNgn: "5000" },
        ],
        { minimumLiquidityNgn: "100000", minimumListings: 3 },
      ),
    ).toBeNull();
    expect(
      aggregateP2PPrices([], { minimumLiquidityNgn: "100000" }),
    ).toBeNull();
  });

  it("uses configured provider priority and falls back when a source has too few listings", () => {
    const listing = (provider: string, priceNgn: string) => ({
      provider,
      priceNgn,
      availableNgn: "200000",
      minimumOrderNgn: "5000",
    });
    const result = selectP2PReference(
      [
        {
          provider: "bybit",
          listings: [listing("bybit", "1500"), listing("bybit", "1501")],
        },
        {
          provider: "bitget",
          listings: [
            listing("bitget", "1510"),
            listing("bitget", "1511"),
            listing("bitget", "1512"),
          ],
        },
      ],
      { minimumLiquidityNgn: "100000", minimumListings: 3 },
    );

    expect(result?.providers).toEqual(["bitget"]);
    expect(result?.priceNgn).toBe("1511");
  });

  it("pauses rates only when configured movement is exceeded", () => {
    expect(marketMovementExceeded("1000", "1100", 1000)).toBe(false);
    expect(marketMovementExceeded("1000", "1101", 1000)).toBe(true);
    expect(marketMovementExceeded("1000", "900", 1000)).toBe(false);
  });

  it("rejects missing, invalid, future, or stale timestamps", () => {
    const now = Date.parse("2026-11-22T12:00:00Z");
    expect(isRateFresh("2026-11-22T11:59:00Z", now, 120)).toBe(true);
    expect(isRateFresh("2026-11-22T11:50:00Z", now, 120)).toBe(false);
    expect(isRateFresh(null, now, 120)).toBe(false);
    expect(isRateFresh("not-a-time", now, 120)).toBe(false);
    expect(isRateFresh("2026-11-22T12:01:00Z", now, 120)).toBe(false);
  });

  it("enforces inclusive NGN transaction limits", () => {
    expect(isWithinNgnLimits("500", "500", "2000")).toBe(true);
    expect(isWithinNgnLimits("2000", "500", "2000")).toBe(true);
    expect(isWithinNgnLimits("499.99", "500", "2000")).toBe(false);
    expect(isWithinNgnLimits("2000.01", "500", "2000")).toBe(false);
    expect(isWithinNgnLimits("500000", "500", null)).toBe(true);
  });

  it("rejects malformed spot-provider responses and filters invalid prices", () => {
    expect(
      parseCoinGeckoSpotData({
        bitcoin: { usdt: 62000 },
        ether: { usdt: 2000, usdt_24h_change: -1.25 },
      }),
    ).toEqual({
      prices: { bitcoin: "62000", ether: "2000" },
      change24h: { ether: "-1.25" },
    });
    expect(
      parseCoinGeckoSpotPrices({
        bitcoin: { usdt: 62000 },
        ether: { usdt: 2000, usdt_24h_change: -1.25 },
        tether: { usdt: "1.001" },
        broken: { usdt: 0 },
        missing: { usd: 1 },
      }),
    ).toEqual({ bitcoin: "62000", ether: "2000", tether: "1.001" });
    expect(() => parseCoinGeckoSpotPrices(null)).toThrow(
      "CoinGecko returned an invalid response",
    );
  });
});
