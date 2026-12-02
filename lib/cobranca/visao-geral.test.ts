import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, valorDoFiltro, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ provedor: "stripe" as string | null, lidas: [] as string[] }));
vi.mock("@/lib/cobranca/configuracao", () => ({ provedorDaInstalacao: async () => h.provedor }));
vi.mock("@/lib/cobranca/provedores", () => ({ modoDoProvedor: async () => "teste" }));
vi.mock("@/lib/cobranca/provedores/base-de-teste", () => ({ baseDeTesteDaCobranca: () => null }));
vi.mock("@/lib/instalacao/config", () => ({
  estadoParaTela: async (key: string) => {
    h.lidas.push(key);
    return { last4: "4242" };
  },
}));
vi.mock("@/lib/email/roteador", () => ({ emailConfigurado: async () => false }));

import { leituraAtrasada, lerVisaoGeral, montarChecklist, type DadosDaVisaoGeral } from "./visao-geral";

const EMPTY: DadosDaVisaoGeral = {
  provedor: null, modo: null, chaveLast4: null, urlDoWebhook: "https://crm.exemplo.com/api/v1/webhooks/cobranca/stripe",
  ultimoAvisoEm: null, ultimaLeituraEm: null, compraConcluida: false, emailPronto: false, planoDoCadastro: false,
  problemas: { credencialInvalida: 0, cobrancaDupla: 0, pagouCancelada: 0, avisosComErro: 0, avisosRecusados: 0 },
};
const step = (d: DadosDaVisaoGeral, id: string) => montarChecklist(d).find((p) => p.id === id);

beforeEach(() => {
  h.provedor = "stripe";
  h.lidas = [];
});

describe("Build checklist", () => {
  it("A new installation starts incomplete in the order leading to real billing, beginning with key connection", () => {
    const steps = montarChecklist(EMPTY);
    expect(steps.map((p) => [p.id, p.feito])).toEqual([
      ["chave", false], ["plano", false], ["aviso", false], ["compra", false], ["email", false], ["publicar", false],
    ]);
    expect(steps[0]?.href).toBe("/admin/cobranca?aba=conexao");
  });

  it("⭐ Notice completion uses the last notice OR a paid provider subscription and survives 90-day pruning", () => {
    const connected = { ...EMPTY, provedor: "stripe" as const, chaveLast4: "4242" };
    expect(step({ ...connected, ultimoAvisoEm: "2026-09-30T10:00:00Z" }, "aviso")?.feito).toBe(true);
    expect(step({ ...connected, compraConcluida: true }, "aviso")?.feito).toBe(true);
    expect(step(connected, "aviso")?.feito).toBe(false);
  });

  it("Unconfigured email points to /admin/email", () => {
    expect(step(EMPTY, "email")).toMatchObject({ feito: false, href: "/admin/email" });
  });

  it("⭐ The checklist does not end in test mode: signup plan and publication are steps, with a warning that real customers cannot pay", () => {
    const inTest = { ...EMPTY, provedor: "stripe" as const, modo: "teste" as const, chaveLast4: "4242", planoDoCadastro: true, compraConcluida: true, emailPronto: true };
    expect(step(inTest, "plano")).toMatchObject({ feito: true, href: "/admin/cobranca?aba=planos" });
    expect(step(inTest, "publicar")).toMatchObject({ feito: false, href: "/admin/cobranca?aba=conexao" });
    expect(step(inTest, "publicar")?.comoFazer).toContain("Until then, real customers can NOT pay.");
    expect(step({ ...inTest, modo: "producao" }, "publicar")?.feito).toBe(true);
  });

  it("Without public https, the key step states the prerequisite before requesting a key", () => {
    expect(step({ ...EMPTY, urlDoWebhook: null }, "chave")?.comoFazer).toContain("your system needs to be at a public https address (e.g.:");
  });
});

describe("Stale reading", () => {
  const NOW = new Date("2026-10-10T12:00:00Z");
  it.each([
    ["2026-10-10T04:00:00Z", true],
    ["2026-10-10T06:00:00Z", false],
    [null, false],
  ] as const)("Last read %s → stale? %s with a 7 h limit", (last, overdue) => {
    expect(leituraAtrasada(last, NOW, 7)).toBe(overdue);
  });
});

