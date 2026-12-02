import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

import type { Situacao } from "@/lib/cobranca/provedores/contrato";

const h = vi.hoisted(() => ({
  ler: vi.fn(),
  ordem: [] as string[],
  viuNaTrava: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {
    h.ordem.push("audit");
  }),
}));
vi.mock("@/lib/channels/desligar-da-organizacao", () => ({
  inventarioDaLapide: vi.fn((rows: Array<{ id: string }>) => ({
    canais: rows.map((l) => ({ id: l.id, provider: "p", wahaSessionName: `sessao-${l.id}`, meta: null })),
    sessaoDeVoz: null,
  })),
  inventariarCanaisDaOrganizacao: vi.fn(async () => {
    h.ordem.push("canais.inventario");
    return { canais: [{ id: "canal-1", provider: "qr", wahaSessionName: "s1", meta: null }], sessaoDeVoz: null };
  }),
  desligarCanaisInventariados: vi.fn(async () => {
    h.ordem.push("canais.desligar");
    return [{ id: "canal-1", provedor: "qr", desfecho: "ok" }];
  }),
}));
vi.mock("@/lib/wacalls/client", () => ({ getWacallsClient: () => null }));
vi.mock("@/lib/voice/desparear", () => ({ desligarSessaoDeVozNoTransporte: vi.fn(async () => undefined) }));
vi.mock("@/lib/nuvemshop/api-client", () => ({ NuvemshopApiClient: class {} }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: vi.fn(async () => "tok") }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/cobranca/provedores", () => ({
  adaptador: () => ({
    lerSituacao: (p: { clienteRef: string }) => {
      h.ordem.push("releitura");
      return h.ler(p);
    },
  }),
}));
vi.mock("@/lib/cobranca/configuracao", () => ({ toleranciaDias: async () => 7 }));
vi.mock("@/lib/cobranca/emails", () => ({ enviarAvisoAosAdmins: vi.fn() }));

import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";
import { logger } from "@/lib/logger";

import { excluirOrganizacao } from "./exclusao";

const ORG = "7e0a0000-0000-4000-8000-0000000000ee";
const ACTOR = "7e0a1111-0000-4000-8000-0000000000ff";
const NOW = new Date("2026-10-10T12:00:00Z");
const has = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

const STORED = {
  organization_id: ORG,
  plano_id: "plano-a",
  plano_agendado_id: null,
  estado: "ativa",
  trial_ate: null,
  provedor: "stripe",
  provedor_cliente_id: "cus_1",
  provedor_assinatura_id: "sub_1",
  vencida_desde: null,
  proximo_vencimento: "2026-11-01T00:00:00.000Z",
  cancela_no_fim: false,
  prazo_extra_ate: null,
  ultimo_aviso: null,
  ultimo_aviso_em: null,
  relida_em: has(48),
  link_de_pagamento: null,
  assinaturas_vivas: 0,
  ultimo_erro: null,
  ultimo_erro_em: null,
  checkout_url: null,
  checkout_expira_em: null,
  updated_at: has(48),
};

const COMPANY = {
  id: ORG,
  slug: "acme",
  status: "suspended",
  suspended_kind: "administrativa",
  locale: "pt-BR",
  timezone: "America/Sao_Paulo",
};

function statusLocal(p: Partial<Situacao> = {}): Situacao {
  return {
    assinaturaRef: "sub_1",
    existe: true,
    assinaturasVivas: 1,
    cancelada: false,
    cancelaNoFim: false,
    emAtraso: false,
    vencidaDesde: null,
    proximoVencimento: new Date("2026-11-01T00:00:00Z"),
    jaPagou: true,
    emTesteNoProvedorAte: null,
    pagamentoSemAssinaturaViva: false,
    linkDePagamento: null,
    precoCents: null,
    statusBruto: "active",
    ...p,
  };
}

interface World {
  empresa: Record<string, unknown> | null;
  linha: Record<string, unknown> | null;
}
let m: World;
let database: BancoFalso;

function reply(c: Cadeia): Resposta {
  if (c.tabela === "organizations") return { data: m.empresa };
  if (c.tabela === "api_audit_log") return { data: [] };
  if (c.tabela === "tenant_integrations") return { data: null };
  if (c.tabela === "agent_inbox_items") return { data: null };
  if (c.tabela !== "cobranca_assinaturas") throw new Error(`tabela inesperada: ${c.tabela}`);
  if (operacao(c) === "select") return { data: m.linha };
  const fields = argumentos(c, "update")?.[0] as Record<string, unknown>;
  if (m.linha) m.linha = { ...m.linha, ...fields };
  h.ordem.push("gravacao");
  return { data: { organization_id: ORG } };
}

