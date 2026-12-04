import { beforeEach, describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import {
  ErroDaTransmissao,
  type DestinatarioDaTransmissao,
  type EstadoDaTransmissao,
  type OpsDeTransmissao,
} from "@/lib/channels/transmissao";

const world = vi.hoisted(() => ({
  ops: null as OpsDeTransmissao | null,
  enviadosHojeNoNumero: 0,
  contados: [] as number[],
  lotes: new Map<string, number>(),
  datasDoLivro: [] as Date[],
  livroFalha: false,
  erroNoUpdateDaCampanha: null as { code: string; message: string } | null,
  erroNaListaDeExclusao: null as { message: string } | null,
}));

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({
    knobs: { ...PACING_DEFAULTS, windowStartHour: 0, windowEndHour: 24, allowSunday: true, timezone: "America/Asuncion" },
    numberActivatedAt: null,
  }),
  loadPacingState: async () => ({ lastSentAt: null, sentToday: world.enviadosHojeNoNumero, numberActivatedAt: null }),


  recordSends: async (_p: unknown, _o: string, _c: string, a: Date, n: number, batch: string) => {
    if (world.livroFalha) throw new Error("livro fora do ar");
    const newValues = n - (world.lotes.get(batch) ?? 0);
    if (newValues <= 0) return;
    world.lotes.set(batch, n);
    world.contados.push(newValues);
    world.datasDoLivro.push(a);
  },
}));
vi.mock("@/lib/channels/transmissao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  transmissaoDaConexao: async () => world.ops,
}));
vi.mock("@/lib/campanhas/modelo-da-conexao", () => ({
  definicaoDaCampanha: async () => ({ name: "aviso", language: "es" }),
  contratoDe: () => ({ slots: [] }),
}));

import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { cancelarAcao, type CampanhaCarregada } from "./acoes";
import { hashDoEndereco } from "./exclusoes";
import { aplicarRespostaNaCampanha } from "./resposta";
import {
  DETALHE_ACIMA_DO_TETO_DA_CAMPANHA,
  DETALHE_ACIMA_DO_TETO_DO_NUMERO,
  DETALHE_CANCELAMENTO_RECUSADO,
  DETALHE_CANCELAMENTO_SEM_CONEXAO,
  DETALHE_ENVIO_EM_VOO,
  DETALHE_ENVIO_PODE_CONTINUAR,
  DETALHE_RASCUNHO_NAO_APAGADO,
  encerrarTransmissao,
  paginasDoRelatorio,
  rodarCampanhaEmTransmissao,
  tetoDaTransmissao,
  type CampanhaDaTransmissao,
} from "./transmissao";

type Row = Record<string, unknown>;

const NOW = new Date("2026-11-02T14:00:00.000Z");
const ORG = "org-1";


