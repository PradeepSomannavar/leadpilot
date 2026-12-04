// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row = table === "channel_sessions"
        ? { meta_phone_number_id: "1103328999528818", meta_token_encrypted: "\\xprova" }
        : [];
      const target: Record<string, unknown> = {
        maybeSingle: async () => ({ data: row, error: null }),
        limit: async () => ({ data: row, error: null }),
        upsert: async () => ({ data: null, error: null }),
        update: async () => ({ data: null, error: null }),
      };
      target.select = () => target;
      target.eq = () => target;
      target.is = () => target;
      target.order = () => target;
      return target;
    },
    rpc: async (name: string) =>
      name === "fn_decrypt_oauth"
        ? { data: "token-da-sessao", error: null }
        : { data: null, error: null },
  }),
}));

const NUMBER = "1103328999528818";
const WABA = "waba-de-prova";
const ORG = "00000000-0000-4000-8000-000000000817";


const HOST_FALSE = "https://graph-de-mentira.example.test";
const VERSION = "v19.0";

let calls: string[] = [];


function bodyOfAnswer(url: string): unknown {
  if (url.includes("/phone_numbers")) return { data: [{ id: NUMBER }] };
  if (url.includes("/messages")) return { messages: [{ id: "wamid.FALSO" }] };
  if (url.includes("/events")) return { events_received: 1 };
  if (url.includes("message_templates")) return { data: [] };
  if (url.includes("/subscribed_apps")) return { success: true };
  return { display_phone_number: "5541999999999", verified_name: "Channel", quality_rating: "GREEN" };
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entry: unknown) => {
      const url = String(entry);
      calls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => bodyOfAnswer(url),
      };
    }),
  );
  process.env.META_GRAPH_VERSION = VERSION;
});

afterEach(() => {
  delete process.env.META_GRAPH_BASE_URL;
  delete process.env.META_ADS_GRAPH_BASE_URL;
  delete process.env.META_GRAPH_VERSION;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function assertNothingLeaked(): void {
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter((u) => new URL(u).hostname === "graph.facebook.com")).toEqual([]);
}

describe("with FALSE host pointed out, nothing goes out to graph.facebook.com", () => {
  it("CREDENTIAL VALIDATION uses only the fake host", async () => {
    process.env.META_GRAPH_BASE_URL = HOST_FALSE;
    const { validateMetaCredentials: validateGoalCredentials } = await import("@/lib/channels/meta/validate-credentials");

    const r = await validateGoalCredentials({ phoneNumberId: NUMBER, token: "tok", wabaId: WABA });

    expect(r.ok).toBe(true);

    expect(calls).toHaveLength(2);
    for (const url of calls) expect(url.startsWith(`${HOST_FALSE}/${VERSION}/`)).toBe(true);
    assertNothingLeaked();
  });

  it("ADAPTER's `send` only uses the fake host", async () => {
    process.env.META_GRAPH_BASE_URL = HOST_FALSE;
    const { getAdapter } = await import("@/lib/channels");

    const sent = await getAdapter("meta_cloud").send({
      organizationId: ORG,
      sessionRef: NUMBER,
      to: "5531999998888",
      kind: "text",
      body: "oi",
    });

    expect(sent).toEqual({ externalId: "wamid.FALSO" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.startsWith(`${HOST_FALSE}/${VERSION}/${NUMBER}/messages`)).toBe(true);
    assertNothingLeaked();
  });

  it("the AD axis obeys its own knob and does not inherit that of the channel", async () => {

    process.env.META_ADS_GRAPH_BASE_URL = HOST_FALSE;
    const { transporteMeta: transportGoal } = await import("@/lib/plataformas-de-anuncio/meta/conversions");
    const { montarUrl: buildUrl } = await import("@/lib/plataformas-de-anuncio/meta/insights");

    const outcome = await transportGoal.enviar(
      { datasetId: "dataset-de-prova", accessToken: "token-de-anuncio", testEventCode: null } as never,
      {
        organizationId: "org",
        leadId: "lead-1",
        evento: "Purchase",
        eventoId: "lead-1:Purchase",
        ocorridoEm: new Date(),
        cliqueDeOrigem: "clid-1",
        telefone: null,
        valorCentavos: 1000,
        moeda: "BRL",
      } as never,
    );

    expect(outcome).toEqual({ tipo: "ok" });
    expect(calls.every((u) => u.startsWith(`${HOST_FALSE}/v22.0/`))).toBe(true);

    expect(buildUrl("act_123/insights", { fields: "cpm" }).startsWith(`${HOST_FALSE}/v22.0/`)).toBe(true);
    assertNothingLeaked();
  });
});

describe("without configuration, the behavior is as before — the ruler", () => {
  it("validation and adapter continue talking to the real host, with the installation version", async () => {

    delete process.env.META_GRAPH_BASE_URL;
    const { validateMetaCredentials: validateGoalCredentials } = await import("@/lib/channels/meta/validate-credentials");
    const { getAdapter } = await import("@/lib/channels");

    const r = await validateGoalCredentials({ phoneNumberId: NUMBER, token: "tok" });
    expect(r.ok).toBe(true);
    await getAdapter("meta_cloud").send({
      organizationId: ORG,
      sessionRef: NUMBER,
      to: "5531999998888",
      kind: "text",
      body: "oi",
    });

    expect(calls).toHaveLength(2);
    for (const url of calls) expect(url.startsWith(`https://graph.facebook.com/${VERSION}/`)).toBe(true);
  });

  it("the ad axis, without the variable, talks to the real host in HIS version", async () => {
    delete process.env.META_ADS_GRAPH_BASE_URL;
    const { montarUrl: buildUrl } = await import("@/lib/plataformas-de-anuncio/meta/insights");
    expect(buildUrl("act_123/insights", { fields: "cpm" }).startsWith("https://graph.facebook.com/v22.0/")).toBe(true);
  });
});

describe("RATCHET: the literal only exists in the two base modules", () => {
  const LITERAL = /["'`]https:\/\/graph\.facebook\.com/;
  const ALLOWED = new Set([
    "lib/channels/meta/graph-base.ts",
    "lib/plataformas-de-anuncio/meta/graph-base.ts",
  ]);
  const RAIZES = ["lib", "app", "scripts"];

  function files(dir: string, achados: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) files(path, achados);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) achados.push(path);
    }
    return achados;
  }

  it("no production file outside of the two base graphs loads the host in URL", () => {
    const withLiteral = RAIZES.flatMap((root) => files(join(process.cwd(), root)))
      .filter((path) => LITERAL.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(process.cwd().length + 1).replace(/\\/g, "/"));

    expect(withLiteral.filter((c) => !ALLOWED.has(c)).sort()).toEqual([]);


    expect(withLiteral.sort()).toEqual([...ALLOWED].sort());
  });
});
