import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MESSAGE_PROVIDERS, PHONE_PROVIDERS } from "@/lib/channels/capabilities";
import { logger } from "@/lib/logger";
import {
  openNewContactConversation,
  opensConversationOnCreate,
  type ContactCreationPort,
} from "./conversation-on-create";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const PHONE = "5532999990000";

const SESSION_THAT_DIALS = PHONE_PROVIDERS[0];
const SESSION_SOCIAL = MESSAGE_PROVIDERS.find(
  (p) => !(PHONE_PROVIDERS as readonly string[]).includes(p),
)!;

type Row = Record<string, unknown>;

function databaseOfLie(
  sessions: Row[],
  options: { erroDaRpc?: { code?: string; message: string } } = {},
) {
  const readings: string[] = [];
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];

  const build = () => {
    let current = [...sessions];
    let limitLocal: number | null = null;
    const chain = {
      select: () => chain,
      order: (column: string) => {
        current = [...current].sort((a, b) =>
          String(a[column] ?? "").localeCompare(String(b[column] ?? "")),
        );
        return chain;
      },
      eq: (c: string, v: unknown) => {
        current = current.filter((l) => l[c] === v);
        return chain;
      },
      is: (c: string, v: unknown) => {
        current = current.filter((l) => (l[c] ?? null) === v);
        return chain;
      },
      in: (c: string, vs: unknown[]) => {
        current = current.filter((l) => vs.includes(l[c]));
        return chain;
      },
      limit: (n: number) => {
        limitLocal = n;
        return chain;
      },
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        ok({ data: limitLocal === null ? current : current.slice(0, limitLocal), error: null }),
    };
    return chain;
  };
  const from = (table: string) => {
    readings.push(table);
    return build();
  };
  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    rpcs.push({ nome: name, args });
    if (options.erroDaRpc) return { data: null, error: options.erroDaRpc };
    return {
      data: {
        organization_id: ORG,
        contact_id: CONTACT,
        conversation_id: CONVERSATION,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };
  return { db: { from, rpc } as unknown as SupabaseClient, leituras: readings, rpcs };
}

const SESSION_THAT_DIALSLocal: Row = {
  id: "sessao-que-disca",
  organization_id: ORG,
  provider: SESSION_THAT_DIALS,
  status: "WORKING",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};
const SESSION_SOCIALLocal: Row = {
  id: "sessao-social",
  organization_id: ORG,
  provider: SESSION_SOCIAL,
  status: "WORKING",
  archived_at: null,
  created_at: "2025-01-01T00:00:00Z",
};

function open(entry: ContactCreationPort, database: ReturnType<typeof databaseOfLie>, phone: string | null = PHONE) {
  return openNewContactConversation(database.db, {
    porta: entry,
    organizationId: ORG,
    contactId: CONTACT,
    phoneNumber: phone,
    requestId: "req-3718",
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("The create-contact-opens-conversation rule lives in one place", () => {
  it("Manual records open conversations; imported spreadsheets do not", () => {
    expect(opensConversationOnCreate("manual")).toBe(true);
    expect(opensConversationOnCreate("importacao_csv")).toBe(false);
  });

  it("Prospecting does not open here: it uses the campaign channel", () => {
    expect(opensConversationOnCreate("prospeccao")).toBe(false);
  });
});

describe("Prospecting entry point never opens on a channel not selected by the campaign", () => {
  it("An organization with a ready phone session returns porta_nao_abre with zero reads and RPC", async () => {
    const databaseLocal = databaseOfLie([SESSION_THAT_DIALSLocal]);

    expect(await open("prospeccao", databaseLocal)).toEqual({ aberta: false, motivo: "porta_nao_abre" });
    expect(databaseLocal.leituras).toEqual([]);
    expect(databaseLocal.rpcs).toEqual([]);
  });
});

describe("CSV import entry point neither opens nor performs reads", () => {
  it("A contact with phone and ready WhatsApp returns porta_nao_abre without database queries", async () => {
    const databaseLocal2 = databaseOfLie([SESSION_THAT_DIALSLocal]);

    const outcome = await open("importacao_csv", databaseLocal2);

    expect(outcome).toEqual({ aberta: false, motivo: "porta_nao_abre" });
    expect(databaseLocal2.leituras).toEqual([]);
    expect(databaseLocal2.rpcs).toEqual([]);
  });

  it("500 rows at the file cap use zero reads and RPC for the whole spreadsheet", async () => {
    const databaseLocal3 = databaseOfLie([SESSION_THAT_DIALSLocal]);

    const outcomes = await Promise.all(
      Array.from({ length: 500 }, () => open("importacao_csv", databaseLocal3)),
    );

    expect(outcomes.every((d) => !d.aberta && d.motivo === "porta_nao_abre")).toBe(true);
    expect(databaseLocal3.leituras).toEqual([]);
    expect(databaseLocal3.rpcs).toEqual([]);
  });
});

describe("Manual entry opens on the channel that reaches the phone", () => {
  it("Without a phone, does not open because the conversation cannot start", async () => {
    const databaseLocal4 = databaseOfLie([SESSION_THAT_DIALSLocal]);

    expect(await open("manual", databaseLocal4, null)).toEqual({ aberta: false, motivo: "sem_telefone" });
    expect(databaseLocal4.leituras).toEqual([]);
  });

  it("An organization without a ready session returns sem_sessao and opens nothing", async () => {
    const databaseLocal5 = databaseOfLie([]);

    expect(await open("manual", databaseLocal5)).toEqual({ aberta: false, motivo: "sem_sessao" });
    expect(databaseLocal5.rpcs).toEqual([]);
  });

  it("Positive control: WORKING WhatsApp opens and returns the conversation ID", async () => {
    const databaseLocal6 = databaseOfLie([SESSION_THAT_DIALSLocal]);

    expect(await open("manual", databaseLocal6)).toEqual({ aberta: true, conversationId: CONVERSATION });
    expect(databaseLocal6.rpcs).toEqual([
      {
        nome: "fn_service_begin",
        args: { p_org: ORG, p_contact: CONTACT, p_session: "sessao-que-disca" },
      },
    ]);
  });

  it("An older Instagram session does not steal routing: phone selects WhatsApp (#3358)", async () => {
    const databaseLocal7 = databaseOfLie([SESSION_SOCIALLocal, SESSION_THAT_DIALSLocal]);

    await open("manual", databaseLocal7);

    expect(databaseLocal7.rpcs[0]?.args.p_session).toBe("sessao-que-disca");
  });
});

describe("Conversation-opening failure is best-effort but never silent", () => {
  it("Malformed RPC does not throw, returns falhou and WRITES the error to logs", async () => {
    const notice = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const databaseLocal8 = databaseOfLie([SESSION_THAT_DIALSLocal], {
      erroDaRpc: { code: "P0002", message: "service_channel_not_found" },
    });

    await expect(open("manual", databaseLocal8)).resolves.toEqual({ aberta: false, motivo: "falhou" });

    expect(notice).toHaveBeenCalledTimes(1);
    const [messageLocal, context] = notice.mock.calls[0]!;
    expect(String(messageLocal)).toContain("conversa não abriu");
    expect(context).toMatchObject({
      porta: "manual",
      organization_id: ORG,
      contact_id: CONTACT,
      request_id: "req-3718",
      detail: "service_channel_not_found",
    });
    expect(JSON.stringify(context)).not.toContain(PHONE);
  });
});
