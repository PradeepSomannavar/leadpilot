import { describe, expect, it, vi } from "vitest";

import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { emPausaDeReentrada, pausaDeReentradaAte, type FatosDaReentrada } from "@/lib/followup/pausa-de-reentrada";
import {
  createSupabaseSilenceSweepDb,
  runSilenceSweep,
  type SilencePointer,
  type SilenceSweepDb,
} from "@/lib/followup/silence-sweep";

const NOW = new Date("2026-09-27T12:00:00.000Z");
const H = 3_600_000;
const PAUSE_48_H = 48 * 60;

describe("re-entry pause rule", () => {
  it("⭐ account for the latest between the end of registration and the last message", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - 60 * H, ultimaMensagemEm: NOW.getTime() - 20 * H };
    expect(pausaDeReentradaAte(facts, PAUSE_48_H)).toBe(NOW.getTime() + 28 * H);
    expect(emPausaDeReentrada(facts, PAUSE_48_H, NOW)).toBe(true);
  });

  it("without the last message, counts from the end of registration (the unanswered loop)", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - 2 * H, ultimaMensagemEm: null };
    expect(pausaDeReentradaAte(facts, PAUSE_48_H)).toBe(NOW.getTime() + 46 * H);
  });

  it("inclusive at the end: exactly on time, you can now enter", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - 48 * H, ultimaMensagemEm: NOW.getTime() - 48 * H };
    expect(emPausaDeReentrada(facts, PAUSE_48_H, NOW)).toBe(false);
    expect(emPausaDeReentrada(facts, PAUSE_48_H, new Date(NOW.getTime() - 1))).toBe(true);
  });

  it("With no pause configured, or no history in the stream, there is nothing to wait", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - H, ultimaMensagemEm: NOW.getTime() - H };
    expect(pausaDeReentradaAte(facts, 0)).toBeNull();
    expect(pausaDeReentradaAte(undefined, PAUSE_48_H)).toBeNull();
  });
});

describe("trigger contract", () => {
  it("accepts the pause in the silence trigger, with a ceiling of 90 days", () => {
    const base = { kind: "silence", params: { threshold_minutes: 60 }, cancel_on_reply: true };
    expect(triggerConfigSchema.safeParse(base).success).toBe(true);
    expect(triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 60, reentry_pause_minutes: 2880 } }).success).toBe(true);
    expect(triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 60, reentry_pause_minutes: -1 } }).success).toBe(false);
    expect(
      triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 60, reentry_pause_minutes: 90 * 24 * 60 + 1 } }).success,
    ).toBe(false);
  });
});

describe("silence sweep", () => {
  function sweepDb(opts: {
    pointer?: Partial<SilencePointer>;
    encerramentos?: Map<string, FatosDaReentrada>;
    comPessoa?: Set<string>;
  }) {
    const insert = vi.fn(async () => ({ inserted: true }));
    const loadClosuresDoFlow = vi.fn(async () => opts.encerramentos ?? new Map<string, FatosDaReentrada>());
    const loadContactsWithPersonInCommand = vi.fn(async () => opts.comPessoa ?? new Set<string>());
    const db: SilenceSweepDb = {
      loadActiveSilencePointers: async () => [
        {
          id: "ptr",
          organization_id: "org",
          active_version_id: "v1",
          threshold_minutes: 60,
          segments: [],
          ...opts.pointer,
        },
      ],
      loadSilentContactIds: async () => ["respondeu-agora", "nunca-passou", "encerrou-ha-tempo"],
      loadContatosComRetornoVivo: async () => new Set<string>(),
      loadContatosComInscricaoViva: async () => new Set<string>(),
      loadContactIdsEmCooldown: async () => new Set<string>(),
      loadEncerramentosDoFluxo: loadClosuresDoFlow,
      loadContatosComPessoaNoComando: loadContactsWithPersonInCommand,
      loadTriggerNode: async () => ({ id: "inicio", pedeAgente: false }),
      insertEnrollment: insert,
    };
    return { db, insert, loadEncerramentosDoFluxo: loadClosuresDoFlow, loadContatosComPessoaNoComando: loadContactsWithPersonInCommand };
  }
  const gateDb = { loadEnabledPublishedFollowupAgents: async () => [] };
  const registered = (insert: ReturnType<typeof vi.fn>) =>
    insert.mock.calls.map((c) => (c[0] as { contact_id: string }).contact_id).sort();

  const history = new Map<string, FatosDaReentrada>([
    ["respondeu-agora", { encerradaEm: NOW.getTime() - 2 * H, ultimaMensagemEm: NOW.getTime() - 2 * H }],
    ["encerrou-ha-tempo", { encerradaEm: NOW.getTime() - 72 * H, ultimaMensagemEm: NOW.getTime() - 72 * H }],
  ]);

  it("⭐ with a pause, whoever responded earlier is left out; those who have never passed and those who have already completed the break enter", async () => {
    const { db, insert } = sweepDb({ pointer: { reentry_pause_minutes: PAUSE_48_H }, encerramentos: history });
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(registered(insert)).toEqual(["encerrou-ha-tempo", "nunca-passou"]);
    expect(summary.skipped_reentry_pause).toBe(1);
    expect(summary.enrolled).toBe(2);
  });

  it("control: without pause, the three enter — and the history is not even consulted", async () => {
    const { db, insert, loadEncerramentosDoFluxo: loadClosuresDoFlow } = sweepDb({ encerramentos: history });
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(registered(insert)).toHaveLength(3);
    expect(summary.skipped_reentry_pause).toBe(0);
    expect(loadClosuresDoFlow).not.toHaveBeenCalled();
  });

  it("⭐ conversation with person in charge is not registered (default policy)", async () => {
    const { db, insert } = sweepDb({ comPessoa: new Set(["nunca-passou"]) });
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(registered(insert)).not.toContain("nunca-passou");
    expect(summary.skipped_human_owned).toBe(1);
  });

  it("control: flow with handoff_policy='allow' enrolls even with person in command", async () => {
    const { db, insert, loadContatosComPessoaNoComando: loadContactsWithPersonInCommand } = sweepDb({
      pointer: { handoff_policy: "allow" },
      comPessoa: new Set(["nunca-passou"]),
    });
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(registered(insert)).toContain("nunca-passou");
    expect(summary.skipped_human_owned).toBe(0);
    expect(loadContactsWithPersonInCommand).not.toHaveBeenCalled();
  });
});


