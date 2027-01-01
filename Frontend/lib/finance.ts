export type MoneyKind = "income" | "expense"
export type FinanceRecord = { id: string; title: string; kind: MoneyKind; category: string; cents: number; date: string; note: string; recurring_id?: string; occurrence?: string }
export type Recurring = FinanceRecord & { repeat: "weekly" | "monthly" | "yearly"; until: string | null; enabled: boolean }
export type Budget = { id: string; month: string; category: string; cents: number }
export type Finance = { currency: string; transactions: FinanceRecord[]; budgets: Budget[]; recurring: Recurring[] }
export type Upcoming = { template: Recurring; date: string; paid: boolean }
export const money = (cents: number, currency: string) => {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100) }
  catch { return `${(cents / 100).toFixed(2)} ${currency}` }
}
