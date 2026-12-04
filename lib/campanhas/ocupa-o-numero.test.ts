import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({ knobs: { timezone: "America/Sao_Paulo" }, numberActivatedAt: null }),
  loadPacingState: async () => {
    throw new Error("a rodada deste teste não chega ao rodízio");
  },
  recordSend: async () => undefined,
}));

import { rodarEmRajada, type DesfechoDeUm } from "@/lib/campanhas/rajada";
import { ocupaONumero, rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

const r = (detail: string, completed = 0) => ({ concluidas: completed, detalhe: detail });

describe("ocupaONumero", () => {
  it.each(["ritmo:teto_diario", "ritmo:teto_horario", "ritmo:intervalo", "ritmo:fora_da_janela"])(
    "campaign-specific pacing veto (%s) frees the number for the next campaign",
    (detail) => {
      expect(ocupaONumero(r(detail))).toBe(false);
    },
  );

  it("campaigns waiting only for next_attempt_at leave the number free", () => {
    expect(ocupaONumero(r("aguardando"))).toBe(false);
  });

  it("completed campaigns leave the number free", () => {
    expect(ocupaONumero(r("concluida", 1))).toBe(false);
    expect(ocupaONumero(r("ja_concluida"))).toBe(false);
  });

  it.each([
    "enviado:queued:principal",
    "canal:sem_numero_livre",
    "pulado:opt_out",
    "pulado:suprimido",
    "ja_reservado",
    "erro_na_reserva:timeout",
  ])("campaigns that used the number or hit a channel veto occupy it (%s)", (detail) => {
    expect(ocupaONumero(r(detail))).toBe(true);
  });
});

describe("round with two campaigns sharing a number", () => {
  const CHANNEL = "canal-unico";
  const NOW = new Date("2026-10-20T14:00:00.000Z");
  const TODAY_EARLY = "2026-10-20T12:37:00.000Z";

  type Row = Record<string, unknown>;


  function fakeAdmin(tables: Record<string, Row[]>) {
    const from = (table: string) => {
      const filters: Array<(l: Row) => boolean> = [];
      let limit = Infinity;
      let patch: Row | null = null;
      const resolve = () => {
        const rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l))).slice(0, limit);
        if (patch) for (const l of rows) Object.assign(l, patch);
        return { data: rows, error: null, count: rows.length };
      };
      const b: Record<string, unknown> = new Proxy(
        {},
        {
          get(_target, method) {
            switch (method) {
              case "then":
                return (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok);
              case "maybeSingle":
                return async () => ({ data: resolve().data[0] ?? null, error: null });
              case "update":
                return (p: Row) => ((patch = p), b);
              case "eq":
                return (column: string, value: unknown) => {
                  if (column === "organizations.status") filters.push((l) => (l.organizations as Row).status === value);
                  else filters.push((l) => l[column] === value);
                  return b;
                };
              case "in":
                return (column: string, values: unknown[]) => (filters.push((l) => values.includes(l[column])), b);
              case "gte":
                return (column: string, value: string) => (filters.push((l) => String(l[column] ?? "") >= value), b);
              case "not":
                return (column: string) => (filters.push((l) => l[column] != null), b);
              case "limit":
                return (n: number) => ((limit = n), b);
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

  const campaign = (id: string, startedAt: string, dailyLimit: number | null): Row => ({
    id,
    organization_id: "org-1",
    channel_session_id: CHANNEL,
    name: id,
    message_body: "oi",
    content_version: 1,
    intervalo_segundos: null,
    janela_inicio_hora: null,
    janela_fim_hora: null,
    teto_diario: dailyLimit,
    teto_horario: null,
    status: "running",
    started_at: startedAt,
    organizations: { status: "active" },
  });

  const contact = (blocked = false) => ({
    id: "contato-1",
    name: "Ana",
    display_name: null,
    phone_number: "+5581999990000",
    is_blocked: blocked,
    is_personal: false,
    is_anonymized: false,
    consent: null,
  });


  function scenario(pendingOfOld: Row) {
    return fakeAdmin({
      campaigns: [campaign("antiga", "2026-10-20T11:00:00.000Z", 1), campaign("seguinte", "2026-10-20T11:00:04.000Z", null)],
      campaign_recipients: [
        { id: "r-enviado", campaign_id: "antiga", status: "sent", sent_at: TODAY_EARLY, contact_id: "contato-1", contacts: contact() },
        { id: "r-pendente", campaign_id: "antiga", status: "pending", sent_at: null, ...pendingOfOld },
      ],
    });
  }

  it("⭐ oldest campaign at its own daily limit lets the next campaign be evaluated", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario({ contact_id: "contato-1", contacts: contact() }), NOW);
    expect(r.detalhe).toContain("antiga:ritmo:teto_diario");
    expect(r.detalhe).toContain("seguinte:concluida");
  });

  it("⭐ using the number holds the next campaign until another round", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario({ contact_id: "contato-1", contacts: contact(true) }), NOW);
    expect(r.detalhe).toMatch(/antiga:pulado:/);
    expect(r.detalhe).not.toContain("seguinte:");
  });
});

describe("FAST campaigns follow the same rule", () => {
  const burst = (pending: number, outcome: DesfechoDeUm, onComplete: DesfechoDeUm) => {
    let clock = 0;
    const queue = Array.from({ length: pending }, (_, i) => i);
    return rodarEmRajada<number>(
      {
        buscarLote: async (n) => queue.splice(0, n),
        enviarUm: async () => outcome,
        aindaEmAndamento: async () => true,
        concluirSeAcabou: async () => onComplete,
        agora: () => clock,
        esperar: async (ms) => {
          clock += ms;
        },
      },
      { concorrencia: 4, intervaloEntreIniciosMs: 167, tamanhoDoLote: 24, prazoMs: 38_000 },
    );
  };
  const nothing = { enviadas: 0, pulados: 0, concluidas: 0 };

  it("⭐ at its own daily limit without sends: leaves the number free for the next campaign", async () => {
    const r = await burst(5, { ...nothing, detalhe: "ritmo:teto_diario" }, { ...nothing, detalhe: "aguardando" });
    expect(r.detalhe).toBe("ritmo:teto_diario");
    expect(ocupaONumero(r)).toBe(false);
  });

  it("nobody ready yet (future next_attempt_at): leaves the number free", async () => {
    const r = await burst(0, { ...nothing, detalhe: "enviado:sent:principal" }, { ...nothing, detalhe: "aguardando" });
    expect(r.detalhe).toBe("aguardando");
    expect(ocupaONumero(r)).toBe(false);
  });

  it("control: a burst that USED the number holds the next campaign", async () => {
    const r = await burst(
      3,
      { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" },
      { ...nothing, detalhe: "aguardando" },
    );
    expect(r.enviadas).toBe(3);
    expect(ocupaONumero(r)).toBe(true);
  });
});
