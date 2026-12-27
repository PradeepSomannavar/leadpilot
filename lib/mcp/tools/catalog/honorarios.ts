
import { declareTools } from "./types";

export const TOOLS_PROFESSIONAL_FEES = declareTools([
  {
    name: "crm_get_honorarios_contrato",
    category: "read",
    rotulo: "See the case's fee contract",
    explicacao:
      "Shows the case's billing model (fixed, success-based or mixed) and the agreed amount or percentage, so the assistant answers about fees without making up a number.",
    oQueToca: "Fee contract",
    risco: "seguro",
    // Só `atender`, nunca `vender` (o pacote padrão do onboarding — CLAUDE.md /

    pacotes: ["atender"],
    modulo: "honorarios",
  },
  {
    name: "crm_list_honorarios_parcelas",
    category: "read",
    rotulo: "See the fee installments",
    explicacao:
      "Shows the installments of a fee contract with due date, amount and whether it's already paid, so the assistant confirms charges instead of estimating.",
    oQueToca: "Fee installments",
    risco: "seguro",
    pacotes: ["atender"],
    modulo: "honorarios",
  },
]);
