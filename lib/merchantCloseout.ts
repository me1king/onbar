const KENYA_OFFSET_MS = 3 * 60 * 60 * 1000;

export function todayInKenya() {
  return new Date(Date.now() + KENYA_OFFSET_MS).toISOString().slice(0, 10);
}

export function addKenyaCalendarDays(date: string, days: number) {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function kenyaDateFromTimestamp(value: string) {
  return new Date(new Date(value).getTime() + KENYA_OFFSET_MS).toISOString().slice(0, 10);
}

export function kenyaDayBounds(date: string) {
  return {
    startAt: `${date}T00:00:00+03:00`,
    endAt: `${addKenyaCalendarDays(date, 1)}T00:00:00+03:00`
  };
}

export function roundCloseoutMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isValidCloseoutAmount(value: number) {
  return Number.isFinite(value)
    && value >= 0
    && value <= 100_000_000
    && Math.abs(value * 100 - Math.round(value * 100)) <= 1e-8;
}

export function calculateCollectionGap(deliveredItemValue: number, refunds: number, cash: number, mpesa: number) {
  return roundCloseoutMoney(deliveredItemValue - refunds - cash - mpesa);
}
