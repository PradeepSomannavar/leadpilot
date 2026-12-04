import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import { PROVIDERS_DE_MENSAGEM, PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import { logger } from "@/lib/logger";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const service = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => service.db }));

const ORG = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const CONVERSATION = "77777777-7777-4777-8777-777777777777";
const PHONE = "(11) 98888-7777";

type Row = Record<string, unknown>;


function chain(table: string, sessions: Row[]) {
  let current = table === "channel_sessions" ? [...sessions] : [];
  let ceiling: number | null = null;
  const self = {
    select: () => self,
    insert: () => self,
    update: () => self,
    order: (column: string) => {
      current = [...current].sort((a, b) =>
        String(a[column] ?? "").localeCompare(String(b[column] ?? "")),
      );
      return self;
    },
    eq: (c: string, v: unknown) => {
      current = current.filter((l) => l[c] === v);
      return self;
    },
    is: (c: string, v: unknown) => {
      current = current.filter((l) => (l[c] ?? null) === v);
      return self;
    },
    in: (c: string, vs: unknown[]) => {
      current = current.filter((l) => vs.includes(l[c]));
      return self;
    },
    not: () => self,
    limit: (n: number) => {
      ceiling = n;
      return self;
    },
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({

      data:
        table === "contacts"
          ? {
              id: CONTACT,
              organization_id: ORG,
              phone_number: PHONE,
              name: "Ana",
              display_name: null,
              email: null,
              source: "manual",
              tags: [],
              consent: {},
              custom_fields: {},
            }
          : null,
      error: null,
    }),
    then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
      ok({ data: ceiling === null ? current : current.slice(0, ceiling), error: null }),
  };
  return self;
}

function customer(
  options: {
    sessoes?: Row[];
    erroDaRpc?: { message: string } | null;

    papel?: "service_role" | "authenticated";
  } = {},
) {
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const from = vi.fn((table: string) => chain(table, options.sessoes ?? []));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    rpcs.push({ nome: name, args });
    if (name !== "fn_service_begin") return { data: null, error: null };
    if (options.papel === "authenticated") {
      return {
        data: null,
        error: { code: "42501", message: "permission denied for function fn_service_begin" },
      };
    }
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
  });
  return { db: { from, rpc } as never, rpcs, from };
}


const SESSION_THAT_DISCA: Row = {
  id: "sessao-que-disca",
  organization_id: ORG,
  provider: PROVIDERS_DE_TELEFONE[0],
  status: "WORKING",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};
const SESSION_SOCIAL: Row = {
  id: "sessao-social",
  organization_id: ORG,
  provider: PROVIDERS_DE_MENSAGEM.find(
    (p) => !(PROVIDERS_DE_TELEFONE as readonly string[]).includes(p),
  )!,
  status: "WORKING",
  archived_at: null,
  created_at: "2025-01-01T00:00:00Z",
};

function ctx(): HandlerCtx {
  return { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-3718" };
}


function create(doService: { db: never }, ofSession = customer({ papel: "authenticated" })) {
  service.db = doService.db;
  return createContactHandler(ofSession.db, ctx(), {
    name: "Ana",
    phone_number: PHONE,
  } as never);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("createContactHandler — the new contact opens the conversation (#3718)", () => {
  it("opens via the PHONE session, even though the social one is the oldest in the organization", async () => {
    const database = customer({ sessoes: [SESSION_SOCIAL, SESSION_THAT_DISCA] });
    const ofSession = customer({ papel: "authenticated" });

    const { contact } = await create(database, ofSession);

    expect(contact.id).toBe(CONTACT);
    const opening = database.rpcs.find((r) => r.nome === "fn_service_begin");
    expect(opening?.args).toMatchObject({
      p_org: ORG,
      p_contact: CONTACT,
      p_session: "sessao-que-disca",
    });

    expect(ofSession.rpcs.some((r) => r.nome === "emit_event")).toBe(true);
  });

  it("conversation that fails does not undo the registration — and now leaves the error in the log", async () => {
    const notice = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const database = customer({
      sessoes: [SESSION_THAT_DISCA],
      erroDaRpc: { message: "service_channel_not_found" },
    });

    const { contact, action } = await create(database);

    expect(action).toBe("created");
    expect(contact.id).toBe(CONTACT);


    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0]![1]).toMatchObject({
      porta: "manual",
      organization_id: ORG,
      contact_id: CONTACT,
      detail: "service_channel_not_found",
    });
  });

  it("via the cookie, the conversation opens via the service client — the session does not execute fn_service_begin", async () => {
    const notice = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const ofSession = customer({ sessoes: [SESSION_THAT_DISCA], papel: "authenticated" });
    const doService = customer({ sessoes: [SESSION_THAT_DISCA] });

    await create(doService, ofSession);

    expect(notice).not.toHaveBeenCalled();
    expect(ofSession.rpcs.some((r) => r.nome === "fn_service_begin")).toBe(false);
    expect(doService.rpcs.find((r) => r.nome === "fn_service_begin")?.args).toMatchObject({
      p_org: ORG,
      p_contact: CONTACT,
      p_session: "sessao-que-disca",
    });
  });

  it("the above session fake refuses RPC because the baseline does not grant it to authenticated", () => {
    const baseline = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");

    const grants = [
      ...baseline.matchAll(
        /grant\s+execute\s+on\s+function\s+public\.fn_service_begin\([^)]*\)\s+to\s+([^;]+);/gi,
      ),
    ].map((m) => m[1]);
    expect(grants.length).toBeGreaterThan(0);
    expect(grants.at(-1)).not.toMatch(/authenticated/i);
  });
});

describe("createContactHandler for prospecting — registration does not open the conversation", () => {
  it("prospecting port: no fn_service_begin and no session reading, and contact is created", async () => {
    const doService = customer({ sessoes: [SESSION_THAT_DISCA] });
    const ofSession = customer({ papel: "authenticated" });
    service.db = doService.db;

    const { contact, action } = await createContactHandler(
      ofSession.db,
      ctx(),
      { name: "Clínica", phone_number: PHONE } as never,
      undefined,
      { porta: "prospeccao" },
    );

    expect(action).toBe("created");
    expect(contact.id).toBe(CONTACT);
    expect(doService.rpcs.some((r) => r.nome === "fn_service_begin")).toBe(false);
    expect(doService.from).not.toHaveBeenCalledWith("channel_sessions");

    expect(ofSession.rpcs.some((r) => r.nome === "emit_event")).toBe(true);
  });

  it("control: without the option, the same registration opens the conversation (manual port)", async () => {
    const doService = customer({ sessoes: [SESSION_THAT_DISCA] });

    await create(doService);

    expect(doService.rpcs.some((r) => r.nome === "fn_service_begin")).toBe(true);
  });
});
