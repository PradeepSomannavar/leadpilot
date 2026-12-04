import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RateLimitResult } from "@/lib/ai/dispatcher/rate-limit";
import type * as VoiceTranscode from "@/lib/messaging/media/voice-transcode";

const state = vi.hoisted(() => ({
  usuario: { id: "usuario-1" } as { id: string } | null,
  mensagem: null as Record<string, unknown> | null,
  eqs: [] as Array<[string, unknown]>,
  limite: { allowed: true, count: 1, limit: 30, window_sec: 60 } as RateLimitResult,
  baldes: [] as string[],
  baixado: Buffer.from("ogg-bytes"),
}));

const convert = vi.hoisted(() =>
  vi.fn<typeof VoiceTranscode.paraReproducaoAac>(async () => Buffer.from("mp4-aac")),
);

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.usuario },
        error: state.usuario ? null : { message: "sem sessão" },
      }),
    },
    from: () => {
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          state.eqs.push([column, value]);
          return chain;
        },
        maybeSingle: async () => ({ data: state.mensagem, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ idioma: "pt-BR" }) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: async () => ({ ok: true, org: { orgId: "org-1" } }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async (bucket: string): Promise<RateLimitResult> => {
    state.baldes.push(bucket);
    return state.limite;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([state.baixado]), error: null }),
        createSignedUrl: async () => ({ data: { signedUrl: "https://storage/x" }, error: null }),
      }),
    },
  }),
}));
vi.mock("@/lib/channels", () => ({
  CHANNEL_SESSION_REF_COLUMNS: "id",
  DEFAULT_CHANNEL_PROVIDER: "waha",
  getAdapter: () => ({}),
  resolveSessionRef: () => null,
}));
vi.mock("@/lib/messaging/media/voice-transcode", async (original) => ({
  ...(await original<typeof VoiceTranscode>()),
  paraReproducaoAac: convert,
}));

import { GET } from "@/app/api/v1/messages/[id]/media/route";

const audio = {
  id: "mensagem-1",
  media_url: null,
  media_mime: "audio/ogg; codecs=opus",
  media_size_bytes: 9,
  media_storage_path: "org-1/conv-1/in-a.ogg",
  metadata: {},
  channel_session_id: "s",
};

function ask(formato?: string): Promise<Response> {
  const url = new URL("http://localhost/api/v1/messages/mensagem-1/media");
  if (formato !== undefined) url.searchParams.set("formato", formato);
  return GET(new Request(url) as never, { params: Promise.resolve({ id: "mensagem-1" }) });
}

async function code(r: Response): Promise<string | undefined> {
  return ((await r.json()) as { error?: { code?: string } }).error?.code;
}

beforeEach(() => {
  state.usuario = { id: "usuario-1" };
  state.mensagem = { ...audio };
  state.eqs = [];
  state.baldes = [];
  state.limite = { allowed: true, count: 1, limit: 30, window_sec: 60 };
  state.baixado = Buffer.from("ogg-bytes");
  convert.mockReset();
  convert.mockResolvedValue(Buffer.from("mp4-aac"));
});

describe("?formato=aac", () => {
  it("200 with audio/mp4, no-store and converted bytes", async () => {
    const r = await ask("aac");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("audio/mp4");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(Buffer.from(await r.arrayBuffer()).toString()).toBe("mp4-aac");
    expect(convert.mock.calls[0]?.[0].toString()).toBe("ogg-bytes");

    expect(convert.mock.calls[0]?.[1]).toBe("org-1");
  });

  it("reading the message filters the active organization", async () => {
    await ask("aac");
    expect(state.eqs).toContainEqual(["organization_id", "org-1"]);
    expect(state.eqs).toContainEqual(["id", "mensagem-1"]);
  });

  it("422 to unknown format — and without converting anything", async () => {
    const r = await ask("x");
    expect(r.status).toBe(422);
    expect(convert).not.toHaveBeenCalled();
  });

  it("no session is 401, not 422: authorization before validation", async () => {
    state.usuario = null;
    const r = await ask("x");
    expect(r.status).toBe(401);
  });

  it("415 for what is not convertible audio", async () => {
    state.mensagem = { ...audio, media_mime: "image/jpeg" };
    const r = await ask("aac");
    expect(r.status).toBe(415);
    expect(convert).not.toHaveBeenCalled();
  });

  it("429 with Retry-After and X-RateLimit-* when person's ceiling bursts", async () => {
    state.limite = { allowed: false, count: 31, limit: 30, window_sec: 60 };
    const r = await ask("aac");
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(r.headers.get("x-ratelimit-limit")).toBe("30");
    expect(r.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(state.baldes[0]).toBe("midia-aac:usuario-1");
    expect(convert).not.toHaveBeenCalled();
  });

  it("the organization's ceiling also counts, after the person's", async () => {
    await ask("aac");
    expect(state.baldes).toEqual(["midia-aac:usuario-1", "midia-aac-org:org-1"]);
  });

  it("413 when file passes ceiling — before downloading", async () => {
    state.mensagem = { ...audio, media_size_bytes: 6 * 1024 * 1024 };
    const r = await ask("aac");
    expect(r.status).toBe(413);
    expect(convert).not.toHaveBeenCalled();
  });

  it("502 conversion_unavailable when ffmpeg fails", async () => {
    convert.mockRejectedValue(new Error("ffmpeg_exit_1"));
    const r = await ask("aac");
    expect(r.status).toBe(502);
    expect(await code(r)).toBe("conversao_indisponivel");
  });

  it("503 with Retry-After when process converter is full — wait, not fault", async () => {
    const { ConversorOcupado: ConversorBusy } = await vi.importActual<typeof VoiceTranscode>("@/lib/messaging/media/voice-transcode");
    convert.mockRejectedValue(new ConversorBusy());
    const r = await ask("aac");
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("5");
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(await code(r)).toBe("conversor_ocupado");
  });

  it("without ?format the route follows as always: 302 for the signed URL, without converting", async () => {
    const r = await ask();
    expect(r.status).toBe(302);
    expect(convert).not.toHaveBeenCalled();
    expect(state.baldes).toEqual([]);
  });
});
