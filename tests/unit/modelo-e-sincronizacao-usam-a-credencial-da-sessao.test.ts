import { readFileSync } from "node:fs";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { syncTemplates } from "@/lib/channels/meta/template-sync";
import { sendTemplateForSession } from "@/lib/channels/meta/send-template-for-session";
import { POST } from "@/app/api/v1/channels/templates/route";

const ORG = "00000000-0000-4000-8000-0000000008a1";
const ORG_B = "00000000-0000-4000-8000-0000000008a2";

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: { name: string; language: string; components?: unknown[] }[] };

const ORDER = FIXTURE.data.find((t) => t.name === "jaspers_market_order_confirmation_v1")!;
const VALUES = { "1": "Rafael", "2": "DESK-001", "3": "30/07" };

let sessions: Record<string, { phoneNumberId: string; cifrado: string; token: string }> = {};

let orgActive = ORG;

function chain(table: string, filters: Record<string, unknown>): Record<string, unknown> {
  const target: Record<string, unknown> = {
    maybeSingle: async () => {
      if (table !== "channel_sessions") return { data: null, error: null };
      const org = String(filters.organization_id ?? "");
      const connection = sessions[org];
      const numberOrder = filters.meta_phone_number_id;


      if (numberOrder !== undefined) {
        if (!connection || numberOrder !== connection.phoneNumberId) return { data: null, error: null };
        return {
          data: {
            meta_phone_number_id: connection.phoneNumberId,
            meta_token_encrypted: connection.cifrado,
          },
          error: null,
        };
      }

      if (!connection) return { data: null, error: null };
      return {
        data: {
          id: `sessao-${org}`,
          organization_id: org,
          meta_waba_id: `waba-${org}`,
          meta_phone_number_id: connection.phoneNumberId,
        },
        error: null,
      };
    },
  };
  target.select = () => target;
  target.eq = (col: string, val: unknown) => {
    filters[col] = val;
    return target;
  };
  target.is = () => target;
  target.order = () => target;
  target.limit = () => target;
  return target;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => chain(table, {}),
    rpc: async (name: string, args: { ciphertext?: string }) => {
      if (name !== "fn_decrypt_oauth") return { data: null, error: null };
      const encrypted = String(args?.ciphertext ?? "");
      const owner = Object.values(sessions).find((s) => s.cifrado === encrypted);
      return { data: owner?.token ?? null, error: null };
    },
  }),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/channels/meta/template-sync", () => ({ syncTemplates: vi.fn() }));


function dbDoMirror() {
  const queries: string[] = [];
  const target: Record<string, unknown> = {
    maybeSingle: async () => ({
      data: {
        name: ORDER.name,
        language: ORDER.language,
        status: "APPROVED",
        contract_hash: "hash-do-espelho",
        components: ORDER.components,
      },
      error: null,
    }),
  };
  target.select = () => target;
  target.eq = () => target;
  return {
    db: {
      from: (table: string) => {
        queries.push(table);
        return target;
      },
    } as unknown as SupabaseClient,
    consultas: queries,
  };
}

function stubFetch(answer: unknown) {
  const spy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => answer });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function send(organization: string, number: string) {
  return {
    organizationId: organization,
    sessionRef: number,
    to: "5531999998888",
    name: ORDER.name,
    language: ORDER.language,
    values: VALUES,
  };
}

function callGraph(spy: ReturnType<typeof stubFetch>) {
  const [url, init] = spy.mock.calls[0] as [string, { headers: Record<string, string> }];
  return { url, autorizacao: init.headers.Authorization };
}

