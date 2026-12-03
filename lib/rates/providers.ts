import type { P2PListing } from "./engine";

export type P2PProviderName = "bybit" | "bitget" | "okx";

export type ProviderHealth = {
  provider: string;
  status: "healthy" | "disconnected" | "disabled" | "error";
  message: string;
};

export type MarketProviderAdapter = {
  name: P2PProviderName;
  fetchNgnListings(symbol: string): Promise<P2PListing[]>;
};

export type SpotMarketProvider = {
  fetchAssetUsdtPrices(coinIds: string[]): Promise<{
    prices: Record<string, string>;
    change24h: Record<string, string>;
  }>;
};

const p2pProviders: MarketProviderAdapter[] = [
  {
    name: "bybit",
    async fetchNgnListings() {
      throw new Error(
        "Bybit P2P adapter is not connected; configure an authorized provider integration before enabling live rates.",
      );
    },
  },
  {
    name: "bitget",
    async fetchNgnListings() {
      throw new Error(
        "Bitget P2P adapter is not connected; configure an authorized provider integration before enabling live rates.",
      );
    },
  },
  {
    name: "okx",
    async fetchNgnListings() {
      throw new Error(
        "OKX P2P adapter is not connected; configure an authorized provider integration before enabling live rates.",
      );
    },
  },
];

export function getP2PProviderAdapters() {
  return p2pProviders;
}

export function parseCoinGeckoSpotData(payload: unknown) {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("CoinGecko returned an invalid response");
  }

  const prices: Record<string, string> = {};
  const change24h: Record<string, string> = {};
  for (const [coinId, quote] of Object.entries(payload)) {
    if (typeof quote !== "object" || quote === null || !("usdt" in quote)) {
      continue;
    }

    const price = quote.usdt;
    if (
      (typeof price === "number" && Number.isFinite(price) && price > 0) ||
      (typeof price === "string" && /^\d+(\.\d+)?$/.test(price) && Number(price) > 0)
    ) {
      prices[coinId] = String(price);
    }

    if ("usdt_24h_change" in quote) {
      const change = quote.usdt_24h_change;
      if (
        (typeof change === "number" && Number.isFinite(change)) ||
        (typeof change === "string" && /^-?\d+(\.\d+)?$/.test(change))
      ) {
        change24h[coinId] = String(change);
      }
    }
  }

  return { prices, change24h };
}

export function parseCoinGeckoSpotPrices(payload: unknown) {
  return parseCoinGeckoSpotData(payload).prices;
}

export const coinGeckoSpotProvider: SpotMarketProvider = {
  async fetchAssetUsdtPrices(coinIds) {
    if (coinIds.length === 0) {
      return { prices: {}, change24h: {} };
    }

    const url = new URL("https://api.coingecko.com/api/v3/simple/price");
    url.searchParams.set("ids", [...new Set(coinIds)].join(","));
    url.searchParams.set("vs_currencies", "usdt");
    url.searchParams.set("include_24hr_change", "true");

    const headers = new Headers({ accept: "application/json" });
    if (process.env.COINGECKO_API_KEY) {
      headers.set("x-cg-demo-api-key", process.env.COINGECKO_API_KEY);
    }

    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`CoinGecko returned ${response.status}`);
    }

    return parseCoinGeckoSpotData(await response.json());
  },
};

export async function inspectP2PProvider(
  provider: P2PProviderName,
  enabled: boolean,
  symbol = "USDT",
): Promise<{ listings: P2PListing[]; health: ProviderHealth }> {
  if (!enabled) {
    return {
      listings: [],
      health: { provider, status: "disabled", message: "Disabled by admin" },
    };
  }

  const adapter = p2pProviders.find((candidate) => candidate.name === provider);
  if (!adapter) {
    return {
      listings: [],
      health: { provider, status: "error", message: "No provider adapter is registered" },
    };
  }

  try {
    return {
      listings: await adapter.fetchNgnListings(symbol),
      health: { provider, status: "healthy", message: "Connected" },
    };
  } catch (error) {
    return {
      listings: [],
      health: {
        provider,
        status: "disconnected",
        message: error instanceof Error ? error.message : "Provider adapter is unavailable",
      },
    };
  }
}
