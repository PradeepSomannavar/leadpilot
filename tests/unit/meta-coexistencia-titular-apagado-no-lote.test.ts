import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  contato: null as { id: string; phone_number: string | null; is_anonymized?: boolean } | null,
  lote: { data: [] as unknown, error: null as { message: string } | null },
  individual: { data: false as unknown, error: null as { message: string } | null },
  gravacoes: [] as Array<{ payload: Record<string, unknown>; filtros: Array<[string, unknown]> }>,
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => state.contato,
  encontrarContatoPorTelefoneComAnonimizacao: async () => state.contato,
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehNumeroInternoDeAviso: async () => false,
  registrarMensagemIgnorada: async () => undefined,
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({ marcarConversaComMensagem: async () => undefined }));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({ pausarIaPorAtendimentoManual: async () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

import { ingestMetaAppContactSync } from "@/lib/channels/meta/ingest";
import {
  MOTIVO_CONTATO_ANONIMIZADO,
  MOTIVO_TITULAR_APAGADO,
  perguntarTitularesApagadosNoLote,
  telefonesDoLote,
} from "@/lib/channels/meta/titular-apagado";
import type { AppContactSyncEvent } from "@/lib/channels/meta/webhook";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";


const PHONE = "5519999999999";
const OTHER = "5519988887777";
const WITHOUT_NONO = phoneLookupVariants(OTHER).sort((a, b) => a.length - b.length)[0]!;

function event(phone: string, name = "Ana Souza"): AppContactSyncEvent {
  return {
    kind: "app_contact_sync",
    wabaId: "waba-1",
    phoneNumberId: "phone-1",
    phone,
    name,
    action: "add",
  };
}

function adminFalse(orgOfSession = "org-1"): SupabaseClient {
  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({
          data: { id: "session-1", organization_id: orgOfSession },
          error: null,
        }),
      };
      return chain;
    }
    if (table === "contacts") {
      return {
        update: (payload: Record<string, unknown>) => {
          const record = { payload, filtros: [] as Array<[string, unknown]> };
          state.gravacoes.push(record);
          const chain: Record<string, unknown> = {
            eq: (column: string, value: unknown) => {
              record.filtros.push([column, value]);
              return chain;
            },
            then: (ok: (v: unknown) => unknown) => ok({ data: null, error: null }),
          };
          return chain;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    state.rpcs.push({ name, args });
    if (name === "fn_titulares_apagados_a_pedido") return state.lote;
    if (name === "fn_titular_apagado_a_pedido") return state.individual;
    if (name === "fn_upsert_wa_contact") return { data: "contact-1", error: null };
    return { data: null, error: null };
  };
  return { from, rpc } as unknown as SupabaseClient;
}

const OWNER = { organizationId: "org-1" } as never;
const calls = (nameLocal: string) => state.rpcs.filter((r) => r.name === nameLocal);
const createdContact = () => calls("fn_upsert_wa_contact").length;

beforeEach(() => {
  state.rpcs = [];
  state.contato = null;
  state.lote = { data: [], error: null };
  state.individual = { data: false, error: null };
  state.gravacoes = [];
});

describe("perguntarTitularesApagadosNoLote", () => {
  it("canonicalizes, takes duplicates and makes ONE query with the entire batch", async () => {
    state.lote = { data: [canonicalPhoneBR(PHONE)], error: null };

    const r = await perguntarTitularesApagadosNoLote(adminFalse(), "org-1", [
      PHONE,
      PHONE,
      OTHER,
      "",
    ]);

    expect(calls("fn_titulares_apagados_a_pedido")).toHaveLength(1);
    expect(state.rpcs[0]?.args).toMatchObject({
      p_org: "org-1",
      p_telefones: [canonicalPhoneBR(PHONE), canonicalPhoneBR(OTHER)],
    });
    expect([...r.apagados]).toEqual([canonicalPhoneBR(PHONE)]);
    expect(r.erro).toBeUndefined();
  });

  it("lot without phone doesn't consult anything", async () => {
    const r = await perguntarTitularesApagadosNoLote(adminFalse(), "org-1", []);

    expect(state.rpcs).toEqual([]);
    expect([...r.apagados]).toEqual([]);
  });

  it("error and response outside the contract did NOT see 'no one deleted' in silence", async () => {
    state.lote = { data: null, error: { message: "boom" } };
    const withError = await perguntarTitularesApagadosNoLote(adminFalse(), "org-1", [PHONE]);
    expect(withError.erro).toBe("boom");

    state.lote = { data: null, error: null };
    const withoutList = await perguntarTitularesApagadosNoLote(adminFalse(), "org-1", [PHONE]);
    expect(withoutList.erro).toBe("response without a list");
  });

  it("phonesDoLote resolves variants for the canonical form of CRM", () => {
    expect(telefonesDoLote([OTHER, WITHOUT_NONO])).toEqual([canonicalPhoneBR(OTHER)]);
  });
});

describe("synchronizing contacts with the batch already responded to", () => {
  it("holder's number deleted: ignore, do not create and DO NOT ask again for contact", async () => {
    const deleted = new Set([canonicalPhoneBR(PHONE)]);

    const r = await ingestMetaAppContactSync(adminFalse(), event(PHONE), OWNER, deleted);


    expect(createdContact()).toBe(0);
    expect(state.gravacoes).toEqual([]);
    expect(r).toEqual({ status: "ignored", reason: MOTIVO_TITULAR_APAGADO });

    expect(calls("fn_titular_apagado_a_pedido")).toEqual([]);
  });

  it("normal contact syncs the same, and 5 contacts cost ONE consultation in total", async () => {
    const phones = [PHONE, OTHER, "5519977776666", "5519966665555", "5519955554444"];
    const admin = adminFalse();

    const batch = await perguntarTitularesApagadosNoLote(admin, "org-1", phones);
    const outcomes = [];
    for (const phone of phones) {
      outcomes.push(await ingestMetaAppContactSync(admin, event(phone, "Ana Souza"), OWNER, batch.apagados));
    }

    expect(calls("fn_titulares_apagados_a_pedido")).toHaveLength(1);
    expect(calls("fn_titular_apagado_a_pedido")).toEqual([]);
    expect(createdContact()).toBe(5);
    expect(outcomes.every((d) => d.status === "synced")).toBe(true);

    expect(state.gravacoes.map((g) => g.payload)).toEqual(
      phones.map(() => ({ address_book_name: "Ana Souza" })),
    );
    expect(state.gravacoes[0]?.filtros).toContainEqual(["is_anonymized", false]);
  });

  it("ALREADY anonymized form that is still found by number: ignore, no name and no phone number", async () => {
    state.contato = { id: "contact-antigo", phone_number: null, is_anonymized: true };

    const r = await ingestMetaAppContactSync(adminFalse(), event(PHONE), OWNER, new Set());

    expect(createdContact()).toBe(0);
    expect(state.gravacoes).toEqual([]);
    expect(r).toEqual({ status: "ignored", reason: MOTIVO_CONTATO_ANONIMIZADO });
  });

  it("existing normal record continues to receive the name of the agenda", async () => {
    state.contato = { id: "contact-1", phone_number: canonicalPhoneBR(OTHER), is_anonymized: false };

    const r = await ingestMetaAppContactSync(adminFalse(), event(OTHER), OWNER, new Set());

    expect(r).toEqual({ status: "synced", contactId: "contact-1" });

    expect(calls("fn_upsert_wa_contact")[0]?.args).toMatchObject({
      p_phone: canonicalPhoneBR(OTHER),
    });
    expect(state.gravacoes[0]?.payload).toEqual({ address_book_name: "Ana Souza" });
  });

  it("another organization: the question goes with the SESSION organization, and the number there is not skipped", async () => {
    state.lote = { data: [], error: null };
    const admin = adminFalse("org-2");

    const batch = await perguntarTitularesApagadosNoLote(admin, "org-2", [PHONE]);
    const r = await ingestMetaAppContactSync(admin, event(PHONE), { organizationId: "org-2" } as never, batch.apagados);

    expect(calls("fn_titulares_apagados_a_pedido")[0]?.args).toMatchObject({ p_org: "org-2" });
    expect(r.status).toBe("synced");
    expect(calls("fn_upsert_wa_contact")[0]?.args).toMatchObject({ p_org: "org-2" });
  });

  it("batch with error: falls into the individual question, failed closed, and NOT to the queue", async () => {
    const batch = await perguntarTitularesApagadosNoLote(
      { rpc: async () => ({ data: null, error: { message: "sem função" } }) } as unknown as SupabaseClient,
      "org-1",
      [PHONE, OTHER],
    );
    expect(batch.erro).toBe("sem função");



    const withoutBatch = batch.erro ? undefined : batch.apagados;
    state.individual = { data: null, error: { message: "boom" } };
    const first = await ingestMetaAppContactSync(adminFalse(), event(PHONE), OWNER, withoutBatch);
    state.individual = { data: false, error: null };
    const second = await ingestMetaAppContactSync(adminFalse(), event(OTHER), OWNER, withoutBatch);

    expect(first.status).toBe("failed");
    expect(second.status).toBe("synced");
    expect(createdContact()).toBe(1);
  });
});

describe("idempotence", () => {
  it("the same batch run twice gives the same result", async () => {
    state.lote = { data: [canonicalPhoneBR(PHONE)], error: null };
    const admin = adminFalse();
    const batch = await perguntarTitularesApagadosNoLote(admin, "org-1", [PHONE, OTHER]);

    const firstLocal = [];
    for (const phone of [PHONE, OTHER]) {
      firstLocal.push(await ingestMetaAppContactSync(admin, event(phone), OWNER, batch.apagados));
    }
    const afterOfFirst = createdContact();
    state.rpcs = [];

    const secondLocal = [];
    for (const phone of [PHONE, OTHER]) {
      secondLocal.push(await ingestMetaAppContactSync(admin, event(phone), OWNER, batch.apagados));
    }

    expect(secondLocal).toEqual(firstLocal);
    expect(secondLocal[0]).toEqual({ status: "ignored", reason: MOTIVO_TITULAR_APAGADO });
    expect(afterOfFirst).toBe(1);
    expect(createdContact()).toBe(1);
  });
});
