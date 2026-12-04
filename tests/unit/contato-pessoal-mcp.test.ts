import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/types";
import {
  listLeadsHandler,
  getLeadHandler,
  updateLeadHandler,
  moveLeadHandler,
  retomarLeadHandler,
} from "@/app/api/v1/leads/_handler";
import { crmSearchContacts, crmGetContact } from "@/lib/mcp/tools/contacts";
import { crmGetConversation, crmGetConversationHistory } from "@/lib/mcp/tools/conversations";
import { crmGetLead } from "@/lib/mcp/tools/leads";
import { crmStartConversationAndSend } from "@/lib/mcp/tools/start-conversation";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT_PERSONAL = "33333333-3333-4333-8333-333333333333";
const CONTACT_FREE = "44444444-4444-4444-8444-444444444444";
const CONV = "22222222-2222-4222-8222-222222222222";
const SESSION = "55555555-5555-4555-8555-555555555555";

function ctxMcp(supabase: unknown) {
  return {
    supabase,
    organizationId: ORG,
    role: "agent",
    actor: { type: "user", id: "u-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
  } as never;
}

function ctxHandler() {
  return {
    organization_id: ORG,
    actor: { type: "user", id: "u-1" },
    requestId: "req-1",
  } as never;
}

function contact(personal: boolean) {
  return {
    id: personal ? CONTACT_PERSONAL : CONTACT_FREE,
    organization_id: ORG,
    name: null,
    display_name: personal ? "Mãe" : "Client",
    email: null,
    phone_number: "+5511999999999",
    cpf_hash: null,
    birthdate: null,
    is_blocked: false,
    blocked_reason: null,
    is_personal: personal,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    custom_fields: {},
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    last_activity_at: null,
    first_service_at: null,
  };
}


function databaseRecord(personal: boolean) {
  return {
    from: (table: string) => ({
      select: () => {
        if (table === "conversations") {
          const q: {
            eq: () => unknown;
            in: () => unknown;
            order: () => Promise<{ data: unknown[]; error: null }>;
          } = {
            eq: () => q,
            in: () => q,
            order: () => Promise.resolve({ data: [], error: null }),
          };
          return q;
        }
        const q: { eq: () => unknown; maybeSingle: () => Promise<{ data: unknown; error: null }> } = {
          eq: () => q,
          maybeSingle: async () => ({ data: contact(personal), error: null }),
        };
        return q;
      },
    }),
  } as never;
}

describe("crm_get_contact refuses personal in the tool (not in the screen tab)", () => {
  it("personal returns allowed:false with reason contato_pessoal", async () => {
    const r = (await crmGetContact.handler(
      { contact_id: CONTACT_PERSONAL },
      ctxMcp(databaseRecord(true)),
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "contato_pessoal" });
    expect(String(r.mensagem)).toMatch(/personal/);
  });

  it("normal contact opens and loads column is_personal", async () => {
    const r = (await crmGetContact.handler(
      { contact_id: CONTACT_FREE },
      ctxMcp(databaseRecord(false)),
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ id: CONTACT_FREE, is_personal: false });
  });
});

describe("crm_search_contacts loads is_personal from column (deletion arrives in step 13)", () => {
  function databaseSearch() {
    return {
      from: (table: string) => ({
        select: () => {
          if (table === "conversations") {
            const q: {
              eq: () => unknown;
              in: () => unknown;
              order: () => Promise<{ data: unknown[]; error: null }>;
            } = {
              eq: () => q,
              in: () => q,
              order: () => Promise.resolve({ data: [], error: null }),
            };
            return q;
          }
          const q: {
            eq: () => unknown;
            is: () => unknown;
            order: () => unknown;
            limit: () => unknown;
            or: () => unknown;
            then: (ok: (v: unknown) => unknown) => unknown;
          } = {
            eq: () => q,
            is: () => q,
            order: () => q,
            limit: () => q,
            or: () => q,
            then: (ok) =>
              Promise.resolve({ data: [contact(true), contact(false)], error: null }).then(ok),
          };
          return q;
        },
      }),
    } as never;
  }

  it("each item says whether it is personal (column link → tool)", async () => {
    const r = (await crmSearchContacts.handler({ query: "mae", limit: 10 }, ctxMcp(databaseSearch()))) as {
      contacts: Array<{ id: string; is_personal: boolean }>;
    };
    expect(r.contacts.find((c) => c.id === CONTACT_PERSONAL)?.is_personal).toBe(true);
    expect(r.contacts.find((c) => c.id === CONTACT_FREE)?.is_personal).toBe(false);
  });
});


function databaseConversation404(diagnosisPersonal: boolean | null) {
  return {
    from: () => ({
      select: (s: string) => {
        const isDiagnosis = s.includes("contacts:contact_id(is_personal)");
        const q: { eq: () => unknown; maybeSingle: () => Promise<{ data: unknown; error: null }> } = {
          eq: () => q,
          maybeSingle: async () =>
            isDiagnosis
              ? {
                  data:
                    diagnosisPersonal === null
                      ? null
                      : {
                          contact_id: CONTACT_PERSONAL,
                          contacts: { is_personal: diagnosisPersonal },
                        },
                  error: null,
                }
              : { data: null, error: null },
        };
        return q;
      },
    }),
  } as never;
}

describe("crm_get_conversation does not distinguish personal (404 mute)", () => {
  const entry = { conversation_id: CONV };

  it("staff conversation with shift receives the SAME refusal as another conversation", async () => {
    const ctx = {
      ...(ctxMcp(databaseConversation404(true)) as Record<string, unknown>),
      contatoDoTurno: CONTACT_FREE,
    };
    const r = (await crmGetConversation.handler(entry, ctx as never)) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
  });

  it("staff conversation without shift gives the same 404 as a non-existent uuid", async () => {
    const r1 = crmGetConversation.handler(entry, ctxMcp(databaseConversation404(true)));
    await expect(r1).rejects.toMatchObject({ status: 404 });
    const r2 = crmGetConversation.handler(entry, ctxMcp(databaseConversation404(false)));
    await expect(r2).rejects.toMatchObject({ status: 404 });
  });

  it("uuid that does not exist with shift continues out_of_conversa", async () => {
    const ctx = {
      ...(ctxMcp(databaseConversation404(null)) as Record<string, unknown>),
      contatoDoTurno: CONTACT_FREE,
    };
    const r = (await crmGetConversation.handler(entry, ctx as never)) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
  });
});


function databaseHistoryPersonal() {
  const row =
    (table: string) =>
    (table === "conversations" ? [{ contact_id: CONTACT_PERSONAL }] : [{ is_personal: true }]);
  return {
    from: (table: string) => ({
      select: () => {
        const q: {
          eq: () => unknown;
          limit: () => unknown;
          then: (ok: (v: unknown) => unknown) => unknown;
        } = {
          eq: () => q,
          limit: () => q,
          then: (ok) => Promise.resolve(ok({ data: row(table), error: null })),
        };
        return q;
      },
    }),
  } as never;
}

describe("crm_get_conversation_history does not distinguish personal (404 mute)", () => {
  it("non-shift staff history gives 404 as non-existent uuid", async () => {
    const r = crmGetConversationHistory.handler(
      { conversation_id: CONV, limit: 20 },
      ctxMcp(databaseHistoryPersonal()),
    );
    await expect(r).rejects.toMatchObject({ status: 404 });
  });
});


function databaseLeads(lead: Record<string, unknown> | null, personal: boolean | null) {
  return {
    from: (table: string) => ({
      select: (s: string) => {
        const q: { eq: () => unknown; maybeSingle: () => Promise<{ data: unknown; error: null }> } = {
          eq: () => q,
          maybeSingle: async () => {
            if (table === "crm_leads") {
              if (s.trim() === "contact_id") {
                return {
                  data: lead ? { contact_id: (lead as { contact_id?: string }).contact_id } : null,
                  error: null,
                };
              }
              return { data: lead, error: null };
            }
            return { data: personal === null ? null : { is_personal: personal }, error: null };
          },
        };
        return q;
      },
    }),
  } as never;
}

const LEAD_OF_PERSONAL = {
  id: "lead-1",
  organization_id: ORG,
  contact_id: CONTACT_PERSONAL,
  pipeline_id: "p-1",
  status: "open",
  title: "Deal",
  owner_user_id: null,
};

describe("crm_get_lead personal decline; writing lead decline in handler", () => {
  it("personnel business form returns personal_contact", async () => {
    const r = (await crmGetLead.handler(
      { lead_id: "lead-1" },
      ctxMcp(databaseLeads(LEAD_OF_PERSONAL, true)),
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "contato_pessoal" });
  });

  it("normal business opens (no shift, same org)", async () => {
    const leadFree = { ...LEAD_OF_PERSONAL, contact_id: CONTACT_FREE };
    const r = (await crmGetLead.handler(
      { lead_id: "lead-1" },
      ctxMcp(databaseLeads(leadFree, false)),
    )) as { lead: Record<string, unknown> };
    expect(r.lead).toMatchObject({ id: "lead-1" });
  });

  it("changing the contact to a personal one takes 403 (update)", async () => {
    const err = await updateLeadHandler(
      databaseLeads({ ...LEAD_OF_PERSONAL, contact_id: CONTACT_FREE }, true) as never,
      ctxHandler(),
      "lead-1",
      { contact_id: CONTACT_PERSONAL } as never,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("switching to non-existent contact continues 404 (the guard did not become a blanket)", async () => {
    const err = await updateLeadHandler(
      databaseLeads({ ...LEAD_OF_PERSONAL, contact_id: CONTACT_FREE }, null) as never,
      ctxHandler(),
      "lead-1",
      { contact_id: CONTACT_PERSONAL } as never,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });

  it("move staff business takes 403 before reading step", async () => {
    const err = await moveLeadHandler(
      databaseLeads(LEAD_OF_PERSONAL, true) as never,
      ctxHandler(),
      "lead-1",
      { to_stage_id: "st-1" } as never,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("resume personnel business takes 403", async () => {
    const origin = { ...LEAD_OF_PERSONAL, status: "lost" };
    const err = await retomarLeadHandler(
      databaseLeads(origin, true) as never,
      ctxHandler(),
      "lead-1",
      {},
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });
});

describe("listLeadsHandler excludes personnel in the bank (read excludes)", () => {
  function databaseList() {
    const excluidos = new Set<string>();
    const chain = (data: Array<Record<string, unknown>>) => {
      const q: {
        eq: () => unknown;
        in: () => unknown;
        not: (cLocal: string, op: string, v: string) => unknown;
        or: () => unknown;
        order: () => unknown;
        limit: () => unknown;
        then: (ok: (v: unknown) => unknown) => unknown;
      } = {
        eq: () => q,
        in: () => q,
        not: (cLocal, op, v) => {
          String(v)
            .replace(/[()]/g, "")
            .split(",")
            .filter(Boolean)
            .forEach((id) => excluidos.add(id));
          return q;
        },
        or: () => q,
        order: () => q,
        limit: () => q,
        then: (ok) =>
          Promise.resolve({
            data: data.filter((r) => !excluidos.has(String(r.contact_id ?? r.id))),
            error: null,
          }).then(ok),
      };
      return q;
    };
    return {
      from: (table: string) => ({
        select: () =>
          chain(
            table === "contacts"
              ? [{ id: CONTACT_PERSONAL }]
              : [
                  {
                    id: "lead-p",
                    organization_id: ORG,
                    contact_id: CONTACT_PERSONAL,
                    created_at: "2026-10-01T00:00:00.000Z",
                  },
                  {
                    id: "lead-ok",
                    organization_id: ORG,
                    contact_id: CONTACT_FREE,
                    created_at: "2026-10-02T00:00:00.000Z",
                  },
                ],
          ),
      }),
    } as never;
  }

  it("personnel business does not appear on the list; normal comes out", async () => {
    const r = await listLeadsHandler(databaseList(), ctxHandler(), {});
    const ids = r.leads.map((l) => String(l.id));
    expect(ids).not.toContain("lead-p");
    expect(ids).toContain("lead-ok");
  });
});

describe("opening a conversation with people refuses before being born (tool + single point + route)", () => {
  function databaseOpening() {
    return {
      from: (table: string) => ({
        select: (s: string) => {
          if (s.includes("is_personal")) {
            const q: { eq: () => unknown; maybeSingle: () => Promise<{ data: unknown; error: null }> } = {
              eq: () => q,
              maybeSingle: async () => ({ data: { is_personal: true }, error: null }),
            };
            return q;
          }
          const q: {
            eq: () => unknown;
            in: () => unknown;
            is: () => unknown;
            limit: () => Promise<{ data: unknown[]; error: null }>;
          } = {
            eq: () => q,
            in: () => q,
            is: () => q,
            limit: () =>
              Promise.resolve({
                data: [{ id: CONTACT_PERSONAL, phone_number: "+5511999999999" }],
                error: null,
              }),
          };
          return q;
        },
      }),
    } as never;
  }

  it("by contact_id: refuse without opening", async () => {
    const r = (await crmStartConversationAndSend.handler(
      { channel_session_id: SESSION, contact_id: CONTACT_PERSONAL, type: "text", body: "oi" },
      ctxMcp(databaseOpening()),
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "contato_pessoal" });
  });

  it("by telephone from staff: refuse without opening", async () => {
    const r = (await crmStartConversationAndSend.handler(
      { channel_session_id: SESSION, phone_number: "+5511999999999", type: "text", body: "oi" },
      ctxMcp(databaseOpening()),
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ permitido: false, motivo: "contato_pessoal" });
  });

  it("single point refuses (open-with-contact route defense)", () => {
    const src = withoutComments(source("lib", "messaging", "open-shared-contact-conversation.ts"));
    expect(src).toMatch(/is_personal/);
    expect(src).toMatch(/contact_personal/);
  });

  it("the route translates contact_personal into 403", () => {
    const src = withoutComments(
      source("app", "api", "v1", "conversations", "open-with-contact", "route.ts"),
    );
    expect(src).toMatch(/contact_personal/);
    expect(src).toMatch(/403/);
  });
});

describe("sending and calling: inheritance and fences in code", () => {
  it("crm_send_whatsapp_message delegates to sendMessageHandler (inherits the 403 from step 11)", () => {
    const src = withoutComments(source("lib", "mcp", "tools", "messages.ts"));
    expect(src).toMatch(/sendMessageHandler\(/);
  });

  it("POST /api/v1/calls personal refusal (contact or lead)", () => {
    const src = withoutComments(source("app", "api", "v1", "calls", "route.ts"));
    expect(src).toMatch(/is_personal/);
    expect(src).toMatch(/forbidden/);
  });

  it("GET /api/v1/calls and voice history hide personal (same primitive as inbox)", () => {
    for (const parts of [
      ["app", "api", "v1", "calls", "route.ts"],
      ["app", "api", "v1", "voice", "calls", "history", "route.ts"],
    ] as Array<string[]>) {
      const src = withoutComments(source(...parts));
      expect(src).toMatch(/idsDeContatosPessoais/);
      expect(src).toMatch(/\.not\("contact_id",\s*"in"/);
    }
  });
});

describe("getLeadHandler disappears with people even via direct link", () => {
  it("personnel business form gives 404 (not 403, so as not to reveal)", async () => {
    const err = await getLeadHandler(
      databaseLeads(LEAD_OF_PERSONAL, true) as never,
      ctxHandler(),
      "lead-1",
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });
});
