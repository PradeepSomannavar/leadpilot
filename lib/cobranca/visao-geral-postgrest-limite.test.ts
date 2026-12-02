import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/cobranca/configuracao", () => ({ provedorDaInstalacao: async () => null }));
vi.mock("@/lib/cobranca/provedores", () => ({ modoDoProvedor: async () => "teste" }));
vi.mock("@/lib/cobranca/provedores/base-de-teste", () => ({ baseDeTesteDaCobranca: () => null }));
vi.mock("@/lib/instalacao/config", () => ({ estadoParaTela: async () => ({ last4: "4242" }) }));
vi.mock("@/lib/email/roteador", () => ({ emailConfigurado: async () => false }));

import { lerVisaoGeral } from "./visao-geral";

const TOTAL = 1001;
const rows = Array.from({ length: TOTAL }, (_, i) => ({
  organization_id: `org-${i}`,
  relida_em: new Date(Date.UTC(2026, 9, 10, 8, 0, 0) + i * 60_000).toISOString(),
  precisa_reler: false,
}));
const LARGEST = rows[TOTAL - 1]!.relida_em;

describe("Overview: latest read beyond 1,000 rows", () => {
  it("1,001 rows show the true latest read, not the truncated slice's latest", async () => {
    const reply = (c: Cadeia): Resposta => {
      if (c.tabela === "cobranca_planos") return { data: null };
      if (c.tabela === "webhook_events_log") return { data: null };
      return { data: [] };
    };
    const replyRpc = (_name: string, _args: Record<string, unknown>, chain: Cadeia): Resposta => {
      const orderDesc = chain.passos.some((p) => p.metodo === "order" && (p.args[1] as { ascending?: boolean })?.ascending === false);
      const limit = chain.passos.find((p) => p.metodo === "limit")?.args[0];
      if (orderDesc) return { data: [rows[TOTAL - 1]] };
      return { data: rows.slice(0, 1000) };
    };
    const database = bancoFalso(reply, replyRpc);
    const v = await lerVisaoGeral(database.cliente as never);
    expect(v.ultimaLeituraEm).toBe(LARGEST);
  });
});
