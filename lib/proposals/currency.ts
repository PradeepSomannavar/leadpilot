// lib/proposals/currency.ts
export function formatCurrency(cents: number, iso: string): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: iso });
}
