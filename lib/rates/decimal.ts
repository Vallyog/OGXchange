const DECIMAL_SCALE = 12;
const SCALE = 10n ** BigInt(DECIMAL_SCALE);

function roundedDivide(numerator: bigint, denominator: bigint) {
  if (denominator === 0n) {
    throw new Error("Cannot divide by zero");
  }

  const sign = numerator < 0n !== denominator < 0n ? -1n : 1n;
  const absoluteNumerator = numerator < 0n ? -numerator : numerator;
  const absoluteDenominator = denominator < 0n ? -denominator : denominator;
  const quotient = absoluteNumerator / absoluteDenominator;
  const remainder = absoluteNumerator % absoluteDenominator;

  return sign * (quotient + (remainder * 2n >= absoluteDenominator ? 1n : 0n));
}

export function parseDecimal(value: string | number) {
  const input = typeof value === "number" ? String(value) : value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(input);

  if (!match) {
    throw new Error("Invalid decimal value");
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const fraction = match[3] ?? "";
  const exponent = Number(match[4] ?? "0");

  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
    throw new Error("Decimal exponent is out of range");
  }

  const digits = BigInt(`${match[2]}${fraction}`);
  const decimalPlaces = fraction.length - exponent;
  const adjustment = DECIMAL_SCALE - decimalPlaces;
  const scaled =
    adjustment >= 0
      ? digits * 10n ** BigInt(adjustment)
      : roundedDivide(digits, 10n ** BigInt(-adjustment));

  return sign * scaled;
}

export function decimalString(value: bigint, fractionDigits = DECIMAL_SCALE) {
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > DECIMAL_SCALE) {
    throw new Error("Decimal precision is out of range");
  }

  const rounded =
    fractionDigits === DECIMAL_SCALE
      ? value
      : roundedDivide(value, 10n ** BigInt(DECIMAL_SCALE - fractionDigits)) *
        10n ** BigInt(DECIMAL_SCALE - fractionDigits);
  const sign = rounded < 0n ? "-" : "";
  const absolute = rounded < 0n ? -rounded : rounded;
  const whole = absolute / SCALE;
  const fraction = (absolute % SCALE)
    .toString()
    .padStart(DECIMAL_SCALE, "0")
    .slice(0, fractionDigits)
    .replace(/0+$/, "");

  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function multiplyDecimal(left: bigint, right: bigint) {
  return roundedDivide(left * right, SCALE);
}

export function divideDecimal(dividend: bigint, divisor: bigint) {
  return roundedDivide(dividend * SCALE, divisor);
}

export function amountAtBasisPoints(amount: bigint, basisPoints: number) {
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new Error("Basis points must be a non-negative integer");
  }

  return roundedDivide(amount * BigInt(basisPoints), 10_000n);
}

export function formatNaira(value: bigint) {
  const rounded = roundedDivide(value, 10n ** BigInt(DECIMAL_SCALE - 2));
  const sign = rounded < 0n ? "-" : "";
  const absolute = rounded < 0n ? -rounded : rounded;
  const whole = absolute / 100n;
  const cents = (absolute % 100n).toString().padStart(2, "0");

  return `₦${sign}${new Intl.NumberFormat("en-NG").format(whole)}.${cents}`;
}

export function calculateCustomerRates(input: {
  marketRateNgn: string;
  buyFixedMarginNgn: string;
  buyMarginBps: number;
  sellFixedMarginNgn: string;
  sellMarginBps: number;
}) {
  const marketRate = parseDecimal(input.marketRateNgn);
  const buyMargin =
    parseDecimal(input.buyFixedMarginNgn) +
    amountAtBasisPoints(marketRate, input.buyMarginBps);
  const sellMargin =
    parseDecimal(input.sellFixedMarginNgn) +
    amountAtBasisPoints(marketRate, input.sellMarginBps);
  const customerBuyRate = marketRate + buyMargin;
  const customerSellRate = marketRate - sellMargin;

  if (customerSellRate <= 0n) {
    throw new Error("Sell margins must be lower than the market reference rate");
  }

  return {
    customerBuyRateNgn: decimalString(customerBuyRate, 8),
    customerSellRateNgn: decimalString(customerSellRate, 8),
  };
}

export function calculateQuote(input: {
  direction: "buy" | "sell";
  amount: string;
  rateNgn: string;
  feeBps: number;
}) {
  const rawAmount = parseDecimal(input.amount);
  const rate = parseDecimal(input.rateNgn);

  if (rawAmount <= 0n || rate <= 0n) {
    throw new Error("Amount and rate must be greater than zero");
  }

  if (!Number.isInteger(input.feeBps) || input.feeBps < 0 || input.feeBps > 10_000) {
    throw new Error("Fee basis points are out of range");
  }

  if (input.direction === "buy") {
    const amount = parseDecimal(decimalString(rawAmount, 2));
    const feeNgn = parseDecimal(
      decimalString(amountAtBasisPoints(amount, input.feeBps), 2),
    );
    const netNgn = amount - feeNgn;

    return {
      cryptoAmount: decimalString(divideDecimal(netNgn, rate), 8),
      feeNgn: decimalString(feeNgn, 2),
      ngnAmount: decimalString(amount, 2),
      grossNgn: decimalString(amount, 2),
    };
  }

  const amount = parseDecimal(decimalString(rawAmount, 8));
  const grossNgn = parseDecimal(
    decimalString(multiplyDecimal(amount, rate), 2),
  );
  const feeNgn = parseDecimal(
    decimalString(amountAtBasisPoints(grossNgn, input.feeBps), 2),
  );

  return {
    cryptoAmount: decimalString(amount, 8),
    feeNgn: decimalString(feeNgn, 2),
    ngnAmount: decimalString(grossNgn - feeNgn, 2),
    grossNgn: decimalString(grossNgn, 2),
  };
}

export function calculateInputForQuote(input: {
  direction: "buy" | "sell";
  outputAmount: string;
  rateNgn: string;
  feeBps: number;
}) {
  const outputAmount = parseDecimal(input.outputAmount);
  const rate = parseDecimal(input.rateNgn);
  if (outputAmount < 0n || rate <= 0n) {
    throw new Error("Output amount and rate are invalid");
  }
  if (!Number.isInteger(input.feeBps) || input.feeBps < 0 || input.feeBps > 10_000) {
    throw new Error("Fee basis points are out of range");
  }

  const netFactor = SCALE - amountAtBasisPoints(SCALE, input.feeBps);
  if (netFactor <= 0n) {
    throw new Error("Fee leaves no amount available for conversion");
  }

  if (input.direction === "buy") {
    const grossNgn = divideDecimal(multiplyDecimal(outputAmount, rate), netFactor);
    return decimalString(grossNgn, 2);
  }

  const grossNgn = divideDecimal(outputAmount, netFactor);
  return decimalString(divideDecimal(grossNgn, rate), 12);
}

export function medianDecimal(values: bigint[]) {
  if (values.length === 0) {
    throw new Error("Cannot calculate a median from an empty list");
  }

  const sorted = [...values].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? sorted[middle]
    : roundedDivide(sorted[middle - 1] + sorted[middle], 2n);
}
