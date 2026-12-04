import { NextRequest } from "next/server";
import { createClient as criarClienteDoSdk } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Channels from "@/lib/channels";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/messaging/media/voice-transcode", () => ({
  ConversorOcupado: class extends Error {},
  TETO_REPRODUCAO_BYTES: 1024,
  paraReproducaoAac: vi.fn(),
}));
vi.mock("@/lib/channels", async () => {
  const actual = await vi.importActual<typeof Channels>("@/lib/channels");
  return {
    ...actual,
    getAdapter: vi.fn(),
    // The session ref is just the channel address; the adapter is what fetches the bytes.
    resolveSessionRef: vi.fn(() => ({ provider: actual.DEFAULT_CHANNEL_PROVIDER, sessionName: "sessao-de-teste" })),
  };
});

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { DEFAULT_CHANNEL_PROVIDER, getAdapter } from "@/lib/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const MESSAGE = "55555555-5555-4555-8555-555555555555";
const SESSION = "66666666-6666-4666-8666-666666666666";
const NAME = "Relatorio_Vendas_Outubro.xlsx";

type Row = {
  id: string;
  organization_id: string;
  media_url: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  media_storage_path: string | null;
  metadata: Record<string, unknown> | null;
  channel_session_id: string | null;
  sent_at?: string | null;
};

/** What was asked of Storage — the only place where the name can become a download. */
const SIGNED_URL_CALLS: Array<{ bucket: string; path: string; ttl: number; opcoes?: unknown }> = [];

let MESSAGE_ROWS: Row[] = [];

function row(over: Partial<Row> = {}): Row {
  return {
    id: MESSAGE,
    organization_id: ORG_ID,
    media_url: null,
    media_mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    media_size_bytes: 2048,
    media_storage_path: `${ORG_ID}/conv/${MESSAGE}.xlsx`,
    metadata: null,
    channel_session_id: SESSION,
    ...over,
  };
}

function queryMessages() {
  const filters: Array<[string, unknown]> = [];
  const q = {
    select: () => q,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return q;
    },
    maybeSingle: async () => ({
      data:
        MESSAGE_ROWS.find((m) =>
          filters.every(
            ([c, v]) => (m as unknown as Record<string, unknown>)[c] === v,
          ),
        ) ?? null,
      error: null,
    }),
  };
  return q;
}

function adminFake() {
  const session = {
    select: () => session,
    eq: () => session,
    maybeSingle: async () => ({ data: { provider: DEFAULT_CHANNEL_PROVIDER }, error: null }),
  };
  return {
    from: () => session,
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number, options?: unknown) => {
          SIGNED_URL_CALLS.push({ bucket, path, ttl, opcoes: options });
          return {
            data: { signedUrl: `https://storage.test/signed/${path}?token=t` },
            error: null,
          };
        },
      }),
    },
  };
}

function url(query = ""): string {
  return `http://localhost/api/v1/messages/${MESSAGE}/media${query}`;
}

const PARAMS = { params: Promise.resolve({ id: MESSAGE }) };

beforeEach(() => {
  SIGNED_URL_CALLS.length = 0;
  MESSAGE_ROWS = [];
  vi.mocked(createAdminClient).mockReturnValue(adminFake() as never);
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from: () => queryMessages(),
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ id: USER_ID, idioma: "pt-BR" } as never);
  vi.mocked(apiActiveOrganization).mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID, name: "Org", role: "agent" },
  } as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, limit: 30, count: 1 } as never);
});

describe("?baixar=1 with a stored original name", () => {
    it("signs with `download` = original name, so the file arrives named", async () => {
    MESSAGE_ROWS = [row({ metadata: { media_filename: NAME } })];

    const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(res.status).toBe(302);
    expect(SIGNED_URL_CALLS).toHaveLength(1);
    expect(SIGNED_URL_CALLS[0]).toMatchObject({ bucket: "whatsapp-media", ttl: 3600 });
    expect(SIGNED_URL_CALLS[0]?.opcoes).toEqual({ download: NAME });
  });

    it("a name with accents and spaces arrives intact at Storage", async () => {
    MESSAGE_ROWS = [
      row({
        media_mime: "application/pdf",
        media_storage_path: `${ORG_ID}/conv/${MESSAGE}.pdf`,
        metadata: { media_filename: "Orçamento Ação 2026.pdf" },
      }),
    ];

    await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(SIGNED_URL_CALLS[0]?.opcoes).toEqual({ download: "Orçamento Ação 2026.pdf" });
  });
});

