import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/define-sector";
import type { ActionCtx } from "@/lib/automation/types";
import { audit } from "@/lib/audit";
import {
  CHAVE_DA_ORIGEM_DO_SETOR,
  setConversationDepartment,
  recordedOrigin,
  canOverrideManualDepartment,
} from "@/lib/customer-service/sector-of-the-conversation";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { crmSetConversationSector } from "@/lib/mcp/tools/governance";
import type { McpContext } from "@/lib/mcp/types";
import { EXPECTED_ENTITY_BY_TRIGGER, actionSchema } from "@/lib/schemas/webhooks";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn(async () => true) }));

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONVERSATION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SETOR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SETOR_OLD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

type Row = Record<string, unknown>;

interface Fake {
  client: Record<string, unknown>;
  updates: Array<{ table: string; patch: Row }>;
  rpcs: Array<{ fn: string; args: Row }>;
  tabelasTocadas: string[];
}


function customerFake(
  tables: Record<string, Row[]>,
  options: { erroNoUpdate?: string; updateSemLinha?: boolean } = {},
): Fake {
  const updates: Fake["updates"] = [];
  const rpcs: Fake["rpcs"] = [];
  const tablesTocadas: string[] = [];

  function query(table: string) {
    if (table === "event_log") {


      throw new Error("a ação de setor não pode tocar event_log");
    }
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    const api = {
      select: () => api,
      update: (p: Row) => {
        patch = p;
        return api;
      },
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return api;
      },
      not: () => api,
      order: () => api,
      limit: () => api,
      maybeSingle: async () => {
        const rows = (tables[table] ?? []).filter((row) =>
          filters.every(([column, value]) => row[column] === value),
        );
        if (!rows.length) return { data: null, error: null };
        if (!patch) return { data: rows[0], error: null };
        updates.push({ table, patch });
        if (options.erroNoUpdate) return { data: null, error: { message: options.erroNoUpdate } };
        if (options.updateSemLinha) return { data: null, error: null };
        return { data: { ...rows[0], ...patch }, error: null };
      },
    };
    return api;
  }

  const client = {
    from: (table: string) => {
      tablesTocadas.push(table);
      return query(table);
    },
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      return { data: null, error: null };
    },
  };

  return { client, updates, rpcs, tabelasTocadas: tablesTocadas };
}

function conversation(extra: Row = {}): Row {
  return {
    id: CONVERSATION,
    organization_id: ORG,
    status: "open",
    assigned_to_user_id: null,
    sector_id: null,
    metadata: {},
    ...extra,
  };
}

function sectors(): Row[] {
  return [
    { id: SETOR, organization_id: ORG, name: "Internacional" },
    { id: SETOR_OLD, organization_id: ORG, name: "Recepção" },


    { id: SETOR, organization_id: OTHER_ORG, name: "Setor alheio" },
  ];
}

const actorOfIA = { tipo: "ai_agent" as const, id: "run-1", userId: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isModuleEnabled).mockResolvedValue(true);
});

