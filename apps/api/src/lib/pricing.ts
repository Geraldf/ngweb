import type { Pricing, PricingPeriodKey } from "../types.js";

/** Pricing periods in display order (season year starting in April). Month is 0-based. */
export const PRICING_PERIODS: { key: PricingPeriodKey; label: string; matches: (month: number, day: number) => boolean }[] = [
  { key: "april", label: "April", matches: (m) => m === 3 },
  { key: "mayEarly", label: "May 1–15", matches: (m, d) => m === 4 && d <= 15 },
  { key: "mayLate", label: "May 16–31", matches: (m, d) => m === 4 && d > 15 },
  { key: "june", label: "June", matches: (m) => m === 5 },
  { key: "july", label: "July", matches: (m) => m === 6 },
  { key: "august", label: "August", matches: (m) => m === 7 },
  { key: "septemberEarly", label: "September 1–15", matches: (m, d) => m === 8 && d <= 15 },
  { key: "septemberLate", label: "September 16–30", matches: (m, d) => m === 8 && d > 15 },
  { key: "october", label: "October", matches: (m) => m === 9 },
  { key: "offSeason", label: "November–March", matches: (m) => m >= 10 || m <= 2 },
];

export const DEFAULT_PRICING: Pricing = {
  april: 120,
  mayEarly: 150,
  mayLate: 180,
  june: 230,
  july: 260,
  august: 275,
  septemberEarly: 260,
  septemberLate: 230,
  october: 180,
  offSeason: 90,
};

const validRate = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 10_000;

/** Merges stored pricing with defaults; legacy three-season files fall back to the defaults. */
export function normalizePricing(stored: unknown): Pricing {
  const source = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const pricing = { ...DEFAULT_PRICING };
  for (const { key } of PRICING_PERIODS) if (validRate(source[key])) pricing[key] = source[key] as number;
  return pricing;
}

/** Strict parse of a request body: every period must be present and valid. */
export function parsePricing(body: Record<string, unknown>): Pricing | undefined {
  const pricing = {} as Pricing;
  for (const { key } of PRICING_PERIODS) {
    const rate = Number(body[key]);
    if (!validRate(rate)) return undefined;
    pricing[key] = rate;
  }
  return pricing;
}
