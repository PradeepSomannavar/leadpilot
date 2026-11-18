/**
 * Capacidades de HONORÁRIOS — módulo opcional de advocacia (ADR-0002).
 *
 * `modulo: "honorarios"`: com o módulo desligado (não instalado em `/admin/modulos`), estas
 * duas entradas somem da tela de capacidades, do agente publicado e do cliente MCP externo —
 * ninguém liga o que não existe. Ver `deModuloDesligado` em `./index.ts`.
 */
import { declararTools } from "./tipos";

export const TOOLS_HONORARIOS = declararTools([
  {
    name: "crm_get_honorarios_contrato",
    category: "read",
    rotulo: "See the case's fee contract",
    explicacao:
      "Shows the case's billing model (fixed, success-based or mixed) and the agreed amount or percentage, so the assistant answers about fees without making up a number.",
    oQueToca: "Fee contract",
    risco: "seguro",
    // Só `atender`, nunca `vender` (o pacote padrão do onboarding — CLAUDE.md /
    // `pacote-reserva-vaga-da-critica.test.ts`): `vender` já consome a folga do
    // teto de 25 quase inteira, e qualquer capacidade nova ligada por ELE
    // reduz a vaga de TODO outro pacote no agente recém-nascido. `atender` cabe
    // — é onde a pergunta "quanto eu devo?" de um cliente já atendido pertence.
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