beforeEach(() => {
  sessions = {};
  orgActive = ORG;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u-1" },
    org: { orgId: orgActive },
  } as never);
  vi.mocked(syncTemplates).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the model exits via the session credential", () => {
  it("the TELA credential is enough: the model comes out using the session number", async () => {
    sessions = {
      [ORG]: { phoneNumberId: "1103328999528818", cifrado: "\\xcifra-a", token: "tok-da-tela" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    const spy = stubFetch({ messages: [{ id: "wamid.TPL" }] });
    const { db, consultas: queries } = dbDoMirror();

    const id = await sendTemplateForSession(db, send(ORG, "1103328999528818"));

    expect(id).toBe("wamid.TPL");
    const { url, autorizacao: authorization } = callGraph(spy);
    expect(url).toContain("/1103328999528818/messages");
    expect(authorization).toBe("Bearer tok-da-tela");

    expect(queries).toContain("meta_templates");
  });

  it("the token from ANOTHER organization does not come out with this number", async () => {
    sessions = {
      [ORG]: { phoneNumberId: "111", cifrado: "\\xcifra-a", token: "tok-da-org-a" },
      [ORG_B]: { phoneNumberId: "222", cifrado: "\\xcifra-b", token: "tok-da-org-b" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", "999");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-do-ambiente");
    const spy = stubFetch({ messages: [{ id: "wamid.B" }] });
    const { db } = dbDoMirror();

    await sendTemplateForSession(db, send(ORG_B, "222"));

    const { url, autorizacao: authorization } = callGraph(spy);
    expect(url).toContain("/222/messages");
    expect(authorization).toBe("Bearer tok-da-org-b");
    expect(authorization).not.toContain("org-a");
  });

  it("Asking for ANOTHER organization's number does not return their token — nor the environment's", async () => {
    sessions = {
      [ORG]: { phoneNumberId: "111", cifrado: "\\xcifra-a", token: "tok-da-org-a" },
      [ORG_B]: { phoneNumberId: "222", cifrado: "\\xcifra-b", token: "tok-da-org-b" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", "999");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-do-ambiente");
    const spy = stubFetch({ messages: [{ id: "wamid.X" }] });
    const { db } = dbDoMirror();

    await expect(sendTemplateForSession(db, send(ORG_B, "111"))).rejects.toThrow(
      /^meta_not_configured/,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("installation that only has the environment continues sending", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "999");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok-do-ambiente");
    const spy = stubFetch({ messages: [{ id: "wamid.ENV" }] });
    const { db } = dbDoMirror();

    const id = await sendTemplateForSession(db, send(ORG, "999"));

    expect(id).toBe("wamid.ENV");
    const { url, autorizacao: authorization } = callGraph(spy);
    expect(url).toContain("/999/messages");
    expect(authorization).toBe("Bearer tok-do-ambiente");
  });

  it("without any credentials, the outcome remains that of a channel not connected", async () => {
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    const spy = stubFetch({ messages: [{ id: "wamid.NAO" }] });
    const { db, consultas: queries } = dbDoMirror();

    await expect(sendTemplateForSession(db, send(ORG, "111"))).rejects.toThrow(
      /^meta_not_configured/,
    );



    expect(queries).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the route of synchronizing models", () => {
  function order() {
    return new NextRequest("http://localhost:3000/api/v1/channels/templates", {
      method: "POST",
    });
  }

  it("synchronizes with the SESSION credential when the environment does not have any", async () => {
    sessions = {
      [ORG]: { phoneNumberId: "1103328999528818", cifrado: "\\xcifra-a", token: "tok-da-tela" },
    };
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");
    const received: Array<Record<string, unknown>> = [];
    vi.mocked(syncTemplates).mockImplementation(async (input) => {
      received.push(input as unknown as Record<string, unknown>);
      return { created: 1, updated: 0, removed: 0 } as never;
    });

    const response = await POST(order());

    expect(response.status).toBe(200);
    expect(received).toHaveLength(1);
    expect(received[0]!.token).toBe("tok-da-tela");
    expect(received[0]!.organizationId).toBe(ORG);
    expect(received[0]!.wabaId).toBe(`waba-${ORG}`);
  });

  it("without an official channel, the answer remains `no_meta_channel` — and sync doesn't even run", async () => {
    const response = await POST(order());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "invalid_request", message: "no_meta_channel" },
    });
    expect(syncTemplates).not.toHaveBeenCalled();
  });

  it("with channel and without any credential continues `missing_meta_token`", async () => {


    sessions = { [ORG]: { phoneNumberId: "111", cifrado: "", token: "" } };
    vi.stubEnv("META_PHONE_NUMBER_ID", "");
    vi.stubEnv("META_SYSTEM_USER_TOKEN", "");

    const response = await POST(order());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "invalid_request", message: "missing_meta_token" },
    });
    expect(syncTemplates).not.toHaveBeenCalled();
  });
});