describe("?baixar=1 without an original name", () => {
    it("[DISCRIMINATES] the PHOTO (the official API sends no name) is downloaded with a type, date and time name", async () => {
    MESSAGE_ROWS = [
      row({
        metadata: null,
        media_mime: "image/jpeg",
        media_storage_path: `${ORG_ID}/conv/${MESSAGE}.jpg`,
        sent_at: "2026-11-09T17:14:30.000Z",
      }),
    ];

    const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(res.status).toBe(302);
    // The double has no `organizations.timezone`: the product default timezone applies
    // (America/Sao_Paulo), which is 14:14 for 17:14 UTC.
    expect(SIGNED_URL_CALLS[0]?.opcoes).toEqual({ download: "foto-2026-11-09-14h14-555555.jpg" });
  });

    it("an old document without a stored name is also downloaded, as `arquivo-…`", async () => {
    MESSAGE_ROWS = [row({ metadata: { raw_type: "document" } })];

    await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(SIGNED_URL_CALLS[0]?.opcoes).toEqual({ download: "arquivo-555555.xlsx" });
  });
});

describe("without ?baixar=1", () => {
    it("follows the 302 without `download`: the card opens the PDF instead of downloading it", async () => {
    MESSAGE_ROWS = [row({ metadata: { media_filename: NAME } })];

    const res = await GET(new NextRequest(url()), PARAMS);

    expect(res.status).toBe(302);
    expect(SIGNED_URL_CALLS[0]?.opcoes).toBeUndefined();
  });
});

describe("worker window (bytes still on the channel)", () => {
  function withoutBytes(metadata: Record<string, unknown>) {
    MESSAGE_ROWS = [
      row({
        media_storage_path: null,
        media_url: "https://canal.test/media/abc",
        metadata,
      }),
    ];
    vi.mocked(getAdapter).mockReturnValue({
      fetchInboundMedia: async () => ({
        buffer: Buffer.from("bytes-de-teste"),
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    } as never);
  }

    it("returns Content-Disposition with filename and filename* (RFC 5987)", async () => {
    withoutBytes({ media_filename: "Relatório Ção.xlsx" });

    const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(res.status).toBe(200);
    const cd = res.headers.get("content-disposition") ?? "";
    expect(cd.startsWith("attachment;")).toBe(true);
    expect(cd).toContain('filename="Relatorio Cao.xlsx"');
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent("Relatório Ção.xlsx")}`);
  });

    it("without an original name, the proxy also tells it to download, with the assembled name", async () => {
    withoutBytes({ raw_type: "document" });

    const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain('filename="arquivo-555555.xlsx"');
  });

    it("without ?baixar=1, the proxy goes on without Content-Disposition (the preview doesn't become a download)", async () => {
    withoutBytes({ media_filename: "Relatório Ção.xlsx" });

    const res = await GET(new NextRequest(url()), PARAMS);

    expect(res.headers.get("content-disposition")).toBeNull();
  });
});

describe("the name crosses the installed SDK without duplicate encoding", () => {
  const path = `${ORG_ID}/conv/${MESSAGE}.xlsx`;
  const token = "token_ficticio.A-B_C.123";

  // Synthetic transport, real SDK from the lockfile: no real network or Storage.
  // E2E remains responsible for the real server's bytes and headers.
  const sdk = criarClienteDoSdk("https://storage.test", "chave-ficticia", {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: "sdk-rota-media-teste" },
    global: {
      fetch: async () => Response.json({
        signedURL: `/object/sign/whatsapp-media/${path}?token=${token}`,
      }),
    },
  });

  function useRealSdk(metadata: Record<string, unknown> | null) {
    vi.mocked(createAdminClient).mockReturnValue({ storage: sdk.storage } as never);
    MESSAGE_ROWS = [row({ media_storage_path: path, metadata })];
  }

  it.each(["arquivo.xlsx", "Relatório sintético.xlsx", "Planilha [100%] + final.xlsx"])(
    "the download parameter decodes to the original name %s",
    async (name) => {
      useRealSdk({ media_filename: name });
      const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);
      expect(res.status).toBe(302);
      const destination = new URL(res.headers.get("location")!);
      expect(destination.searchParams.get("download")).toBe(name);
      expect(destination.searchParams.get("token")).toBe(token);
      expect(destination.pathname).toBe(`/storage/v1/object/sign/whatsapp-media/${path}`);
    },
  );

    it("a preview with a known name still has no download parameter", async () => {
    useRealSdk({ media_filename: "Relatório sintético.xlsx" });
    const res = await GET(new NextRequest(url()), PARAMS);
    const destination = new URL(res.headers.get("location")!);
    expect(destination.searchParams.has("download")).toBe(false);
    expect(destination.searchParams.get("token")).toBe(token);
  });

    it("a download without a name comes out with the assembled name, through the real SDK", async () => {
    useRealSdk(null);
    const res = await GET(new NextRequest(url("?baixar=1")), PARAMS);
    expect(new URL(res.headers.get("location")!).searchParams.get("download")).toBe("arquivo-555555.xlsx");
  });
});