function rpc(name: string): Resposta {
  if (name === "fn_arquivos_da_organizacao" || name === "fn_logins_sem_vinculo") return { data: [] };
  if (name !== "fn_excluir_organizacao") throw new Error(`rpc inesperada: ${name}`);
  h.ordem.push("trava");
  const l = m.linha;
  h.viuNaTrava = l;
  const live =
    l !== null &&
    l.provedor !== null &&
    (Number(l.assinaturas_vivas) > 1 || (Number(l.assinaturas_vivas) === 1 && l.cancela_no_fim !== true));
  if (live) return { data: null, error: { code: "PT409", message: "organizacao_com_assinatura_viva" } };
  m.empresa = null;
  m.linha = null;
  return { data: { slug: "acme", contagens: { membros: 2 }, usuarios_removiveis: [] }, error: null };
}

function admin() {
  return {
    ...database.cliente,
    storage: {
      from: (bucket: string) => ({
        remove: async (names: string[]) => {
          h.ordem.push(`storage:${bucket}:${names.length}`);
          return { error: null };
        },
      }),
    },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
  };
}

const entry = {
  orgId: ORG,
  atorId: ACTOR,
  confirmacao: "acme",
  motivo: "contrato encerrado pelo cliente",
  requestId: "req-2626",
};

const post = (p: string): number => {
  const i = h.ordem.indexOf(p);
  expect(i, `passo "${p}" não aconteceu; ordem: ${h.ordem.join(" → ")}`).toBeGreaterThanOrEqual(0);
  return i;
};

beforeEach(() => {
  vi.clearAllMocks();
  h.ordem.length = 0;
  h.viuNaTrava = null;
  h.ler.mockReset();
  m = { empresa: { ...COMPANY }, linha: { ...STORED } };
  database = bancoFalso(reply, rpc);
});

describe("Dashboard tenant deletion rereads provider before live-subscription lock", () => {
  it("⭐ Stored ZERO live but provider returns 1: saves fresh read and lock REJECTS", async () => {
    expect(m.linha!.assinaturas_vivas).toBe(0);
    h.ler.mockResolvedValue(statusLocal({ assinaturasVivas: 1 }));

    await expect(excluirOrganizacao(admin() as never, entry)).rejects.toMatchObject({
      codigo: "exclusao_com_assinatura_viva",
    });

    expect(h.ler).toHaveBeenCalledTimes(1);
    expect(h.ler).toHaveBeenCalledWith({ clienteRef: "cus_1" });
    expect(m.linha!.assinaturas_vivas).toBe(1);
    expect(h.viuNaTrava).toMatchObject({ assinaturas_vivas: 1 });
    expect(post("releitura")).toBeLessThan(post("gravacao"));
    expect(post("gravacao")).toBeLessThan(post("trava"));
    expect(h.ordem).not.toContain("canais.desligar");
    expect(h.ordem).not.toContain("audit");
  });

  it("⭐ Stored 1 LIVE but provider returns 0: fresh read permits deletion and precedes lock", async () => {
    m.linha = { ...STORED, assinaturas_vivas: 1, cancela_no_fim: false };
    h.ler.mockResolvedValue(statusLocal({ assinaturasVivas: 0, existe: false, cancelada: true, statusBruto: "canceled" }));

    const r = await excluirOrganizacao(admin() as never, entry);

    expect(r.slug).toBe("acme");
    expect(h.viuNaTrava).toMatchObject({ assinaturas_vivas: 0 });
    expect(post("releitura")).toBeLessThan(post("gravacao"));
    expect(post("gravacao")).toBeLessThan(post("trava"));
    expect(post("trava")).toBeLessThan(post("canais.desligar"));
    expect(h.ordem.at(-1)).toBe("audit");
  });

  it.each([
    ["viva", 1],
    ["sem assinatura viva", 0],
  ])("Provider outage with last saved %s REJECTS deletion with 503 before the lock", async (_n, liveItems) => {
    m.linha = { ...STORED, assinaturas_vivas: liveItems, cancela_no_fim: false };
    h.ler.mockRejectedValue(new ErroDoProvedor(503, "stripe_5xx", true));

    await expect(excluirOrganizacao(admin() as never, entry)).rejects.toMatchObject({
      codigo: "provedor_indisponivel",
    });

    expect(h.ler).toHaveBeenCalledTimes(1);
    expect(m.linha).toMatchObject({ assinaturas_vivas: liveItems, ultimo_erro: "provedor_fora" });
    expect(h.ordem).not.toContain("trava");
    expect(h.ordem).not.toContain("canais.inventario");
    const notices = vi.mocked(logger.warn).mock.calls.map((c) => String(c[0]));
    expect(notices.some((a) => a.includes("cobranca.leitura_falhou"))).toBe(true);
  });

  it("Without billing rows, skips provider calls and preserves deletion order", async () => {
    m.linha = null;

    const r = await excluirOrganizacao(admin() as never, entry);

    expect(r.slug).toBe("acme");
    expect(h.ler).not.toHaveBeenCalled();
    expect(h.ordem).not.toContain("gravacao");
    expect(post("trava")).toBeLessThan(post("canais.desligar"));
    expect(h.ordem.at(-1)).toBe("audit");
  });
});