function fakeAdmin(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(l: Row) => boolean> = [];
    let patch: Row | null = null;
    let onlyCount = false;
    let limit = Infinity;
    let range: [number, number] | null = null;
    const resolve = () => {
      if (patch && table === "campaigns" && world.erroNoUpdateDaCampanha && "provider_broadcast_id" in patch) {
        return { data: null, error: world.erroNoUpdateDaCampanha, count: null };
      }
      if (table === "campaign_suppressions" && world.erroNaListaDeExclusao) {
        return { data: null, error: world.erroNaListaDeExclusao, count: null };
      }
      let rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
      if (patch) for (const l of rows) Object.assign(l, patch);
      if (range) rows = rows.slice(range[0], range[1] + 1);
      rows = rows.slice(0, limit);

      return { data: onlyCount ? null : rows.slice(0, 1_000).map((l) => ({ ...l })), error: null, count: rows.length };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, method) {
          switch (method) {
            case "then":
              return (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
                Promise.resolve(resolve()).then(ok, failure);
            case "maybeSingle":
            case "single":
              return async () => {
                const r = resolve();
                return { data: r.data?.[0] ?? null, error: r.error };
              };
            case "select":
              return (_c?: string, opts?: { head?: boolean }) => {
                if (opts?.head) onlyCount = true;
                return b;
              };
            case "update":
              return (p: Row) => ((patch = p), b);
            case "eq":
              return (c: string, v: unknown) => (filters.push((l) => l[c] === v), b);
            case "in":
              return (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), b);
            case "is":
              return (c: string, v: unknown) => (filters.push((l) => (l[c] ?? null) === v), b);
            case "not":
              return (c: string) => (filters.push((l) => (l[c] ?? null) !== null), b);
            case "gte":
              return (c: string, v: string) => (filters.push((l) => l[c] != null && String(l[c]) >= v), b);
            case "order":
              return () => b;
            case "limit":
              return (n: number) => ((limit = n), b);
            case "range":
              return (a: number, z: number) => ((range = [a, z]), b);
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  return { from: from } as never;
}

function recipient(id: string, phone: string, status = "pending"): Row {
  return {
    id,
    campaign_id: "c1",
    organization_id: ORG,
    contact_id: `ct-${id}`,
    recipient_address: phone,
    variables: { modelo: {} },
    status,
    sent_at: null,
    delivered_at: null,
    read_at: null,
    message_id: null,
    rendered_body: "Olá",
    contacts: { phone_number: phone, is_blocked: false, is_personal: false, is_anonymized: false, consent: {} },
  };
}

function campaignRow(over: Row = {}): Row {
  return { id: "c1", organization_id: ORG, status: "running", provider_broadcast_id: null, failure_code: null, ...over };
}

const CAMPAIGN: CampanhaDaTransmissao = {
  id: "c1",
  organization_id: ORG,
  channel_session_id: "s1",
  name: "Alert",
  provider_template_name: "aviso",
  provider_template_language: "es",
  provider_template_variables: {},
  provider_broadcast_id: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
};


function provider(over: Partial<OpsDeTransmissao> = {}) {
  const calls = {
    criar: 0,
    adicionados: [] as string[],
    enviar: 0,
    cancelar: [] as string[],
    descartar: [] as string[],
  };
  const ops: OpsDeTransmissao = {
    criar: async () => (calls.criar++, { id: "b1" }),
    adicionar: async (_id, phones) => (calls.adicionados.push(...phones), { adicionados: phones.length, pulados: 0 }),
    enviar: async () => (calls.enviar++, { estado: "sending" }),
    ler: async () => ({ estado: "draft" }),
    destinatarios: async () => ({ itens: [], temMais: false, lidos: 0, total: 0 }),
    cancelar: async (id) => {
      calls.cancelar.push(id);
    },
    descartar: async (id) => {
      calls.descartar.push(id);
      return true;
    },
    ...over,
  };
  return { ops, chamadas: calls };
}

function worldWith(numberLimit: number | null, recipients: Row[], campaign: Row = campaignRow()) {
  return {
    campaigns: [campaign],
    campaign_recipients: recipients,
    campaign_suppressions: [] as Row[],
    channel_sessions: [{ id: "s1", organization_id: ORG, status: "WORKING", daily_message_limit: numberLimit }],
  };
}

const item = (phone: string, x: Partial<DestinatarioDaTransmissao> = {}): DestinatarioDaTransmissao => ({
  telefone: phone.replace(/\D/g, ""),
  status: "delivered",
  idDaMensagem: null,
  codigoDoErro: null,
  erro: null,
  enviadoEm: null,
  entregueEm: null,
  lidoEm: null,
  ...x,
});

beforeEach(() => {
  world.ops = null;
  world.enviadosHojeNoNumero = 0;
  world.contados = [];
  world.lotes = new Map();
  world.datasDoLivro = [];
  world.livroFalha = false;
  world.erroNoUpdateDaCampanha = null;
  world.erroNaListaDeExclusao = null;
});

const three = () => [
  recipient("r1", "+595981000001"),
  recipient("r2", "+595981000002"),
  recipient("r3", "+595981000003"),
];



describe("number and campaign limits cover the entire list", () => {
  it("list exceeds the number's daily limit: pauses before creation with no sends or accounting", async () => {
    const t = worldWith(2, three());
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
    expect(t.campaigns[0]).toMatchObject({ status: "paused", failure_code: "transmissao_acima_do_teto" });
    expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_ACIMA_DO_TETO_DO_NUMERO);
    expect(calls.criar).toBe(0);
    expect(calls.adicionados).toEqual([]);
    expect(world.contados).toEqual([]);

    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);
  });

  it("today's earlier sends reduce available capacity", async () => {
    const t = worldWith(10, three());
    world.enviadosHojeNoNumero = 8;
    world.ops = provider().ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
  });

  it("campaign maximum also applies even though only the API offers it", async () => {
    const t = worldWith(300, three());
    world.ops = provider().ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, teto_diario: 2 }, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
    expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_ACIMA_DO_TETO_DA_CAMPANHA);
  });

  it("fitting lists send in full and count once as bulk sends", async () => {
    const t = worldWith(10, three());
    world.enviadosHojeNoNumero = 7;
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r).toMatchObject({ enviadas: 3, detalhe: "transmissao:sending:3" });
    expect(calls.adicionados).toHaveLength(3);
    expect(world.contados).toEqual([3]);
    expect(t.campaigns[0]).toMatchObject({ status: "running", provider_broadcast_id: "b1" });
  });

  it("pure rule: unknown limits allow fitting, number limit precedes campaign limit", () => {
    const base = {
      tamanho: 5,
      enviadosHojeNoNumero: 0,
      tetoDiarioDaCampanha: null,
      tetoHorarioDaCampanha: null,
      enviadasHojeNaCampanha: 0,
      enviadasNaHoraNaCampanha: 0,
    };
    expect(tetoDaTransmissao({ ...base, limiteDoNumero: null })).toEqual({ cabe: true });
    expect(tetoDaTransmissao({ ...base, limiteDoNumero: 5 })).toEqual({ cabe: true });
    expect(tetoDaTransmissao({ ...base, limiteDoNumero: 4 })).toEqual({ cabe: false, de: "numero", livre: 4 });
    expect(tetoDaTransmissao({ ...base, limiteDoNumero: 3, enviadosHojeNoNumero: 9 })).toEqual({
      cabe: false,
      de: "numero",
      livre: 0,
    });
    expect(
      tetoDaTransmissao({ ...base, limiteDoNumero: 100, tetoDiarioDaCampanha: 50, tetoHorarioDaCampanha: 4 }),
    ).toEqual({ cabe: false, de: "campanha", livre: 4 });
  });
});