describe("the industry ruler: what it records and what it refuses", () => {
  it("records the sector, marks the origin and audits from which to which", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR_OLD, metadata: { setor_origem: "ia" } })],
      attendant_sectors: sectors(),
    });

    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
      requestId: "req-1",
    });

    expect(r).toMatchObject({ ok: true, de: SETOR_OLD, para: SETOR, mudou: true });
    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]).toMatchObject({
      table: "conversations",
      patch: { sector_id: SETOR, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" } },
    });


    expect(fake.rpcs).toEqual([
      { fn: "fn_request_channel_routing", args: { p_org: ORG, p_conversation: CONVERSATION } },
    ]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.sector_changed",
        organizationId: ORG,
        resourceId: CONVERSATION,
        metadata: expect.objectContaining({
          de: SETOR_OLD,
          para: SETOR,
          origem: "ia",
          actor_type: "ai_agent",
          actor_id: "run-1",
        }),
      }),
    );
  });

  it("conversation WITH owner is not redistributed: changing sector is not a transfer", async () => {
    const fake = customerFake({
      conversations: [conversation({ assigned_to_user_id: "user-1", status: "claimed" })],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "automacao",
      ator: { tipo: "automacao", id: "rule-1" },
    });
    expect(r).toMatchObject({ ok: true, redistribuiu: false });
    expect(fake.rpcs).toEqual([]);
  });

  it("NON-EXISTENT sector is rejected and nothing is written (not even null)", async () => {
    const fake = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: "99999999-9999-4999-8999-999999999999",
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: false, motivo: "setor_inexistente" });
    expect(fake.updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("sector of ANOTHER organization is rejected — by the ruler filter, not by FK", async () => {

    const fake = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: true, para: SETOR });



    const alheio = customerFake({
      conversations: [conversation({ organization_id: OTHER_ORG })],
      attendant_sectors: sectors(),
    });
    const denied = await setConversationDepartment({
      db: alheio.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(denied).toMatchObject({ ok: false, motivo: "conversa_nao_encontrada" });
    expect(alheio.updates).toEqual([]);
  });

  it("conversation CLOSED refuses", async () => {
    for (const status of ["closed", "archived"]) {
      const fake = customerFake({
        conversations: [conversation({ status })],
        attendant_sectors: sectors(),
      });
      const r = await setConversationDepartment({
        db: fake.client as never,
        organizationId: ORG,
        conversationId: CONVERSATION,
        sectorId: SETOR,
        origem: "ia",
        ator: actorOfIA,
      });
      expect(r).toMatchObject({ ok: false, motivo: "conversa_encerrada" });
      expect(fake.updates).toEqual([]);
    }
  });

  it("sector chosen by a PERSON is not overwritten by AI without explicit choice", async () => {
    const fake = customerFake({
      conversations: [
        conversation({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "manual" } }),
      ],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: false, motivo: "setor_manual_preservado" });
    expect(fake.updates).toEqual([]);
  });

  it("with the explicit option, the AI overwrites the manual sector and the mark becomes `ia`", async () => {
    const fake = customerFake({
      conversations: [
        conversation({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "manual" } }),
      ],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      sobrescreverSetorManual: true,
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: true, de: SETOR_OLD, para: SETOR });
    expect(fake.updates[0]?.patch).toMatchObject({
      metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" },
    });
  });

  it("sector WITHOUT brand (recorded before this slice) counts as manual", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR_OLD })],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "automacao",
      ator: { tipo: "automacao", id: "rule-1" },
    });
    expect(r).toMatchObject({ ok: false, motivo: "setor_manual_preservado" });
  });

  it("the AI reclassifies what IT ITSELF recorded (the screening makes mistakes and goes back)", async () => {
    const fake = customerFake({
      conversations: [
        conversation({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" } }),
      ],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: true, mudou: true });
  });

  it("is idempotent: repeating the same sector does not record or audit again", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" } })],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: true, mudou: false });
    expect(fake.updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("AI does not CLEAR sector: null by AI is rejected, not written", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR_OLD })],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: null,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: false, motivo: "limpeza_nao_permitida" });
    expect(fake.updates).toEqual([]);
  });

  it("module `setores` off refuses before touching the conversation", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    const fake = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "ia",
      ator: actorOfIA,
    });
    expect(r).toMatchObject({ ok: false, motivo: "setores_desligados" });
    expect(fake.tabelasTocadas).toEqual([]);
  });

  it("the human route (manual source) audits even when the industry has not changed", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR })],
      attendant_sectors: sectors(),
    });
    const r = await setConversationDepartment({
      db: fake.client as never,
      organizationId: ORG,
      conversationId: CONVERSATION,
      sectorId: SETOR,
      origem: "manual",
      ator: { tipo: "user", userId: "user-1" },
    });
    expect(r).toMatchObject({ ok: true, mudou: false });
    expect(audit).toHaveBeenCalledTimes(1);
  });
});

describe("precedence, as a pure function", () => {
  it("recorded origin: manda brand; sector without brand counts as manual; no sector is free", () => {
    expect(recordedOrigin({ sector_id: SETOR, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" } })).toBe("ia");
    expect(recordedOrigin({ sector_id: SETOR, metadata: {} })).toBe("manual");
    expect(recordedOrigin({ sector_id: null, metadata: {} })).toBeNull();

    expect(recordedOrigin({ sector_id: SETOR, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "outro" } })).toBe(
      "manual",
    );
  });

  it("people always overwrite; the AI only with the option turned on or on what it itself recorded", () => {
    const manual = { sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "manual" } };
    expect(canOverrideManualDepartment(manual, "manual", false)).toBe(true);
    expect(canOverrideManualDepartment(manual, "ia", false)).toBe(false);
    expect(canOverrideManualDepartment(manual, "ia", true)).toBe(true);
    expect(
      canOverrideManualDepartment({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "ia" } }, "automacao", false),
    ).toBe(true);
    expect(canOverrideManualDepartment({ sector_id: null, metadata: {} }, "ia", false)).toBe(true);
  });
});

