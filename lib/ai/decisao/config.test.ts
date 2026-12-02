import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  gravarConfigDoJev,
  idDaTarefaSchema,
  lerConfigDoJev,
  mesclar,
  type MudancaDaConfig,
  type TarefaGravada,
} from "@/lib/ai/decisao/config";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const CONSENT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };

describe("lerConfigDoJev", () => {
  it("without stored settings, disabled in observation mode", () => {
    const off = { ligado: false, modo: "observacao", modo_roteador: "comparacao", origem: "typesafe", aceite: null };
    expect(lerConfigDoJev({})).toEqual(off);
    expect(lerConfigDoJev(null)).toEqual(off);
  });

  it("an absent origin uses the existing direct-TypeSafe path; a stored origin is read", () => {
    expect(lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT } }).origem).toBe("typesafe");
    expect(lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT, origem: "openrouter" } }).origem).toBe("openrouter");


    expect(lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT, origem: "outra" } }).origem).toBe("typesafe");
    expect(lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT, origem: "outra" } }).ligado).toBe(false);
  });

  it("reads stored settings", () => {
    const c = lerConfigDoJev({ jev: { ligado: true, modo: "decide", aceite: CONSENT } });
    expect(c.ligado).toBe(true);
    expect(c.modo).toBe("decide");
  });

  it.each([
    ["modo desconhecido", { ligado: true, modo: "turbo", aceite: CONSENT }],
    ["ligado não-booleano", { ligado: "sim", aceite: CONSENT }],
    ["aceite torto", { ligado: true, aceite: { em: "ontem", por: "eu" } }],
    ["jev não é objeto", "ligado"],


    ["ligado sem aceite", { ligado: true }],

    ["tarefas não é objeto", { ligado: true, aceite: CONSENT, tarefas: "clima" }],
    ["tarefas é lista", { ligado: true, aceite: CONSENT, tarefas: [{ estado: "decidindo" }] }],
  ])("%s → disabled without throwing", (_case, jev) => {
    expect(lerConfigDoJev({ jev }).ligado).toBe(false);
  });
});

type Row = { settings: Record<string, unknown> } | null;

function fakeAdmin(row: Row, writeRows = true) {
  const filters: Array<[string, unknown]> = [];
  const updates: Array<Record<string, unknown>> = [];
  const admin = {
    from: (table: string) => {
      expect(table).toBe("organizations");
      let op: "select" | "update" = "select";
      const chain = {
        select: () => chain,
        update: (patch: Record<string, unknown>) => {
          op = "update";
          updates.push(patch);
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        maybeSingle: async () =>
          op === "update"
            ? { data: writeRows ? { settings: updates.at(-1)?.settings } : null, error: null }
            : { data: row, error: null },
      };
      return chain;
    },
  };
  return { admin: admin as unknown as Parameters<typeof gravarConfigDoJev>[0]["admin"], filtros: filters, updates };
}

describe("gravarConfigDoJev", () => {
  it("merges without deleting other settings keys", async () => {
    const f = fakeAdmin({ settings: { branding: { nome: "X" }, llm: { provider: "anthropic" } } });
    const r = await gravarConfigDoJev({
      admin: f.admin,
      orgId: ORG,
      actorUserId: ADMIN,
      mudanca: { ligado: true, aceite: CONSENT },
      agora: new Date("2026-09-23T13:00:00.000Z"),
    });

    expect(r.ok).toBe(true);
    const recorded = f.updates[0]!.settings as Record<string, unknown>;
    expect(recorded.branding).toEqual({ nome: "X" });
    expect(recorded.llm).toEqual({ provider: "anthropic" });
    expect(recorded.jev).toMatchObject({
      ligado: true,
      modo: "observacao",
      aceite: CONSENT,
      alterado_em: "2026-09-23T13:00:00.000Z",
      alterado_por: ADMIN,
    });
  });

  it("all reads and writes are scoped to the session organization", async () => {
    const f = fakeAdmin({ settings: {} });
    await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { modo: "decide" } });
    expect(f.filtros).toEqual([
      ["id", ORG],
      ["id", ORG],
    ]);
  });

  it("refuses enabling without consent and writes nothing", async () => {
    const f = fakeAdmin({ settings: {} });
    const r = await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { ligado: true } });
    expect(r).toEqual({ ok: false, motivo: "config_invalida" });
    expect(f.updates).toEqual([]);
  });

  it("zero written rows does not become success", async () => {
    const f = fakeAdmin({ settings: {} }, false);
    const r = await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { modo: "decide" } });
    expect(r).toEqual({ ok: false, motivo: "escrita_recusada" });
  });

  it("does not create a nonexistent organization", async () => {
    const f = fakeAdmin(null);
    const r = await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { modo: "decide" } });
    expect(r).toEqual({ ok: false, motivo: "leitura_falhou" });
    expect(f.updates).toEqual([]);
  });
});

