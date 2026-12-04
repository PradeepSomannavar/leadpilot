import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { KIND_CANAL_PAUSADO } from "./canal-pausado";
import { fecharAvisoDePausaDoCanalArquivado, sincronizarAvisoDePausa } from "./central-de-pausa";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-10-07T15:42:00.000Z");
const CONTEXT = { autor: "Ana Silva", agora: NOW };

interface Item {
  id: string;
  organization_id: string;
  kind: string;
  status: string;
  severity?: string;
  title?: string;
  body: string | null;
  ref_kind?: string;
  ref_id?: string | null;
}

function database(state: {
  linha: Record<string, unknown> | null;
  itens: Item[];
  erroLeitura?: boolean;
  erroInsert?: { code: string; message: string };
}) {
  let next = 1;
  const customer = {
    from(table: string) {
      if (table === "channel_sessions") {
        const c: Record<string, unknown> = {
          select: () => c,
          eq: () => c,
          maybeSingle: async () =>
            state.erroLeitura
              ? { data: null, error: { message: "leitura quebrou" } }
              : { data: state.linha, error: null },
        };
        return c;
      }
      return items(state.itens, () => String(next++), state.erroInsert);
    },
  };
  return customer as unknown as SupabaseClient;
}

function items(target: Item[], id: () => string, errorInsert?: { code: string; message: string }) {
  let action: "select" | "insert" | "update" = "select";
  let payload: Record<string, unknown> = {};
  const filters: Array<[string, unknown]> = [];

  const matching = () =>
    target.filter((row) =>
      filters.every(([c, v]) => (row as unknown as Record<string, unknown>)[c] === v),
    );

  const execute = async (): Promise<{ data: unknown; error: { code?: string; message: string } | null }> => {
    if (action === "select") return { data: matching()[0] ?? null, error: null };
    if (action === "insert") {
      if (errorInsert) return { data: null, error: errorInsert };
      target.push({ id: `aviso-${id()}`, status: "open", body: null, ...payload } as Item);
      return { data: null, error: null };
    }
    const targets = matching();
    for (const rowLocal of targets) Object.assign(rowLocal, payload);
    return { data: targets[0] ? { id: targets[0].id } : null, error: null };
  };

  const c: Record<string, unknown> = {
    select: () => c,
    insert: (p: Record<string, unknown>) => {
      action = "insert";
      payload = p;
      return c;
    },
    update: (p: Record<string, unknown>) => {
      action = "update";
      payload = p;
      return c;
    },
    eq: (col: string, val: unknown) => {
      filters.push([col, val]);
      return c;
    },
    limit: () => c,
    maybeSingle: () => execute().then((r) => ({ data: r.data, error: r.error })),
    then: (ok?: unknown, failed?: unknown) => execute().then(ok as never, failed as never),
  };
  return c;
}

const rowOfChannel = (over: Record<string, unknown> = {}) => ({
  id: CHANNEL,
  organization_id: ORG,
  display_name: "Loja Centro",
  phone_number: "+5511999990000",
  archived_at: null,
  metadata: { disabled: true },
  ...over,
});

const itemOpen = (over: Partial<Item> = {}): Item => ({
  id: "aviso-1",
  organization_id: ORG,
  kind: KIND_CANAL_PAUSADO,
  ref_kind: "channel_session",
  ref_id: CHANNEL,
  status: "open",
  body: "«Loja Centro» está pausado desde 07/10/26, 12:42 — quem pausou foi Ana Silva.",
  ...over,
});

describe("Synchronize pause notice", () => {
  it("Pausing OPENS a canonical item pointing to the channel", async () => {
    const itemsLocal: Item[] = [];
    const db = database({ linha: rowOfChannel(), itens: itemsLocal });

    const outcome = await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT);

    expect(outcome).toBe("aberto");
    expect(itemsLocal).toHaveLength(1);
    expect(itemsLocal[0]).toMatchObject({
      organization_id: ORG,
      kind: KIND_CANAL_PAUSADO,
      severity: "warn",
      status: "open",
      ref_kind: "channel_session",
      ref_id: CHANNEL,
    });
    expect(itemsLocal[0]!.body).toContain("Loja Centro");
    expect(itemsLocal[0]!.body).toContain("Ana Silva");
  });

  it("Pausing again with an open item does NOT create a second one", async () => {
    const itemsLocal2 = [itemOpen()];
    const db = database({ linha: rowOfChannel(), itens: itemsLocal2 });

    const outcomeLocal = await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT);

    expect(outcomeLocal).toBe("atualizado");
    expect(itemsLocal2).toHaveLength(1);
    expect(itemsLocal2[0]!.status).toBe("open");
    expect(itemsLocal2[0]!.body).toContain("Ana Silva");
  });

  it("Resuming RESOLVES the item without clicking, with visible `reativado` reason", async () => {
    const itemsLocal3 = [itemOpen()];
    const db = database({ linha: rowOfChannel({ metadata: {} }), itens: itemsLocal3 });

    const outcomeLocal2 = await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT);

    expect(outcomeLocal2).toBe("resolvido");
    expect(itemsLocal3).toHaveLength(1);
    expect(itemsLocal3[0]!.status).toBe("resolved");
    expect(itemsLocal3[0]!.body).toContain("Resolved by the system: the channel was reactivated.");
    expect(itemsLocal3[0]!.body).toContain("quem pausou foi Ana Silva");
  });

  it("Resuming without an open item returns `sem_mudanca`, creating no notice", async () => {
    const db = database({ linha: rowOfChannel({ metadata: {} }), itens: [] });
    expect(await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT)).toBe(
      "sem_mudanca",
    );
  });

  it("A DELETED channel row with an open item resolves with `canal_arquivado`", async () => {
    const itemsLocal4 = [itemOpen()];
    const db = database({ linha: null, itens: itemsLocal4 });

    const outcomeLocal3 = await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT);

    expect(outcomeLocal3).toBe("resolvido");
    expect(itemsLocal4[0]!.status).toBe("resolved");
    expect(itemsLocal4[0]!.body).toContain("Resolved by the system: the channel was archived.");
  });

  it("A paused channel later ARCHIVED outside Connections resolves with `canal_arquivado`", async () => {
    const itemsLocal5 = [itemOpen()];
    const db = database({ linha: rowOfChannel({ archived_at: NOW.toISOString() }), itens: itemsLocal5 });

    expect(await fecharAvisoDePausaDoCanalArquivado(db, { id: CHANNEL, organization_id: ORG })).toBe(
      "resolvido",
    );
    expect(itemsLocal5[0]!.status).toBe("resolved");
    expect(itemsLocal5[0]!.body).toContain("Resolved by the system: the channel was archived.");
  });

  it("A missing row without an item does nothing", async () => {
    const db = database({ linha: null, itens: [] });
    expect(await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT)).toBe(
      "sem_mudanca",
    );
  });

  it("INSERT losing a race with unique-index 23505 returns `sem_mudanca`, not `falhou`", async () => {
    const db = database({ linha: rowOfChannel(), itens: [], erroInsert: { code: "23505", message: "duplicate key" } });
    expect(await sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT)).toBe(
      "sem_mudanca",
    );
  });

  it("Read errors return `falhou` and NEVER throw", async () => {
    const db = database({ linha: null, itens: [], erroLeitura: true });
    await expect(
      sincronizarAvisoDePausa(db, { id: CHANNEL, organization_id: ORG }, CONTEXT),
    ).resolves.toBe("falhou");
  });
});