describe("what holds the list before sending", () => {
  it("without the suppression list, nobody sends: round fails and the next checks again", async () => {
    const t = worldWith(10, three());
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    world.erroNaListaDeExclusao = { message: "banco fora" };
    await expect(rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW)).rejects.toThrow(/exclusion list/);
    expect(calls.criar).toBe(0);
    expect(calls.enviar).toBe(0);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);
  });

  it("cancelled during phone upload: sends nothing and leaves nobody `sending`", async () => {
    const t = worldWith(10, three());
    const { ops, chamadas: calls } = provider({
      adicionar: async (_id, phones) => {
        t.campaigns[0]!.status = "cancelled";
        return { adicionados: phones.length, pulados: 0 };
      },
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("parada_antes_de_mandar:cancelled");
    expect(calls.enviar).toBe(0);
    expect(world.contados).toEqual([]);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
  });

  it("paused during phone upload: sends nothing and returns the list to the queue for resumption", async () => {
    const t = worldWith(10, three());
    const { ops, chamadas: calls } = provider({
      adicionar: async (_id, phones) => {
        t.campaigns[0]!.status = "paused";
        return { adicionados: phones.length, pulados: 0 };
      },
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("parada_antes_de_mandar:paused");
    expect(calls.enviar).toBe(0);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);
    expect(t.campaigns[0]!.provider_broadcast_id).toBe("b1");
  });
});



function providerWithDraft() {
  const drafts = new Map<string, Set<string>>();
  const sent: Array<{ id: string; para: string[] }> = [];
  const states = new Map<string, EstadoDaTransmissao>();
  let created = 0;
  const only = (phone: string) => phone.replace(/\D/g, "");
  const ops: OpsDeTransmissao = {
    criar: async () => {
      const id = `b${++created}`;
      drafts.set(id, new Set());
      states.set(id, "draft");
      return { id };
    },
    adicionar: async (id, phones) => {
      for (const t of phones) drafts.get(id)!.add(only(t));
      return { adicionados: phones.length, pulados: 0 };
    },
    enviar: async (id) => {
      sent.push({ id, para: [...drafts.get(id)!] });
      states.set(id, "sending");
      return { estado: "sending" };
    },
    ler: async (id) => ({ estado: states.get(id)! }),
    destinatarios: async (id) => {
      const items = [...drafts.get(id)!].map((t) => item(t, { status: "pending" }));
      return { itens: items, temMais: false, lidos: items.length, total: items.length };
    },
    cancelar: async () => undefined,
    descartar: async (id) => {
      if (states.get(id) !== "draft") return false;
      drafts.delete(id);
      states.delete(id);
      return true;
    },
  };
  return { ops, rascunhos: drafts, enviados: sent, estados: states };
}


async function pauseWithThePhonesIncreasing(t: ReturnType<typeof worldWith>, p: ReturnType<typeof providerWithDraft>) {
  const add = p.ops.adicionar;
  world.ops = {
    ...p.ops,
    adicionar: async (id, phones) => {
      const r = await add(id, phones);
      t.campaigns[0]!.status = "paused";
      return r;
    },
  };
  const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
  expect(r.detalhe).toBe("parada_antes_de_mandar:paused");
  expect(p.rascunhos.get("b1")?.size).toBe(3);
  expect(t.campaigns[0]!.provider_broadcast_id).toBe("b1");
  world.ops = p.ops;
}


async function resume(t: ReturnType<typeof worldWith>) {
  t.campaigns[0]!.status = "running";
  const run = () =>
    rodarCampanhaEmTransmissao(
      fakeAdmin(t),
      { ...CAMPAIGN, provider_broadcast_id: (t.campaigns[0]!.provider_broadcast_id as string | null) ?? null },
      NOW,
    );
  return [await run(), await run()];
}

const ONLY_THE_OTHERS = ["595981000002", "595981000003"];

describe("recipients leaving the list after phone upload", () => {
  it("opt-out during pause: deletes draft, sends a new one without the person and preserves `opted_out`", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);


    const r1 = t.campaign_recipients[0]!;
    (r1.contacts as Row).is_blocked = true;
    await aplicarRespostaNaCampanha(
      fakeAdmin({
        contacts: [{ id: r1.contact_id, organization_id: ORG, is_personal: false, is_blocked: true }],
        organizations: [{ id: ORG, settings: {} }],
        campaign_recipients: t.campaign_recipients,
      }),
      { organizationId: ORG, contactId: r1.contact_id as string, recebidoEm: NOW },
    );
    expect(r1.status).toBe("opted_out");

    const [rebuilt] = await resume(t);
    expect(rebuilt!.detalhe).toBe("rascunho_refeito");
    expect(p.rascunhos.has("b1")).toBe(false);
    expect(p.enviados.map((e) => e.id)).toEqual(["b2"]);
    expect(p.enviados[0]!.para.sort()).toEqual(ONLY_THE_OTHERS);
    expect(t.campaigns[0]).toMatchObject({ status: "running", provider_broadcast_id: "b2" });
    expect(r1.status).toBe("opted_out");
    expect(world.contados).toEqual([2]);
  });

  it("suppression-list addition during pause behaves the same", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    t.campaign_suppressions = [{ organization_id: ORG, recipient_address_hash: hashDoEndereco("+595981000001") }];
    await resume(t);
    expect(p.enviados.map((e) => e.id)).toEqual(["b2"]);
    expect(p.enviados[0]!.para.sort()).toEqual(ONLY_THE_OTHERS);
    expect(t.campaign_recipients[0]).toMatchObject({ status: "skipped", exclusion_reason: "suprimido" });
  });

  it("send 5xx requeues; recipients anonymized afterward are excluded on resume", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    world.ops = {
      ...p.ops,
      enviar: async () => {
        throw new ErroDaTransmissao(503, "http_503", "503 fora do ar");
      },
    };
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_http_503");
    expect(p.enviados).toEqual([]);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);

    world.ops = p.ops;
    (t.campaign_recipients[0]!.contacts as Row).is_anonymized = true;
    await resume(t);
    expect(p.enviados.map((e) => e.id)).toEqual(["b2"]);
    expect(p.enviados[0]!.para.sort()).toEqual(ONLY_THE_OTHERS);
  });

  it("reservations from failed rounds face the same vetoes; nobody stays `sending` without an ID", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);

    for (const d of t.campaign_recipients) d.status = "sending";
    (t.campaign_recipients[0]!.contacts as Row).is_blocked = true;
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r).toMatchObject({ detalhe: "rascunho_refeito", pulados: 1 });
    expect(p.enviados).toEqual([]);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["opted_out", "pending", "pending"]);
    expect(t.campaigns[0]!.provider_broadcast_id).toBeNull();
  });

  it("everyone left: deletes draft and completes without sending", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    for (const d of t.campaign_recipients) (d.contacts as Row).is_blocked = true;
    const [rebuilt, after] = await resume(t);
    expect(rebuilt!.detalhe).toBe("rascunho_refeito");
    expect(after).toMatchObject({ concluidas: 1, detalhe: "concluida" });
    expect(p.enviados).toEqual([]);
    expect(t.campaigns[0]).toMatchObject({ status: "completed", provider_broadcast_id: null });
  });

  it("nobody left: reuses draft without deleting or recreating", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    const [r] = await resume(t);
    expect(r!.detalhe).toBe("transmissao:sending:3");
    expect(p.enviados.map((e) => e.id)).toEqual(["b1"]);
    expect(p.enviados[0]!.para).toHaveLength(3);
  });

  it("unreadable draft recipient forces rebuild: uncertainty never sends", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    const recipients = p.ops.destinatarios;
    world.ops = {
      ...p.ops,
      destinatarios: async (id, page) => {
        const r = await recipients(id, page);
        return { ...r, lidos: r.lidos + 1 };
      },
    };
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toBe("rascunho_refeito");
    expect(p.enviados).toEqual([]);
  });

  it("empty page without a confirmed total is not an empty draft: rebuilds without sending", async () => {
    for (const total of [null, 3]) {
      const t = worldWith(10, three());
      const p = providerWithDraft();
      await pauseWithThePhonesIncreasing(t, p);
      world.ops = { ...p.ops, destinatarios: async () => ({ itens: [], temMais: false, lidos: 0, total }) };
      t.campaigns[0]!.status = "running";
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
      expect(r.detalhe).toBe("rascunho_refeito");
      expect(p.enviados).toEqual([]);
    }
  });

  it("empty page with zero total is truly empty: reuses draft", async () => {
    const t = worldWith(10, three(), campaignRow({ provider_broadcast_id: "b1" }));
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toBe("transmissao:sending:3");
    expect(calls.descartar).toEqual([]);
    expect(calls.enviar).toBe(1);
  });

  it("someone leaves between validation and reservation: does not send and rebuilds the draft", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    t.campaign_recipients[1]!.status = "sending";
    const recipients = p.ops.destinatarios;
    world.ops = {
      ...p.ops,

      destinatarios: async (id, page) => {
        const r = await recipients(id, page);
        t.campaign_recipients[0]!.status = "opted_out";
        return r;
      },
    };
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toBe("rascunho_refeito");
    expect(p.enviados).toEqual([]);
    expect(p.rascunhos.has("b1")).toBe(false);
    expect(t.campaigns[0]!.provider_broadcast_id).toBeNull();
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["opted_out", "pending", "pending"]);
    expect(world.contados).toEqual([]);
  });

  describe("recipients leaving during phone upload before sending", () => {

    const runWith = async (output: (t: ReturnType<typeof worldWith>) => void) => {
      const t = worldWith(10, three());
      const p = providerWithDraft();
      const add = p.ops.adicionar;
      world.ops = {
        ...p.ops,
        adicionar: async (id, phones) => {
          const r = await add(id, phones);
          output(t);
          return r;
        },
      };
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
      return { t, p, r };
    };
    const rebuiltWithoutSend = ({ t, p, r }: Awaited<ReturnType<typeof runWith>>) => {
      expect(r.detalhe).toBe("rascunho_refeito");
      expect(p.enviados).toEqual([]);
      expect(p.rascunhos.has("b1")).toBe(false);
      expect(t.campaigns[0]!.provider_broadcast_id).toBeNull();
      expect(world.contados).toEqual([]);
    };

    it("changed status: discards draft, restores queue and excludes the person", async () => {
      const f = await runWith((t) => {
        t.campaign_recipients[0]!.status = "opted_out";
      });
      rebuiltWithoutSend(f);
      expect(f.t.campaign_recipients.map((d) => d.status)).toEqual(["opted_out", "pending", "pending"]);
    });

    it("changed personal veto while still `sending`: same behavior", async () => {
      const f = await runWith((t) => {
        (t.campaign_recipients[0]!.contacts as Row).is_blocked = true;
      });
      rebuiltWithoutSend(f);
      expect(f.r.pulados).toBe(1);
      expect(f.t.campaign_recipients.map((d) => d.status)).toEqual(["opted_out", "pending", "pending"]);
    });

    it("changed phone while still `sending`: uploaded phone is stale, same behavior", async () => {
      const f = await runWith((t) => {
        (t.campaign_recipients[0]!.contacts as Row).phone_number = "+595981009999";
      });
      rebuiltWithoutSend(f);
      expect(f.t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);
    });

    it("added to suppression list: same behavior", async () => {
      const f = await runWith((t) => {
        t.campaign_suppressions = [{ organization_id: ORG, recipient_address_hash: hashDoEndereco("+595981000002") }];
      });
      rebuiltWithoutSend(f);
      expect(f.t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "skipped", "pending"]);
    });

    it("reused drafts also reread after validation", async () => {
      const t = worldWith(10, three());
      const p = providerWithDraft();
      await pauseWithThePhonesIncreasing(t, p);
      const add = p.ops.adicionar;
      world.ops = {
        ...p.ops,
        adicionar: async (id, phones) => {
          t.campaign_recipients[0]!.status = "opted_out";
          return add(id, phones);
        },
      };
      t.campaigns[0]!.status = "running";
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
      expect(r.detalhe).toBe("rascunho_refeito");
      expect(p.enviados).toEqual([]);
    });

    it("reread failure: sends nothing and fails the round", async () => {
      const t = worldWith(10, three());
      const p = providerWithDraft();
      const add = p.ops.adicionar;
      world.ops = {
        ...p.ops,
        adicionar: async (id, phones) => {
          const r = await add(id, phones);
          world.erroNaListaDeExclusao = { message: "banco fora" };
          return r;
        },
      };
      await expect(rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW)).rejects.toThrow(/exclusion list/);
      expect(p.enviados).toEqual([]);
      expect(t.campaign_recipients.map((d) => d.status)).toEqual(["pending", "pending", "pending"]);
    });
  });

  it("last page lacks a total or has inconsistent counts: rebuilds without sending", async () => {
    for (const total of [null, 2, 4]) {
      const t = worldWith(10, three());
      const p = providerWithDraft();
      await pauseWithThePhonesIncreasing(t, p);
      const recipients = p.ops.destinatarios;
      world.ops = {
        ...p.ops,
        destinatarios: async (id, page) => ({ ...(await recipients(id, page)), total }),
      };
      t.campaigns[0]!.status = "running";
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
      expect(r.detalhe).toBe("rascunho_refeito");
      expect(p.enviados).toEqual([]);
    }
  });

  it("final-page count includes earlier pages: two pages with correct total reuse the draft", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    const all = [...p.rascunhos.get("b1")!].map((tel) => item(tel, { status: "pending" }));
    world.ops = {
      ...p.ops,
      destinatarios: async (_id, { pular: skip }) =>
        skip === 0
          ? { itens: all.slice(0, 2), temMais: true, lidos: 2, total: 3 }
          : { itens: all.slice(2), temMais: false, lidos: 1, total: 3 },
    };
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toBe("transmissao:sending:3");
    expect(p.enviados.map((e) => e.id)).toEqual(["b1"]);
  });

  it("provider could not read draft: pauses campaign and sends nothing", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    world.ops = {
      ...p.ops,
      destinatarios: async () => {
        throw new ErroDaTransmissao(500, "http_500", "500 erro");
      },
    };
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_http_500");
    expect(p.enviados).toEqual([]);
    expect(t.campaigns[0]).toMatchObject({ status: "paused", provider_broadcast_id: "b1" });
  });

  it("another round already sent draft: preserves ID and creates no replacement", async () => {
    const t = worldWith(10, three());
    const p = providerWithDraft();
    await pauseWithThePhonesIncreasing(t, p);
    (t.campaign_recipients[0]!.contacts as Row).is_blocked = true;
    const read = p.ops.ler;
    let readLocal = 0;
    world.ops = {
      ...p.ops,

      ler: async (id) => (readLocal++ === 0 ? { estado: "draft" } : read(id)),
      descartar: async () => {
        p.estados.set("b1", "sending");
        return false;
      },
    };
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toMatch(/^transmissao:sending:/);
    expect(t.campaigns[0]!.provider_broadcast_id).toBe("b1");
  });
});