describe("GREEN at the edge: the path exists and is registered", () => {
  it("the AI tool appears in the server tools list", () => {

    expect(allTools.map((t) => t.name)).toContain("crm_set_conversation_sector");
  });

  it("the rules schema accepts `define_sector` — and requires a sector", () => {

    expect(actionSchema.safeParse({ type: "define_sector", config: { sector_id: SETOR } }).success).toBe(
      true,
    );
    expect(actionSchema.safeParse({ type: "define_sector", config: {} }).success).toBe(false);

    expect(actionSchema.safeParse({ type: "define_sector", config: { sector_id: "nao-e-uuid" } }).success).toBe(
      false,
    );
  });

  it("the catalog describes the tool and attaches it to the `setores` module", () => {
    const entry = TOOL_CATALOG.find((t) => t.name === "crm_set_conversation_sector");
    expect(entry).toMatchObject({ modulo: "setores", category: "write" });
  });
});

function ctxOfTool(fake: Fake): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run-1", role: "agent" },
    apiTokenId: "00000000-0000-4000-8000-000000000000",
    requestId: "req-mcp",
    supabase: fake.client as never,
  };
}

describe("AI tool: crm_set_conversation_sector", () => {
  it("records the queue and returns it from where to where", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: null })],
      attendant_sectors: sectors(),
    });
    const r = (await crmSetConversationSector.handler(
      { conversation_id: CONVERSATION, sector_id: SETOR },
      ctxOfTool(fake),
    )) as Record<string, unknown>;

    expect(r).toMatchObject({
      conversation_id: CONVERSATION,
      sector_id: SETOR,
      previous_sector_id: null,
      changed: true,
      requeued: true,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.sector_changed",
        metadata: expect.objectContaining({ origem: "ia", actor_type: "ai_agent" }),
      }),
    );
  });

  it("refuse with named CODE — never 200 mute", async () => {
    const withoutSetor = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    await expect(
      crmSetConversationSector.handler(
        { conversation_id: CONVERSATION, sector_id: "99999999-9999-4999-8999-999999999999" },
        ctxOfTool(withoutSetor),
      ),
    ).rejects.toThrow("sector_not_found");

    const closed = customerFake({
      conversations: [conversation({ status: "closed" })],
      attendant_sectors: sectors(),
    });
    await expect(
      crmSetConversationSector.handler({ conversation_id: CONVERSATION, sector_id: SETOR }, ctxOfTool(closed)),
    ).rejects.toThrow("conversation_closed");

    const manual = customerFake({
      conversations: [
        conversation({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "manual" } }),
      ],
      attendant_sectors: sectors(),
    });
    await expect(
      crmSetConversationSector.handler({ conversation_id: CONVERSATION, sector_id: SETOR }, ctxOfTool(manual)),
    ).rejects.toThrow("sector_set_manually");

    const alheia = customerFake({
      conversations: [conversation({ organization_id: OTHER_ORG })],
      attendant_sectors: sectors(),
    });
    await expect(
      crmSetConversationSector.handler({ conversation_id: CONVERSATION, sector_id: SETOR }, ctxOfTool(alheia)),
    ).rejects.toThrow("conversation_not_found");
  });

  it("tool requires `agent` paper and writing scope", () => {
    expect(crmSetConversationSector.requiresRole).toBe("agent");
    expect(crmSetConversationSector.requiresScope).toBe("mcp:write");
  });
});