describe("lerConfigDoJev — per task", () => {
  const ENABLED = { ligado: true, modo: "decide", aceite: CONSENT };
  const STORED = { estado: "decidindo", alterado_em: "2026-09-24T10:00:00.000Z", alterado_por: ADMIN };
  const GARBAGE = [
    ["estado desconhecido", { estado: "turbo" }],
    ["carimbo torto", { estado: "decidindo", alterado_por: "eu" }],
    ["tarefa não é objeto", "decidindo"],
    ["tarefa nula", null],
  ] as const;

  it.each(idDaTarefaSchema.options.flatMap((id) => GARBAGE.map(([caseValue, garbage]) => [id, caseValue, garbage] as const)))(
    "%s with %s: only that task is disabled; switch, `modo` and other tasks remain",
    (id, _case, garbage) => {
      const otherItems = Object.fromEntries(idDaTarefaSchema.options.filter((o) => o !== id).map((o) => [o, STORED]));
      const c = lerConfigDoJev({ jev: { ...ENABLED, tarefas: { ...otherItems, [id]: garbage } } });
      expect(c.ligado).toBe(true);
      expect(c.modo).toBe("decide");
      expect(c.aceite).toEqual(CONSENT);
      expect(c.tarefas).toEqual({ ...otherItems, [id]: { estado: "desligada" } });
    },
  );

  it("a bad task does not remove a good one: newer-version key discarded, sentiment retained", () => {
    const c = lerConfigDoJev({
      jev: { ...ENABLED, tarefas: { clima: { estado: "observando" }, futura: { estado: "decidindo" } } },
    });
    expect(c.tarefas).toEqual({ clima: { estado: "observando" } });
  });

  it("wave 1 consent without scope or version remains valid", () => {
    expect(lerConfigDoJev({ jev: ENABLED }).aceite).toEqual(CONSENT);
    expect(lerConfigDoJev({ jev: { ...ENABLED, aceite: { ...CONSENT, alcance: "mensagem", versao: 1 } } }).ligado).toBe(
      true,
    );
  });
});

