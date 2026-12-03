export type MarketRate = {
  symbol: string;
  name: string;
  mark: string;
  tone: string;
  marketReferenceRateNgn: string | null;
  change24h: string | null;
  customerBuyRateNgn: string | null;
  customerSellRateNgn: string | null;
  minimumNgn: string;
  maximumNgn: string | null;
  buyFeeBps: number;
  sellFeeBps: number;
  status: "live" | "manual" | "unavailable" | "stale" | "paused";
  source: string | null;
  updatedAt: string | null;
};

export type MarketRatesResponse = {
  rates: MarketRate[];
  updatedAt: string;
  warning: string | null;
};