function ctxOfAction(
  fake: Fake,
  options: { conversationId?: string; contactId?: string } = {},
): ActionCtx {
  return {
    admin: fake.client as never,
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Triagem por assunto",
    requestId: "req-automacao",
    event: {
      id: "evt-1",
      organization_id: ORG,
      event_type: "message.received",
      entity_kind: "message",
      entity_id: "msg-1",
      payload: {
        ...(options.conversationId ? { conversation_id: options.conversationId } : {}),
        ...(options.contactId ? { contact_id: options.contactId } : {}),
      },
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: options.contactId ? { contact: { id: options.contactId } } : {},
  };
}

describe("automation action: define_sector", () => {
  it("classifies EVENT conversation and audits as automation", async () => {
    const fake = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r = await getAction("define_sector")!.execute(
      ctxOfAction(fake, { conversationId: CONVERSATION, contactId: "contato-1" }),
      { sector_id: SETOR },
    );

    expect(r).toMatchObject({
      type: "define_sector",
      status: "success",
      detail: expect.objectContaining({ conversa_id: CONVERSATION, conversa_de: "evento", para: SETOR }),
    });
    expect(fake.updates[0]?.patch).toMatchObject({ sector_id: SETOR });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ origem: "automacao", actor_type: "automacao", actor_id: "regra-1" }),
      }),
    );
  });

  it("conversationless event (business) uses the contact's open conversation", async () => {
    const fake = customerFake({
      conversations: [conversation({ contact_id: "contato-1", last_message_at: "2026-11-05T10:00:00Z" })],
      attendant_sectors: sectors(),
    });
    const r = await getAction("define_sector")!.execute(ctxOfAction(fake, { contactId: "contato-1" }), {
      sector_id: SETOR,
    });
    expect(r).toMatchObject({ status: "success", detail: expect.objectContaining({ conversa_de: "contato" }) });
    expect(fake.updates).toHaveLength(1);
  });

  it("does not enter a loop: the second execution of the same event does not record or audit", async () => {
    const fake = customerFake({
      conversations: [conversation({ sector_id: SETOR, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "automacao" } })],
      attendant_sectors: sectors(),
    });
    const r = await getAction("define_sector")!.execute(ctxOfAction(fake, { conversationId: CONVERSATION }), {
      sector_id: SETOR,
    });
    expect(r).toMatchObject({ status: "success", detail: expect.objectContaining({ mudou: false }) });
    expect(fake.updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();

    expect(fake.tabelasTocadas).not.toContain("event_log");
  });

  it("Changing the sector is not an automation trigger", () => {
    const triggers = Object.keys(EXPECTED_ENTITY_BY_TRIGGER);
    expect(triggers.filter((trigger) => trigger.startsWith("conversation."))).toEqual([]);
    expect(triggers).not.toContain("conversation.sector_changed");
  });

  it("no sector configured, named failure (broken rule does not pass silently)", async () => {
    const fake = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r = await getAction("define_sector")!.execute(ctxOfAction(fake, { conversationId: CONVERSATION }), {});
    expect(r).toMatchObject({ status: "failed", error: "sector_id_ausente" });
    expect(fake.updates).toEqual([]);
  });

  it("with no conversation to classify, it is ignored for good reason — it does not invent a target", async () => {
    const fake = customerFake({ conversations: [], attendant_sectors: sectors() });
    const r = await getAction("define_sector")!.execute(ctxOfAction(fake, { contactId: "contato-1" }), {
      sector_id: SETOR,
    });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "sem_conversa" } });
    expect(fake.updates).toEqual([]);
  });

  it("non-existent sector and closed conversation arrive as a named refusal, and the phrase is that of the translated map", async () => {
    const withoutSetor = customerFake({ conversations: [conversation()], attendant_sectors: sectors() });
    const r1 = await getAction("define_sector")!.execute(ctxOfAction(withoutSetor, { conversationId: CONVERSATION }), {
      sector_id: "99999999-9999-4999-8999-999999999999",
    });
    expect(r1).toMatchObject({ status: "failed", error: "setor_inexistente" });


    expect((r1.detail as { explicacao?: unknown }).explicacao).toBeUndefined();

    const closed = customerFake({
      conversations: [conversation({ status: "closed" })],
      attendant_sectors: sectors(),
    });
    const r2 = await getAction("define_sector")!.execute(ctxOfAction(closed, { conversationId: CONVERSATION }), {
      sector_id: SETOR,
    });
    expect(r2).toMatchObject({ status: "failed", error: "conversa_encerrada" });
    expect(closed.updates).toEqual([]);
  });

  it("with `sobrescrever_setor_manual` off, a person's sector is", async () => {
    const fake = customerFake({
      conversations: [
        conversation({ sector_id: SETOR_OLD, metadata: { [CHAVE_DA_ORIGEM_DO_SETOR]: "manual" } }),
      ],
      attendant_sectors: sectors(),
    });
    const r = await getAction("define_sector")!.execute(ctxOfAction(fake, { conversationId: CONVERSATION }), {
      sector_id: SETOR,
    });
    expect(r).toMatchObject({ status: "failed", error: "setor_manual_preservado" });
    expect(fake.updates).toEqual([]);
  });
});