describe("gravarConfigDoJev — deep `tarefas` merge", () => {
  const STORED = { estado: "decidindo", alterado_em: "2026-09-24T10:00:00.000Z", alterado_por: ADMIN };
  const NOW = new Date("2026-09-25T13:00:00.000Z");

  it("changing the switch does not erase any task state", async () => {
    const f = fakeAdmin({ settings: { jev: { ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: STORED } } } });
    const r = await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { ligado: false }, agora: NOW });
    expect(r.ok).toBe(true);
    const jev = (f.updates[0]!.settings as { jev: Record<string, unknown> }).jev;
    expect(jev.ligado).toBe(false);
    expect(jev.tarefas).toEqual({ clima: STORED });
  });

  it("changing a task stamps only it; sentiment mirrors `modo` for the previous image", async () => {
    const f = fakeAdmin({ settings: { jev: { ligado: true, modo: "observacao", aceite: CONSENT } } });
    await gravarConfigDoJev({
      admin: f.admin,
      orgId: ORG,
      actorUserId: ADMIN,
      mudanca: { tarefas: { clima: "decidindo" } },
      agora: NOW,
    });
    const jev = (f.updates[0]!.settings as { jev: Record<string, unknown> }).jev;
    expect(jev.modo).toBe("decide");
    expect(jev.tarefas).toEqual({
      clima: { estado: "decidindo", alterado_em: NOW.toISOString(), alterado_por: ADMIN },
    });
  });

  it("wave 1 `modo` also writes the sentiment task", async () => {
    const f = fakeAdmin({ settings: { jev: { ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: STORED } } } });
    await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { modo: "observacao" }, agora: NOW });
    const jev = (f.updates[0]!.settings as { jev: Record<string, unknown> }).jev;
    expect(jev.modo).toBe("observacao");
    expect(jev.tarefas).toMatchObject({ clima: { estado: "observando" } });
  });

  it("disabling only sentiment does not invent `modo`: the previous image retains the old value", async () => {
    const f = fakeAdmin({ settings: { jev: { ligado: true, modo: "decide", aceite: CONSENT } } });
    await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { tarefas: { clima: "desligada" } } });
    const jev = (f.updates[0]!.settings as { jev: Record<string, unknown> }).jev;
    expect(jev.modo).toBe("decide");
    expect(jev.tarefas).toMatchObject({ clima: { estado: "desligada" } });
  });

  it("changing one task never erases another (merge with a second fake task)", () => {
    const stored: TarefaGravada = { estado: "desligada", alterado_em: "2026-09-24T10:00:00.000Z", alterado_por: ADMIN };
    const tasks = { clima: stored, segunda: stored };
    const current = { ...lerConfigDoJev({ jev: { ligado: true, modo: "decide", aceite: CONSENT } }), tarefas: tasks };
    const nextValue = mesclar(current, { tarefas: { clima: "observando" } }, { em: NOW.toISOString(), por: ADMIN });
    expect(nextValue).toMatchObject({
      modo: "observacao",
      tarefas: { clima: { estado: "observando", alterado_em: NOW.toISOString() }, segunda: stored },
    });
  });

  const pairs = idDaTarefaSchema.options.flatMap((a) =>
    idDaTarefaSchema.options.filter((b) => b !== a).map((b) => [a, b] as const),
  );
  it.skipIf(pairs.length === 0)("changing one task never erases another", async () => {
    for (const [changed, other] of pairs) {
      const f = fakeAdmin({
        settings: { jev: { ligado: true, aceite: CONSENT, tarefas: { [other]: STORED } } },
      });
      await gravarConfigDoJev({
        admin: f.admin,
        orgId: ORG,
        actorUserId: ADMIN,
        mudanca: { tarefas: { [changed]: "observando" } },
        agora: NOW,
      });
      const jev = (f.updates[0]!.settings as { jev: { tarefas: Record<string, unknown> } }).jev;
      expect(jev.tarefas[other], `mudar ${changed} apagou ${other}`).toEqual(STORED);
    }
  });

  it("a newer-version task survives writes from this version (rollback editing Jev)", async () => {
    const FROM_NEW_VERSION = { estado: "desligada", campo_novo: 1 };
    const cases: Array<[MudancaDaConfig, string]> = [
      [{ ligado: false }, "decidindo"],
      [{ tarefas: { clima: "observando" } }, "observando"],
    ];
    for (const [change, sentiment] of cases) {
      const f = fakeAdmin({
        settings: { jev: { ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: STORED, futura: FROM_NEW_VERSION } } },
      });
      const r = await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: change, agora: NOW });
      expect(r.ok).toBe(true);
      const jev = (f.updates[0]!.settings as { jev: { tarefas: Record<string, unknown> } }).jev;
      expect(jev.tarefas.futura, `${JSON.stringify(change)} apagou a tarefa da versão nova`).toEqual(FROM_NEW_VERSION);
      expect(jev.tarefas.clima).toMatchObject({ estado: sentiment });
    }
  });

  it("no stored task means no `tarefas` write", async () => {
    const f = fakeAdmin({ settings: {} });
    await gravarConfigDoJev({ admin: f.admin, orgId: ORG, actorUserId: ADMIN, mudanca: { ligado: true, aceite: CONSENT } });
    expect((f.updates[0]!.settings as { jev: Record<string, unknown> }).jev).not.toHaveProperty("tarefas");
  });
});

const wave1Schema = z
  .object({
    ligado: z.boolean().default(false),
    modo: z.enum(["observacao", "decide"]).default("observacao"),
    aceite: z.object({ em: z.string().datetime(), por: z.string().uuid() }).nullable().default(null),
    alterado_em: z.string().datetime().optional(),
    alterado_por: z.string().uuid().optional(),
  })
  .refine((c) => !c.ligado || c.aceite !== null);

describe("rollback to the wave 1 image", () => {
  it("the previous image reads this write: enabled, same `modo`, no error", async () => {
    const f = fakeAdmin({ settings: {} });
    await gravarConfigDoJev({
      admin: f.admin,
      orgId: ORG,
      actorUserId: ADMIN,
      mudanca: { ligado: true, aceite: { ...CONSENT, alcance: "mensagem" }, tarefas: { clima: "decidindo" } },
    });
    const recorded = (f.updates[0]!.settings as { jev: unknown }).jev;
    const inOldImage = wave1Schema.safeParse(recorded);
    expect(inOldImage.success).toBe(true);
    expect(inOldImage.data).toMatchObject({ ligado: true, modo: "decide", aceite: CONSENT });

    expect(inOldImage.data).not.toHaveProperty("tarefas");
  });

  it("the first click on the old image removes `tarefas`; returning uses its stored sentiment `modo`", () => {
    const before = { ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "decidindo" } } };

    const byOldCard = { ...wave1Schema.parse(before), modo: "observacao" };
    const c = lerConfigDoJev({ jev: byOldCard });
    expect(c.tarefas).toBeUndefined();
    expect(c.modo).toBe("observacao");
    expect(c.ligado).toBe(true);
  });
});
