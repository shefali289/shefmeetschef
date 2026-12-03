// The daily Gemini budget (GEMINI_DAILY_BUDGET). Not a secret; read on the server.

export const DEFAULT_GEMINI_BUDGET = 200;

/** GEMINI_DAILY_BUDGET as a whole number of at least 1, else the default of 200. */
export function geminiDailyBudget(): number {
  const raw = process.env.GEMINI_DAILY_BUDGET?.trim() ?? "";
  const budget = /^\d+$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(budget) && budget >= 1 ? budget : DEFAULT_GEMINI_BUDGET;
}