describe("Read overview", () => {
  const reader = (rows: Array<Record<string, unknown>>) => (c: Cadeia): Resposta => {
    if (c.tabela === "webhook_events_log") {
      if (valorDoFiltro(c, "eq", "valid_signature") === false) return { count: 5 };
      return c.passos.some((p) => p.metodo === "in") ? { count: 3 } : { data: { received_at: "2026-10-09T12:00:00Z" } };
    }
    if (c.tabela === "cobranca_planos") return { data: { id: "plano-do-cadastro" } };
    return { data: rows };
  };

  it("⭐ Latest read is max(relida_em) over reconciliation; problems come from state and subscription rejections appear", async () => {
    const reply = reader([
      { estado: "ativa", ultimo_erro: null, assinaturas_vivas: 2 },
      { estado: "em_atraso", ultimo_erro: "credencial_invalida", assinaturas_vivas: 1 },
      { estado: "cancelada", ultimo_erro: "pagamento_de_assinatura_cancelada", assinaturas_vivas: 0 },
    ]);
    const rpc = (): Resposta => ({
      data: [
        { organization_id: "a", relida_em: "2026-10-10T08:00:00Z", precisa_reler: false },
        { organization_id: "b", relida_em: null, precisa_reler: true },
        { organization_id: "c", relida_em: "2026-10-10T11:00:00Z", precisa_reler: false },
      ],
    });
    const v = await lerVisaoGeral(bancoFalso(reply, rpc).cliente as never);
    expect(v).toMatchObject({
      provedor: "stripe", modo: "teste", chaveLast4: "4242", ultimoAvisoEm: "2026-10-09T12:00:00Z",
      ultimaLeituraEm: "2026-10-10T11:00:00Z", compraConcluida: true, emailPronto: false, planoDoCadastro: true,
      problemas: { credencialInvalida: 1, cobrancaDupla: 1, pagouCancelada: 1, avisosComErro: 3, avisosRecusados: 5 },
    });
  });

  it("⭐ Completed checkout during free trial counts as purchase because the first charge waits until trial end", async () => {
    const v = await lerVisaoGeral(bancoFalso(reader([{ estado: "trial", ultimo_erro: null, assinaturas_vivas: 1 }]), () => ({ data: [] })).cliente as never);
    expect(v.compraConcluida).toBe(true);
    const without = await lerVisaoGeral(bancoFalso(reader([{ estado: "trial", ultimo_erro: null, assinaturas_vivas: 0 }]), () => ({ data: [] })).cliente as never);
    expect(without.compraConcluida).toBe(false);
  });

  it("⭐ With Asaas connected, key last-four comes from Asaas so the key step can complete", async () => {
    h.provedor = "asaas";
    const v = await lerVisaoGeral(bancoFalso(reader([]), () => ({ data: [] })).cliente as never);
    expect(h.lidas).toEqual(["ASAAS_API_KEY"]);
    expect(v.chaveLast4).toBe("4242");
  });

  it("⭐ Asaas trial with a subscription but NOTHING paid is not a completed purchase", async () => {
    const clicked = await lerVisaoGeral(
      bancoFalso(reader([{ estado: "trial", ultimo_erro: null, assinaturas_vivas: 1, provedor: "asaas" }]), () => ({ data: [] })).cliente as never,
    );
    expect(clicked.compraConcluida).toBe(false);
    const paid = await lerVisaoGeral(
      bancoFalso(reader([{ estado: "ativa", ultimo_erro: null, assinaturas_vivas: 1, provedor: "asaas" }]), () => ({ data: [] })).cliente as never,
    );
    expect(paid.compraConcluida).toBe(true);
  });
});

describe("Checklist with Asaas (PR 3b)", () => {
  it("⭐ Notice teaches verification of manually registered URL/token and points to Connections; only a first valid notice completes it", () => {
    const asaas = { ...EMPTY, provedor: "asaas" as const, modo: "teste" as const, chaveLast4: "0001" };
    expect(step(asaas, "aviso")).toMatchObject({ feito: false, href: "/admin/cobranca?aba=conexao" });
    expect(step(asaas, "aviso")?.comoFazer).toContain("token");
    expect(step({ ...asaas, ultimoAvisoEm: "2026-10-06T10:00:00Z" }, "aviso")?.feito).toBe(true);
    expect(step({ ...asaas, compraConcluida: true }, "aviso")?.feito).toBe(false);
    expect(step(asaas, "compra")?.comoFazer).toContain("you+test@example.com), open the invitation in a private window, click Subscribe in Plan and billing providing a valid CPF and, in the Asaas sandbox dashboard, confirm receipt of the charge.");
    expect(step(asaas, "compra")?.comoFazer).not.toContain("4242");
    expect(step(asaas, "publicar")?.comoFazer).toContain("$aact_prod_");
    expect(step(asaas, "publicar")?.comoFazer).toContain("Until then, real customers can NOT pay.");
  });

  it("Control: Stripe keeps its existing wording", () => {
    const stripe = { ...EMPTY, provedor: "stripe" as const, modo: "teste" as const, chaveLast4: "4242" };
    expect(step(stripe, "aviso")?.href).toBeNull();
    expect(step(stripe, "compra")?.comoFazer).toContain("4242 4242 4242 4242");
    expect(step(stripe, "publicar")?.comoFazer).toContain("sk_live_");
  });
});
