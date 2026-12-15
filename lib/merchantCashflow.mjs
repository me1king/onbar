/** @typedef {{ date: string, deliveredSalesKsh: number }} SalesEntry */
/** @typedef {{ date: string, recordedExpensesKsh: number }} ExpenseEntry */

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/**
 * @param {Array<SalesEntry | ExpenseEntry>} rows
 * @param {'deliveredSalesKsh' | 'recordedExpensesKsh'} amountKey
 * @param {string} startDate
 * @param {number} windowDays
 */
function sumByDate(rows, amountKey, startDate, windowDays) {
  const totals = new Map();
  for (const row of rows) {
    const date = row?.date;
    const amount = Number(row?.[amountKey]);
    if (!isDate(date) || date < startDate || !Number.isFinite(amount) || amount < 0) continue;
    totals.set(date, (totals.get(date) || 0) + amount);
  }
  return Array.from({ length: windowDays }, (_, index) => {
    const date = addDays(startDate, index);
    return { date, amountKsh: roundMoney(totals.get(date) || 0) };
  });
}

/**
 * @param {{
 *   sales?: SalesEntry[],
 *   expenses?: ExpenseEntry[],
 *   today: string,
 *   windowDays?: number
 * }} options
 */
export function calculateMerchantCashflowProjection(options = {}) {
  const { sales = [], expenses = [], today, windowDays = 30 } = options;
  if (!isDate(today)) throw new TypeError('A valid forecast end date is required.');
  if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 90) {
    throw new RangeError('Forecast history must cover between 1 and 90 days.');
  }

  const startDate = addDays(today, -(windowDays - 1));
  const dailySales = sumByDate(sales, 'deliveredSalesKsh', startDate, windowDays);
  const dailyExpenses = sumByDate(expenses, 'recordedExpensesKsh', startDate, windowDays);
  const salesTotal = roundMoney(dailySales.reduce((total, day) => total + day.amountKsh, 0));
  const expensesTotal = roundMoney(dailyExpenses.reduce((total, day) => total + day.amountKsh, 0));
  const projectedSales = roundMoney(salesTotal / windowDays * 30);
  const projectedExpenses = roundMoney(expensesTotal / windowDays * 30);

  return {
    windowDays,
    startDate,
    endDate: today,
    salesDays: dailySales.filter(day => day.amountKsh > 0).length,
    expenseDays: dailyExpenses.filter(day => day.amountKsh > 0).length,
    deliveredSalesKsh: salesTotal,
    recordedExpensesKsh: expensesTotal,
    historicalNetKsh: roundMoney(salesTotal - expensesTotal),
    averageDailySalesKsh: roundMoney(salesTotal / windowDays),
    averageDailyExpensesKsh: roundMoney(expensesTotal / windowDays),
    projectedSales30dKsh: projectedSales,
    projectedExpenses30dKsh: projectedExpenses,
    projectedNet30dKsh: roundMoney(projectedSales - projectedExpenses),
    dailySales,
    dailyExpenses
  };
}
