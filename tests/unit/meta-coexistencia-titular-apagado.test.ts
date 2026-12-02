import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  apagado: { data: false, error: null } as { data: unknown; error: { message: string } | null },
}));

vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => null,
  encontrarContatoPorTelefoneComAnonimizacao: async () => null,
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehNumeroInternoDeAviso: async () => false,
  registrarMensagemIgnorada: async () => undefined,
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({ marcarConversaComMensagem: async () => undefined }));
vi.mock("@/lib/escalacao/atendimento-manual", () => ({ pausarIaPorAtendimentoManual: async () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

import { ingestMetaAppContactSync } from "@/lib/channels/meta/ingest";
import type { AppContactSyncEvent } from "@/lib/channels/meta/webhook";

function adminFalse(): SupabaseClient {
  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({ data: { id: "session-1", organization_id: "org-1" }, error: null }),
      };
      return chain;
    }
    if (table === "contacts") {
      return {
        update: () => {
          const chain: Record<string, unknown> = {
            eq: () => chain,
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
    if (name === "fn_titular_apagado_a_pedido") return state.apagado;
    if (name === "fn_upsert_wa_contact") return { data: "contact-novo", error: null };
    return { data: null, error: null };
  };
  return { from, rpc } as unknown as SupabaseClient;
}


const CONTACT_OF_CALENDAR: AppContactSyncEvent = {
  kind: "app_contact_sync",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
  phone: "5519999999999",
  name: "Ana Souza",
  action: "add",
};

const OWNER = { organizationId: "org-1" } as never;

const notCreatedContact = () =>
  expect(state.rpcs.filter((r) => r.name === "fn_upsert_wa_contact")).toEqual([]);

beforeEach(() => {
  state.rpcs = [];
  state.apagado = { data: false, error: null };
});

describe("smb_app_state_sync and holder deleted on request", () => {
  it("holder deleted: ignores and does not recreate the contact", async () => {
    state.apagado = { data: true, error: null };

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_OF_CALENDAR, OWNER);

    notCreatedContact();
    expect(r).toEqual({ status: "ignored", reason: "titular_apagado_a_pedido" });

    expect(state.rpcs.find((x) => x.name === "fn_titular_apagado_a_pedido")?.args).toMatchObject({
      p_org: "org-1",
      p_telefone: "+5519999999999",
      p_lid: null,
    });
  });

  it("the question fails: failed closed, without creating contact", async () => {
    state.apagado = { data: null, error: { message: "boom" } };

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_OF_CALENDAR, OWNER);

    notCreatedContact();
    expect(r.status).toBe("failed");
  });

  it("response without boolean: failure closed, without creating contact", async () => {
    state.apagado = { data: null, error: null };

    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_OF_CALENDAR, OWNER);

    notCreatedContact();
    expect(r.status).toBe("failed");
  });

  it("control: undeleted holder follows today's flow and records the name of the agenda", async () => {
    const r = await ingestMetaAppContactSync(adminFalse(), CONTACT_OF_CALENDAR, OWNER);

    expect(r).toEqual({ status: "synced", contactId: "contact-novo" });
    expect(state.rpcs.some((x) => x.name === "fn_upsert_wa_contact")).toBe(true);
  });
});