describe("opt-out while the list is `sending`", () => {
  it("in-flight recipient becomes `opted_out`", async () => {
    const t = {
      contacts: [{ id: "ct-r1", organization_id: ORG, is_personal: false, is_blocked: true }],
      organizations: [{ id: ORG, settings: {} }],
      campaign_recipients: [{ ...recipient("r1", "+595981000001", "sending"), contact_id: "ct-r1" }] as Row[],
    };
    const r = await aplicarRespostaNaCampanha(fakeAdmin(t), { organizationId: ORG, contactId: "ct-r1", recebidoEm: NOW });
    expect(r.optOut).toBe(1);
    expect(t.campaign_recipients[0]!.status).toBe("opted_out");
  });
});



describe("400 sending a broadcast already sent by another round", () => {
  it("rereads state and keeps monitoring without pausing the campaign", async () => {
    const t = worldWith(null, three(), campaignRow({ provider_broadcast_id: "b1" }));
    let readLocal = 0;
    const { ops } = provider({
      ler: async () => ({ estado: readLocal++ === 0 ? "draft" : "sending" }),
      enviar: async () => {
        throw new ErroDaTransmissao(400, "http_400", "400 Broadcast is not in draft");
      },
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toMatch(/^transmissao:sending:/);
    expect(t.campaigns[0]).toMatchObject({ status: "running", failure_code: null });
  });
});



describe("truncated report", () => {
  it("recipients absent from the partial report do NOT fail, and the campaign does not complete", async () => {
    const list = [recipient("r1", "+595981000001", "sending"), recipient("r2", "+595981000002", "sending")];
    const t = worldWith(null, list, campaignRow({ provider_broadcast_id: "b1" }));
    const { ops } = provider({
      ler: async () => ({ estado: "completed" }),

      destinatarios: async () => ({ itens: [item("+595981000001")], temMais: true, lidos: 1, total: 2 }),
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toMatch(/:relatorio_incompleto$/);
    expect(t.campaign_recipients[1]!.status).toBe("sending");
    expect(t.campaigns[0]!.status).toBe("running");
  });

  it("page limit follows list size", () => {
    expect(paginasDoRelatorio(0)).toBe(10);
    expect(paginasDoRelatorio(25_000)).toBe(260);
  });
});



describe("platform rejected everyone", () => {
  it("campaign fails with the reason rather than showing completed", async () => {
    const list = [recipient("r1", "+595981000001", "sending"), recipient("r2", "+595981000002", "sending")];
    const t = worldWith(null, list, campaignRow({ provider_broadcast_id: "b1" }));
    const failure = { status: "failed" as const, codigoDoErro: "131049", erro: "Meta chose not to deliver" };
    const { ops } = provider({
      ler: async () => ({ estado: "completed" }),
      destinatarios: async () => ({
        itens: [item("+595981000001", failure), item("+595981000002", failure)],
        temMais: false,
        lidos: 2,
        total: 2,
      }),
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.detalhe).toMatch(/:tudo_falhou$/);
    expect(t.campaigns[0]).toMatchObject({ status: "failed", failure_code: "transmissao_tudo_falhou" });
  });

  it("with ONE delivered recipient, completes as before", async () => {
    const list = [recipient("r1", "+595981000001", "sending"), recipient("r2", "+595981000002", "sending")];
    const t = worldWith(null, list, campaignRow({ provider_broadcast_id: "b1" }));
    const { ops } = provider({
      ler: async () => ({ estado: "completed" }),
      destinatarios: async () => ({
        itens: [item("+595981000001"), item("+595981000002", { status: "failed", codigoDoErro: "131049" })],
        temMais: false,
        lidos: 2,
        total: 2,
      }),
    });
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, provider_broadcast_id: "b1" }, NOW);
    expect(r.concluidas).toBe(1);
    expect(t.campaigns[0]!.status).toBe("completed");
  });
});



describe("cancelling broadcast campaigns", () => {
  const loaded = (over: Partial<CampanhaCarregada> = {}) =>
    ({ id: "c1", organization_id: ORG, channel_session_id: "s1", status: "running", provider_broadcast_id: "b1", ...over }) as CampanhaCarregada;

  it("provider rejects cancellation: campaign reports it and closes in-flight recipients", async () => {
    const t = worldWith(null, three().map((d) => ({ ...d, status: "sending" })), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
    world.ops = provider({
      ler: async () => ({ estado: "sending" }),
      cancelar: async () => {
        throw new ErroDaTransmissao(500, "http_500", "500 erro");
      },
    }).ops;
    const closed = await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
    expect(closed).toBe(3);
    expect(t.campaigns[0]).toMatchObject({ failure_code: "transmissao_cancelamento_recusado", failure_detail: DETALHE_CANCELAMENTO_RECUSADO });
  });

  describe("only provider-confirmed completion counts as stopped", () => {

    const reading = (...states: EstadoDaTransmissao[]) => {
      let i = 0;
      return { ler: async () => ({ estado: states[Math.min(i++, states.length - 1)]! }) };
    };
    const cancelled = () =>
      worldWith(null, three().map((d) => ({ ...d, status: "sending" })), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));

    it.each(["sending", "scheduled"] as const)("in `%s`, cancels and warns that sending may continue without confirmed stopping", async (state) => {
      const t = cancelled();
      const { ops, chamadas: calls } = provider(reading(state));
      world.ops = ops;
      expect(await encerrarTransmissao(fakeAdmin(t), loaded(), NOW)).toBe(3);
      expect(calls.cancelar).toEqual(["b1"]);
      expect(calls.descartar).toEqual([]);
      expect(t.campaigns[0]).toMatchObject({
        failure_code: "transmissao_envio_pode_continuar",
        failure_detail: DETALHE_ENVIO_PODE_CONTINUAR,
      });
    });

    it("in `sending`, cancels with provider confirmation and no warning", async () => {
      const t = cancelled();
      const { ops, chamadas: calls } = provider(reading("sending", "cancelled"));
      world.ops = ops;
      await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
      expect(calls.cancelar).toEqual(["b1"]);
      expect(t.campaigns[0]!.failure_code).toBeNull();
    });

    it.each(["completed", "failed", "cancelled"] as const)("in `%s`, nothing to do: neither cancels nor warns", async (state) => {
      const t = cancelled();
      const { ops, chamadas: calls } = provider(reading(state));
      world.ops = ops;
      await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
      expect(calls.cancelar).toEqual([]);
      expect(calls.descartar).toEqual([]);
      expect(t.campaigns[0]!.failure_code).toBeNull();
    });

    it("discard returns false because another round sent: cancels without warning once stopped", async () => {
      const t = cancelled();
      const { ops, chamadas: calls } = provider({ ...reading("draft", "cancelled"), descartar: async () => false });
      world.ops = ops;
      await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
      expect(calls.cancelar).toEqual(["b1"]);
      expect(t.campaigns[0]!.failure_code).toBeNull();
    });

    it("final snapshot follows stopping, and deleted drafts need no report", async () => {
      const order: string[] = [];
      const steps = (state: EstadoDaTransmissao) =>
        provider({
          ler: async () => ({ estado: state }),
          cancelar: async () => void order.push("cancelar"),
          destinatarios: async () => {
            order.push("relatorio");
            return { itens: [], temMais: false, lidos: 0, total: 0 };
          },
        }).ops;
      world.ops = steps("sending");
      await encerrarTransmissao(fakeAdmin(cancelled()), loaded(), NOW);
      expect(order).toEqual(["cancelar", "relatorio"]);

      order.length = 0;
      world.ops = steps("draft");
      await encerrarTransmissao(fakeAdmin(cancelled()), loaded(), NOW);
      expect(order).toEqual([]);
    });

    it("cancelled during phone upload after another round sent: round also cancels and warns", async () => {
      const t = worldWith(10, three());
      const { ops, chamadas: calls } = provider({
        ...reading("sending"),
        adicionar: async (_id, phones) => {
          t.campaigns[0]!.status = "cancelled";
          return { adicionados: phones.length, pulados: 0 };
        },
      });
      world.ops = ops;
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
      expect(r.detalhe).toBe("parada_antes_de_mandar:cancelled");
      expect(calls.cancelar).toEqual(["b1"]);
      expect(t.campaigns[0]).toMatchObject({
        failure_code: "transmissao_envio_pode_continuar",
        failure_detail: DETALHE_ENVIO_PODE_CONTINUAR,
      });
    });
  });

  describe("one message contains everything requiring inspection", () => {
    it("every unconfirmed-stop message mentions both sending and the draft", () => {
      for (const sentence of [DETALHE_CANCELAMENTO_RECUSADO, DETALHE_CANCELAMENTO_SEM_CONEXAO, DETALHE_ENVIO_PODE_CONTINUAR]) {
        expect(sentence).toMatch(/Canceled in the CRM, but .* and sending may continue\./);
        expect(sentence).toMatch(/Check their broadcast dashboard to see whether sending stopped and delete the draft, if it's still there\./);
      }
    });


    it("unreadable state and rejected cancellation retain the provider warning covering the draft", async () => {
      const t = worldWith(null, three(), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
      world.ops = provider({
        ler: async () => {
          throw new ErroDaTransmissao(503, "http_503", "503 fora do ar");
        },
        cancelar: async () => {
          throw new ErroDaTransmissao(503, "http_503", "503 fora do ar");
        },
      }).ops;
      await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
      expect(t.campaigns[0]).toMatchObject({
        failure_code: "transmissao_cancelamento_recusado",
        failure_detail: DETALHE_CANCELAMENTO_RECUSADO,
      });
    });

    it("undeleted provider draft retains its warning without cancelling something that cannot send", async () => {
      const t = worldWith(null, three(), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
      const { ops, chamadas: calls } = provider({
        descartar: async () => {
          throw new ErroDaTransmissao(500, "http_500", "500 erro");
        },
      });
      world.ops = ops;
      await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
      expect(calls.cancelar).toEqual([]);
      expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_RASCUNHO_NAO_APAGADO);
    });
  });

  it("number cannot reach the provider: closes in-flight recipients and warns", async () => {
    const t = worldWith(null, three().map((d) => ({ ...d, status: "sending" })), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
    world.ops = null;
    const closed = await encerrarTransmissao(fakeAdmin(t), loaded(), NOW);
    expect(closed).toBe(3);
    expect(t.campaign_recipients.every((d) => d.status === "cancelled")).toBe(true);
    expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_CANCELAMENTO_SEM_CONEXAO);
  });

  it("without a created broadcast, ordinary campaign `sending` rows remain untouched", async () => {
    const t = worldWith(null, [recipient("r1", "+595981000001", "sending")], campaignRow({ status: "cancelled" }));
    expect(await encerrarTransmissao(fakeAdmin(t), loaded({ provider_broadcast_id: null }), NOW)).toBe(0);
    expect(t.campaign_recipients[0]!.status).toBe("sending");
  });

  it("cancelling a draft deletes it; cancelling an active broadcast does not", async () => {
    const inDraft = worldWith(null, three(), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
    const draft = provider();
    world.ops = draft.ops;
    await encerrarTransmissao(fakeAdmin(inDraft), loaded(), NOW);
    expect(draft.chamadas.descartar).toEqual(["b1"]);

    const sending = worldWith(null, three(), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
    const sendingLocal = provider({ ler: async () => ({ estado: "sending" }) });
    world.ops = sendingLocal.ops;
    await encerrarTransmissao(fakeAdmin(sending), loaded(), NOW);
    expect(sendingLocal.chamadas.descartar).toEqual([]);
  });

  it("draft not deleted: informs the person who cancelled", async () => {
    const refusals: Array<[Partial<OpsDeTransmissao>, string, string]> = [
      [
        {
          descartar: async () => {
            throw new ErroDaTransmissao(500, "http_500", "500 erro");
          },
        },
        "transmissao_rascunho_nao_apagado",
        DETALHE_RASCUNHO_NAO_APAGADO,
      ],
      [{ descartar: async () => false }, "transmissao_envio_pode_continuar", DETALHE_ENVIO_PODE_CONTINUAR],
      [
        {
          ler: async () => {
            throw new ErroDaTransmissao(503, "http_503", "503 fora do ar");
          },
        },
        "transmissao_envio_pode_continuar",
        DETALHE_ENVIO_PODE_CONTINUAR,
      ],
    ];
    const log = vi.spyOn(logger, "warn");
    for (const [refusal, code, sentence] of refusals) {
      log.mockClear();
      const t = worldWith(null, three(), campaignRow({ status: "cancelled", provider_broadcast_id: "b1" }));
      world.ops = provider(refusal).ops;
      expect(await encerrarTransmissao(fakeAdmin(t), loaded(), NOW)).toBe(3);
      expect(t.campaigns[0]).toMatchObject({ failure_code: code, failure_detail: sentence });
      expect(log).toHaveBeenCalledWith(
        "[campanha] parada da transmissão cancelada não confirmada",
        expect.objectContaining({ campanha: "c1", transmissao: "b1", codigo: code }),
      );
    }
    log.mockRestore();
  });

  it("cancelled during phone upload: round deletes the draft and warns on failure", async () => {
    const run = async (over: Partial<OpsDeTransmissao>) => {
      const t = worldWith(10, three());
      const { ops, chamadas: calls } = provider({
        ...over,
        adicionar: async (_id, phones) => {
          t.campaigns[0]!.status = "cancelled";
          return { adicionados: phones.length, pulados: 0 };
        },
      });
      world.ops = ops;
      const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
      expect(r.detalhe).toBe("parada_antes_de_mandar:cancelled");
      expect(calls.enviar).toBe(0);
      expect(t.campaign_recipients.every((d) => d.status === "cancelled")).toBe(true);
      return { t, chamadas: calls };
    };

    const deleted = await run({});
    expect(deleted.chamadas.descartar).toEqual(["b1"]);
    expect(deleted.t.campaigns[0]!.failure_code).toBeNull();

    const refused = await run({
      descartar: async () => {
        throw new ErroDaTransmissao(500, "http_500", "500 erro");
      },
    });
    expect(refused.t.campaigns[0]).toMatchObject({
      failure_code: "transmissao_rascunho_nao_apagado",
      failure_detail: DETALHE_RASCUNHO_NAO_APAGADO,
    });
  });

  it("action counts in-flight recipients rather than reporting zero cancellations", async () => {
    const t = worldWith(null, three().map((d) => ({ ...d, status: "sending" })), campaignRow({ provider_broadcast_id: "b1" }));
    world.ops = provider().ops;
    const r = await cancelarAcao(fakeAdmin(t), loaded(), NOW);
    expect(r).toMatchObject({ ok: true, cancelados: 3 });
  });
});



describe("broadcast ID cannot be stored", () => {
  it("pauses with the reason and discards the created broadcast without endless create/discard cycles", async () => {
    const t = worldWith(null, three());
    world.erroNoUpdateDaCampanha = { code: "57014", message: "statement timeout" };
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_id_nao_gravado");
    expect(calls.descartar).toEqual(["b1"]);
    expect(t.campaigns[0]).toMatchObject({ status: "paused", failure_code: "transmissao_id_nao_gravado" });
  });
});



describe("provider-skipped recipients", () => {
  it("counts with a neutral name: duplicates and non-WhatsApp numbers both mean `skipped`", async () => {
    const t = worldWith(null, three());
    world.ops = provider({ adicionar: async (_id, tel) => ({ adicionados: tel.length - 1, pulados: 1 }) }).ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("transmissao:sending:3:pulados_pelo_provedor_1");
  });
});



describe("`sending` without a broadcast ID is not a broadcast reservation", () => {

  const withR1SendingViaRunOfAlways = () => {
    const list = three();
    list[0]!.status = "sending";
    return worldWith(10, list);
  };

  it("does not send the list or resend in-flight recipients; pauses with an explanatory message", async () => {
    const t = withR1SendingViaRunOfAlways();
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_envio_em_voo");
    expect(calls.criar).toBe(0);
    expect(calls.adicionados).toEqual([]);
    expect(calls.enviar).toBe(0);
    expect(t.campaigns[0]).toMatchObject({ status: "paused", failure_code: "transmissao_envio_em_voo" });
    expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_ENVIO_EM_VOO);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["sending", "pending", "pending"]);
  });

  it("after the older send finishes, resume sends only remaining recipients", async () => {
    const t = withR1SendingViaRunOfAlways();
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    t.campaign_recipients[0]!.status = "sent";
    t.campaigns[0]!.status = "running";
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("transmissao:sending:2");
    expect(calls.adicionados).toEqual(["+595981000002", "+595981000003"]);
  });

  it("ordinary round reserves immediately after validation: its reservations stay outside the list", async () => {
    const t = worldWith(10, three());
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const admin = fakeAdmin(t) as unknown as { from: (table: string) => unknown };
    let reads = 0;
    const withARace = {
      from: (table: string) => {

        if (table === "campaign_recipients" && ++reads === 2) t.campaign_recipients[0]!.status = "sending";
        return admin.from(table);
      },
    };
    const r = await rodarCampanhaEmTransmissao(withARace as never, CAMPAIGN, NOW);
    expect(r.detalhe).toBe("transmissao:sending:2");
    expect(calls.adicionados).toEqual(["+595981000002", "+595981000003"]);
  });

  it("`sending` belongs to an overlapping round with a stored ID: neither pauses nor recreates", async () => {
    const t = withR1SendingViaRunOfAlways();
    t.campaigns[0]!.provider_broadcast_id = "b9";
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(r.detalhe).toBe("ja_entregue");
    expect(calls.criar).toBe(0);
    expect(t.campaigns[0]!.status).toBe("running");
  });
});

describe("broadcast volume enters number pacing once", () => {
  const all = ["+595981000001", "+595981000002", "+595981000003"];
  const report = (x: Partial<DestinatarioDaTransmissao> = {}) =>
    provider({
      ler: async () => ({ estado: "sending" }),
      destinatarios: async () => ({
        itens: all.map((f) => item(f, { status: "sent", ...x })),
        temMais: false,
        lidos: 3,
        total: 3,
      }),
    }).ops;
  const alreadyDelivered = () =>
    worldWith(10, three().map((d) => ({ ...d, status: "sending" })), campaignRow({ provider_broadcast_id: "b1" }));
  const WITH_ID = { ...CAMPAIGN, provider_broadcast_id: "b1" };

  it("ledger failure after sending never requeues the list; next round accounts for it", async () => {
    const t = worldWith(10, three());
    world.ops = provider().ops;
    world.livroFalha = true;
    const first = await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    expect(first.enviadas).toBe(3);
    expect(t.campaign_recipients.map((d) => d.status)).toEqual(["sending", "sending", "sending"]);
    expect(world.contados).toEqual([]);

    world.livroFalha = false;
    world.ops = report();
    await rodarCampanhaEmTransmissao(fakeAdmin(t), WITH_ID, NOW);
    expect(world.contados).toEqual([3]);
  });

  it("round fails between sending and accounting: monitoring counts at provider send time", async () => {
    const t = alreadyDelivered();
    world.ops = report({ enviadoEm: "2026-11-02T13:50:00.000Z" });
    await rodarCampanhaEmTransmissao(fakeAdmin(t), WITH_ID, NOW);
    expect(world.contados).toEqual([3]);
    expect(world.datasDoLivro).toEqual([new Date("2026-11-02T13:50:00.000Z")]);
  });

  it("counted at send time, never counted again on each monitoring round", async () => {
    const t = worldWith(10, three());
    world.ops = provider().ops;
    await rodarCampanhaEmTransmissao(fakeAdmin(t), CAMPAIGN, NOW);
    world.ops = report();
    await rodarCampanhaEmTransmissao(fakeAdmin(t), WITH_ID, NOW);
    await rodarCampanhaEmTransmissao(fakeAdmin(t), WITH_ID, NOW);
    expect(world.contados).toEqual([3]);
    expect([...world.lotes.keys()]).toEqual(["c1:b1"]);
  });

  it("ledger outage does not stop monitoring", async () => {
    const t = alreadyDelivered();
    world.ops = report();
    world.livroFalha = true;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), WITH_ID, NOW);
    expect(r.detalhe).toMatch(/^transmissao:sending:/);
    expect(t.campaign_recipients[0]!.status).toBe("sent");
  });
});

describe("campaign maximum subtracts prior sends", () => {
  const TODAY_EARLY = "2026-11-02T04:00:00.000Z";
  const HALF_AN_HOUR_AGO = "2026-11-02T13:30:00.000Z";
  const sentLocal = (howMany: number, at: string) =>
    Array.from({ length: howMany }, (_, i) => ({ ...recipient(`e${i}`, `+59598200${i}`, "sent"), sent_at: at }));

  it("daily limit: 3 fit within 5, but 3 sent today means pause before creation", async () => {
    const t = worldWith(null, [...sentLocal(3, TODAY_EARLY), ...three()]);
    const { ops, chamadas: calls } = provider();
    world.ops = ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, teto_diario: 5 }, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
    expect(t.campaigns[0]!.failure_detail).toBe(DETALHE_ACIMA_DO_TETO_DA_CAMPANHA);
    expect(calls.criar).toBe(0);
  });

  it("hourly limit excludes early sends but includes those from half an hour ago", async () => {
    const early = worldWith(null, [...sentLocal(3, TODAY_EARLY), ...three()]);
    world.ops = provider().ops;
    expect((await rodarCampanhaEmTransmissao(fakeAdmin(early), { ...CAMPAIGN, teto_horario: 3 }, NOW)).enviadas).toBe(3);

    const recent = worldWith(null, [...sentLocal(1, HALF_AN_HOUR_AGO), ...three()]);
    world.ops = provider().ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(recent), { ...CAMPAIGN, teto_horario: 3 }, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
  });

  it("yesterday does not count toward today's daily maximum", async () => {
    const t = worldWith(null, [...sentLocal(3, "2026-11-01T20:00:00.000Z"), ...three()]);
    world.ops = provider().ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, teto_diario: 5 }, NOW);
    expect(r.enviadas).toBe(3);
  });

  it("above 1,000 sends, accounting does not stop at PostgREST's row limit", async () => {
    const t = worldWith(null, [...sentLocal(1_200, TODAY_EARLY), ...three()]);
    world.ops = provider().ops;
    const r = await rodarCampanhaEmTransmissao(fakeAdmin(t), { ...CAMPAIGN, teto_diario: 1_202 }, NOW);
    expect(r.detalhe).toBe("pausada:transmissao_acima_do_teto:3>2");
  });

  it("pure rule subtracts daily/hourly usage and never returns negative capacity", () => {
    const base = {
      tamanho: 5,
      limiteDoNumero: null,
      enviadosHojeNoNumero: 0,
      tetoDiarioDaCampanha: 10,
      tetoHorarioDaCampanha: 8,
      enviadasHojeNaCampanha: 0,
      enviadasNaHoraNaCampanha: 0,
    };
    expect(tetoDaTransmissao(base)).toEqual({ cabe: true });
    expect(tetoDaTransmissao({ ...base, enviadasHojeNaCampanha: 6 })).toEqual({ cabe: false, de: "campanha", livre: 4 });
    expect(tetoDaTransmissao({ ...base, enviadasNaHoraNaCampanha: 4 })).toEqual({ cabe: false, de: "campanha", livre: 4 });
    expect(tetoDaTransmissao({ ...base, enviadasHojeNaCampanha: 99 })).toEqual({ cabe: false, de: "campanha", livre: 0 });
  });
});