function fakeSupabase(responses: unknown[][]) {
  const calls: { tabela: string; metodo: string; args: unknown[] }[] = [];
  let table = "";
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: responses.shift() ?? [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ tabela: table, metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  const client = {
    from: (t: string) => {
      table = t;
      return proxy;
    },
  };
  return { client: client as never, chamadas: calls };
}

describe("createSupabaseSilenceSweepDb — the PRODUCTION query", () => {
  const conversation = (contact: string, extra: Record<string, unknown>) => ({
    id: `conv-${contact}`,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    contact_id: contact,
    last_inbound_at: "2026-09-27T09:00:00.000Z",
    messages: [
      {
        organization_id: "org",
        contact_id: contact,
        conversation_id: `conv-${contact}`,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        sent_at: "2026-09-27T09:00:00.000Z",
      },
    ],
    contacts: { tags: [], is_blocked: false, ai_authorized_at: null, phone_number: null, force_human: false },
    sessao: { metadata: { ai_gate_mode: "open" } },
    organizations: { status: "active" },
    assignee_kind: null,
    bot_silenced_until: null,
    ...extra,
  });

  it("⭐ reads conversation vetoes: assumed, force_human and silenced AI count as person in charge", async () => {
    const { client, chamadas: calls } = fakeSupabase([
      [
        conversation("livre", {}),
        conversation("assumida", { assignee_kind: "user" }),
        conversation("forcada", {
          contacts: { tags: [], is_blocked: false, ai_authorized_at: null, phone_number: null, force_human: true },
        }),
        conversation("silenciada", { bot_silenced_until: new Date(Date.now() + H).toISOString() }),
      ],
    ]);
    const db = createSupabaseSilenceSweepDb(client);
    const silenciosos = await db.loadSilentContactIds("org", "2026-09-27T11:00:00.000Z", []);
    const select = String(calls.find((c) => c.metodo === "select")?.args[0]);

    expect(select).toContain("assignee_kind");
    expect(select).toContain("bot_silenced_until");
    expect(select).toContain("force_human");

    expect(silenciosos.sort()).toEqual(["assumida", "forcada", "livre", "silenciada"]);
    expect([...(await db.loadContatosComPessoaNoComando("org", silenciosos))].sort()).toEqual([
      "assumida",
      "forcada",
      "silenciada",
    ]);
  });

  it("⭐ history filters organization, flow and closed states, and adds the last message", async () => {
    const { client, chamadas: calls } = fakeSupabase([
      [conversation("respondeu", {})],
      [
        { contact_id: "respondeu", completed_at: "2026-09-27T09:00:00.000Z", updated_at: "2026-09-27T09:00:00.000Z" },
        { contact_id: "respondeu", completed_at: null, updated_at: "2026-09-20T09:00:00.000Z" },
      ],
    ]);
    const db = createSupabaseSilenceSweepDb(client);
    await db.loadSilentContactIds("org", "2026-09-27T11:00:00.000Z", []);
    const facts = await db.loadEncerramentosDoFluxo("org", "ptr", ["respondeu"]);

    const doHistory = calls.filter((c) => c.tabela === "followup_enrollments");
    expect(doHistory).toContainEqual(expect.objectContaining({ metodo: "eq", args: ["organization_id", "org"] }));
    expect(doHistory).toContainEqual(expect.objectContaining({ metodo: "eq", args: ["pointer_id", "ptr"] }));
    expect(doHistory).toContainEqual(
      expect.objectContaining({ metodo: "in", args: ["status", ["completed", "cancelled", "dead"]] }),
    );
    expect(facts.get("respondeu")).toEqual({
      encerradaEm: Date.parse("2026-09-27T09:00:00.000Z"),
      ultimaMensagemEm: Date.parse("2026-09-27T09:00:00.000Z"),
    });
  });

  it("query the history in batches: the contact list goes to the URL", async () => {
    const { client, chamadas: calls } = fakeSupabase([]);
    const ids = Array.from({ length: 250 }, (_, i) => `c-${i}`);
    await createSupabaseSilenceSweepDb(client).loadEncerramentosDoFluxo("org", "ptr", ids);

    const batches = calls.filter((c) => c.metodo === "in" && c.args[0] === "contact_id").map((c) => (c.args[1] as string[]).length);
    expect(batches).toEqual([100, 100, 50]);
  });

  it("flow carries pause and handoff policy", async () => {
    const { client } = fakeSupabase([
      [
        {
          id: "ptr",
          organization_id: "org",
          active_version_id: "v1",
          surface: "followup",
          handoff_policy: "cancel",
          trigger_config: { kind: "silence", params: { threshold_minutes: 60, reentry_pause_minutes: 2880 } },
        },
      ],
    ]);
    const [pointer] = await createSupabaseSilenceSweepDb(client).loadActiveSilencePointers();
    expect(pointer).toMatchObject({ reentry_pause_minutes: 2880, handoff_policy: "cancel" });
  });
});

describe("pause base: from the last SEND of the flow", () => {
  const pause24H = 24 * 60;

  it("⭐ closed 25 hours ago, customer wrote 20 minutes ago: based on shipping, you can enter", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - 25 * H, ultimaMensagemEm: NOW.getTime() - (20 * H) / 60 };
    expect(emPausaDeReentrada(facts, pause24H, NOW, "ultimo_envio")).toBe(false);

    expect(emPausaDeReentrada(facts, pause24H, NOW, "ultima_mensagem")).toBe(true);
    expect(emPausaDeReentrada(facts, pause24H, NOW)).toBe(true);
  });

  it("closed 2 hours ago: based on shipping, still on pause", () => {
    const facts: FatosDaReentrada = { encerradaEm: NOW.getTime() - 2 * H, ultimaMensagemEm: NOW.getTime() - (15 * H) / 60 };
    expect(emPausaDeReentrada(facts, pause24H, NOW, "ultimo_envio")).toBe(true);
  });

  it("the contract accepts both bases and rejects the other", () => {
    const base = { kind: "silence", params: { threshold_minutes: 10, reentry_pause_minutes: 1440 }, cancel_on_reply: true };
    for (const b of ["ultima_mensagem", "ultimo_envio"])
      expect(triggerConfigSchema.safeParse({ ...base, params: { ...base.params, reentry_pause_basis: b } }).success).toBe(true);
    expect(triggerConfigSchema.safeParse({ ...base, params: { ...base.params, reentry_pause_basis: "outra" } }).success).toBe(false);
  });

  it("sweep applies pointer base", async () => {
    const insert = vi.fn(async (row: { contact_id: string }) => ({ inserted: true }));
    const db: SilenceSweepDb = {
      loadActiveSilencePointers: async () => [
        { id: "ptr", organization_id: "org", active_version_id: "v1", threshold_minutes: 10, segments: [], reentry_pause_minutes: pause24H, reentry_pause_basis: "ultimo_envio" },
      ],
      loadSilentContactIds: async () => ["ontem", "hoje"],
      loadContatosComRetornoVivo: async () => new Set<string>(),
      loadContatosComInscricaoViva: async () => new Set<string>(),
      loadContactIdsEmCooldown: async () => new Set<string>(),
      loadEncerramentosDoFluxo: async () =>
        new Map<string, FatosDaReentrada>([
          ["ontem", { encerradaEm: NOW.getTime() - 25 * H, ultimaMensagemEm: NOW.getTime() - H / 3 }],
          ["hoje", { encerradaEm: NOW.getTime() - 2 * H, ultimaMensagemEm: NOW.getTime() - H / 3 }],
        ]),
      loadContatosComPessoaNoComando: async () => new Set<string>(),
      loadTriggerNode: async () => ({ id: "inicio", pedeAgente: false }),
      insertEnrollment: insert,
    };
    const summary = await runSilenceSweep({ db, gateDb: { loadEnabledPublishedFollowupAgents: async () => [] }, clock: () => NOW });
    expect(insert.mock.calls.map((c) => c[0].contact_id)).toEqual(["ontem"]);
    expect(summary.skipped_reentry_pause).toBe(1);
  });

  it("flow reading loads the base", async () => {
    const { client } = fakeSupabase([
      [
        {
          id: "ptr", organization_id: "org", active_version_id: "v1", surface: "followup", handoff_policy: "cancel",
          trigger_config: { kind: "silence", params: { threshold_minutes: 10, reentry_pause_minutes: 1440, reentry_pause_basis: "ultimo_envio" } },
        },
      ],
    ]);
    const [pointer] = await createSupabaseSilenceSweepDb(client).loadActiveSilencePointers();
    expect(pointer).toMatchObject({ reentry_pause_minutes: 1440, reentry_pause_basis: "ultimo_envio" });
  });
});
