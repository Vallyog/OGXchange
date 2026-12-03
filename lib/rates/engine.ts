import {
  calculateCustomerRates,
  decimalString,
  medianDecimal,
  parseDecimal,
} from "./decimal";

export type P2PListing = {
  provider: string;
  priceNgn: string;
  availableNgn: string;
  minimumOrderNgn: string;
};

export function resolveCustomerRates(input: {
  automaticRatesEnabled: boolean;
  marketReferenceRateNgn: string | null;
  customerBuyFixedMarginNgn: string;
  customerBuyMarginBps: number;
  customerSellFixedMarginNgn: string;
  customerSellMarginBps: number;
  manualCustomerBuyRateNgn: string | null;
  manualCustomerSellRateNgn: string | null;
  paused: boolean;
}) {
  if (!input.automaticRatesEnabled) {
    if (
      !input.manualCustomerBuyRateNgn ||
      !input.manualCustomerSellRateNgn ||
      parseDecimal(input.manualCustomerBuyRateNgn) <= 0n ||
      parseDecimal(input.manualCustomerSellRateNgn) <= 0n
    ) {
      return {
        customerBuyRateNgn: null,
        customerSellRateNgn: null,
        status: "unavailable" as const,
      };
    }

    return {
      customerBuyRateNgn: decimalString(
        parseDecimal(input.manualCustomerBuyRateNgn),
        8,
      ),
      customerSellRateNgn: decimalString(
        parseDecimal(input.manualCustomerSellRateNgn),
        8,
      ),
      status: input.paused ? "paused" as const : "manual" as const,
    };
  }

  if (!input.marketReferenceRateNgn) {
    return {
      customerBuyRateNgn: null,
      customerSellRateNgn: null,
      status: "unavailable" as const,
    };
  }

  const calculated = calculateCustomerRates({
    marketRateNgn: input.marketReferenceRateNgn,
    buyFixedMarginNgn: input.customerBuyFixedMarginNgn,
    buyMarginBps: input.customerBuyMarginBps,
    sellFixedMarginNgn: input.customerSellFixedMarginNgn,
    sellMarginBps: input.customerSellMarginBps,
  });

  return {
    ...calculated,
    status: input.paused ? "paused" as const : "live" as const,
  };
}

export function aggregateP2PPrices(
  listings: P2PListing[],
  options: { minimumLiquidityNgn: string; minimumListings?: number; outlierBps?: number },
) {
  const minimumLiquidity = parseDecimal(options.minimumLiquidityNgn);
  const eligible = listings.flatMap((listing) => {
    try {
      const price = parseDecimal(listing.priceNgn);
      const available = parseDecimal(listing.availableNgn);
      const minimumOrder = parseDecimal(listing.minimumOrderNgn);

      return price > 0n && available >= minimumLiquidity && available >= minimumOrder
        ? [{ ...listing, price }]
        : [];
    } catch {
      return [];
    }
  });
  const minimumListings = options.minimumListings ?? 3;

  if (eligible.length < minimumListings) {
    return null;
  }

  const initialMedian = medianDecimal(eligible.map((listing) => listing.price));
  const outlierBps = options.outlierBps ?? 1_000;
  const accepted = eligible.filter((listing) => {
    const difference =
      listing.price > initialMedian
        ? listing.price - initialMedian
        : initialMedian - listing.price;
    return difference * 10_000n <= initialMedian * BigInt(outlierBps);
  });

  if (accepted.length < minimumListings) {
    return null;
  }

  return {
    priceNgn: decimalString(medianDecimal(accepted.map((listing) => listing.price)), 8),
    providerCount: new Set(accepted.map((listing) => listing.provider)).size,
    listingCount: accepted.length,
  };
}

export function selectP2PReference(
  results: Array<{ provider: string; listings: P2PListing[] }>,
  options: { minimumLiquidityNgn: string; minimumListings: number },
) {
  for (const result of results) {
    const candidate = aggregateP2PPrices(result.listings, options);
    if (candidate) {
      return { ...candidate, providers: [result.provider] };
    }
  }

  const combined = aggregateP2PPrices(
    results.flatMap((result) => result.listings),
    options,
  );
  return combined
    ? {
        ...combined,
        providers: results
          .filter((result) => result.listings.length > 0)
          .map((result) => result.provider),
      }
    : null;
}

export function marketMovementExceeded(
  previousRateNgn: string,
  nextRateNgn: string,
  maximumMovementBps: number,
) {
  const previous = parseDecimal(previousRateNgn);
  const next = parseDecimal(nextRateNgn);

  if (previous <= 0n || next <= 0n || maximumMovementBps < 0) {
    throw new Error("Invalid market movement input");
  }

  const difference = previous > next ? previous - next : next - previous;
  return difference * 10_000n > previous * BigInt(maximumMovementBps);
}

export function isRateFresh(
  updatedAt: string | null,
  now: number,
  maximumAgeSeconds: number,
) {
  if (!updatedAt || !Number.isFinite(now) || maximumAgeSeconds <= 0) {
    return false;
  }

  const timestamp = Date.parse(updatedAt);
  return Number.isFinite(timestamp) && now >= timestamp &&
    now - timestamp <= maximumAgeSeconds * 1000;
}

export function isWithinNgnLimits(
  amountNgn: string,
  minimumNgn: string,
  maximumNgn: string | null,
) {
  const amount = parseDecimal(amountNgn);
  return amount >= parseDecimal(minimumNgn) &&
    (maximumNgn === null || amount <= parseDecimal(maximumNgn));
}
