
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const MESSAGE = "44444444-4444-4444-8444-444444444444";

const state = vi.hoisted(() => ({
  mensagem: {} as Record<string, unknown>,
  filtros: [] as Array<[string, unknown]>,
  assinar: vi.fn(async (path: string, ttl: number, options?: { download: string }) => ({
    data: { signedUrl: "https://storage.example/signed/midia" }, error: null,
  })),
  baixar: vi.fn(async (path: string) => ({ data: new Blob(["ogg"]), error: null })),
  buscarNoCanal: vi.fn(),
  converter: vi.fn(async () => Buffer.from("aac")),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "usuario" } }, error: null }) },
    from: () => {
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          state.filtros.push([column, value]);
          return query;
        },
        maybeSingle: async () => ({ data: state.mensagem, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ idioma: "pt-BR" }) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: async () => ({ ok: true, org: { orgId: "11111111-1111-4111-8111-111111111111" } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ createSignedUrl: state.assinar, download: state.baixar }) },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: { id: "sessao", provider: "waha" }, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/channels", () => ({
  CHANNEL_SESSION_REF_COLUMNS: "id",
  DEFAULT_CHANNEL_PROVIDER: "waha",
  getAdapter: () => ({ fetchInboundMedia: state.buscarNoCanal }),
  resolveSessionRef: () => ({ id: "sessao" }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/messaging/media/voice-transcode", () => ({
  ConversorOcupado: class extends Error {},
  TETO_REPRODUCAO_BYTES: 1024,
  paraReproducaoAac: state.converter,
}));

import { GET } from "@/app/api/v1/messages/[id]/media/route";
import { VALIDADE_DO_LINK_DE_MIDIA_S } from "@/lib/messaging/media/link-temporario";

function ask(formato = "") {
  return GET(new Request(`https://app.example/api/v1/messages/${MESSAGE}/media${formato}`) as never, {
    params: Promise.resolve({ id: MESSAGE }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.filtros = [];
  state.mensagem = {
    id: MESSAGE,
    organization_id: ORG,
    media_storage_path: `${ORG}/${CONVERSATION}/entrada.ogg`,
    media_url: "media-do-canal",
    media_mime: "audio/ogg",
    media_size_bytes: 3,
    metadata: {},
    channel_session_id: "sessao",
  };
});

describe("Message media respects authorized namespace", () => {
  it("subscribes to the active organization object without changing the path", async () => {
    const answer = await ask();
    expect(answer.status).toBe(302);
    expect(state.assinar).toHaveBeenCalledExactlyOnceWith(
      `${ORG}/${CONVERSATION}/entrada.ogg`, VALIDADE_DO_LINK_DE_MIDIA_S, undefined,
    );
    expect(state.filtros).toContainEqual(["organization_id", ORG]);
    expect(state.baixar).not.toHaveBeenCalled();
    expect(state.buscarNoCanal).not.toHaveBeenCalled();
  });

  it.each(["", "?baixar=1"])("readable message with object from another organization does not reach the signer (%s)", async (formato) => {
    state.mensagem.media_storage_path = `${OTHER_ORG}/${CONVERSATION}/entrada.ogg`;
    const answer = await ask(formato);
    expect(state.assinar).not.toHaveBeenCalled();
    expect(state.baixar).not.toHaveBeenCalled();
    expect(state.buscarNoCanal).not.toHaveBeenCalled();
    expect(answer.status).toBe(404);
    expect(await answer.json()).toMatchObject({ error: { code: "not_found", message: "Message has no media." } });
  });

  it("the same blocking occurs before downloading for AAC playback", async () => {
    state.mensagem.media_storage_path = `${OTHER_ORG}/${CONVERSATION}/entrada.ogg`;
    const answer = await ask("?formato=aac");
    expect(state.baixar).not.toHaveBeenCalled();
    expect(state.converter).not.toHaveBeenCalled();
    expect(state.buscarNoCanal).not.toHaveBeenCalled();
    expect(answer.status).toBe(404);
  });

  it.each([
    `${ORG}/${MESSAGE}.pdf`,
    `${ORG}/${CONVERSATION}/out-${MESSAGE}.png`,
    `${ORG}/${CONVERSATION}/catalogo-${MESSAGE}.jpg`,
    `${ORG}/${CONVERSATION}/${MESSAGE}.bin`,
    `${ORG}/${CONVERSATION}/2026/foto..final.jpg`,
    `${ORG}/${CONVERSATION}/ação da clínica.pdf`,
    `${ORG}/${CONVERSATION}/relatório\u00a0final.pdf`,
  ])("preserves the legitimate path %s", async (pathLocal) => {
    state.mensagem.media_storage_path = pathLocal;
    const answer = await ask();
    expect(answer.status).toBe(302);
    expect(state.assinar).toHaveBeenCalledExactlyOnceWith(pathLocal, VALIDADE_DO_LINK_DE_MIDIA_S, undefined);
  });

  it("authorized download preserves the name in the options, without changing it to the path", async () => {
    state.mensagem.metadata = { media_filename: "Orçamento ação.xlsx" };
    const answer = await ask("?baixar=1");
    expect(answer.status).toBe(302);
    expect(state.assinar).toHaveBeenCalledExactlyOnceWith(
      `${ORG}/${CONVERSATION}/entrada.ogg`, VALIDADE_DO_LINK_DE_MIDIA_S,
      { download: "Orçamento ação.xlsx" },
    );
    expect(state.baixar).not.toHaveBeenCalled();
    expect(state.buscarNoCanal).not.toHaveBeenCalled();
  });

  it.each([
    "",
    ORG,
    `${ORG}x/${CONVERSATION}/entrada.ogg`,
    `/${ORG}/${CONVERSATION}/entrada.ogg`,
    `https://storage.example/${ORG}/entrada.ogg`,
    `${ORG}/`,
    `${ORG}//entrada.ogg`,
    `${ORG}/./entrada.ogg`,
    `${ORG}/${CONVERSATION}/../entrada.ogg`,
    `${ORG}/${CONVERSATION}/../../${OTHER_ORG}/entrada.ogg`,
    `${ORG}/${CONVERSATION}\\entrada.ogg`,
    `${ORG}/${CONVERSATION}/%2e%2e/entrada.ogg`,
    `${ORG}/${CONVERSATION}/%252e%252e/entrada.ogg`,
    `${ORG}/${CONVERSATION}%2fentrada.ogg`,
    `${ORG}/${CONVERSATION}/entrada.ogg?download=1`,
    `${ORG}/${CONVERSATION}/entrada.ogg#fragmento`,
    `${ORG}/${CONVERSATION}/en\ttrada.ogg`,
    `${ORG}/${CONVERSATION}/en\ntrada.ogg`,
    `${ORG}/${CONVERSATION}/entrada.ogg `,
    `${ORG}/${CONVERSATION}/entrada\u0000.ogg`,
  ])("refuses non-canonical path before accessing Storage: %j", async (pathLocal) => {
    state.mensagem.media_storage_path = pathLocal;
    for (const formato of ["", "?baixar=1", "?formato=aac"]) {
      const answer = await ask(formato);
      expect(answer.status).toBe(404);
      expect(answer.headers.get("location")).toBeNull();
      expect(await answer.json()).toMatchObject({ error: { code: "not_found", message: "Message has no media." } });
    }
    expect(state.assinar).not.toHaveBeenCalled();
    expect(state.baixar).not.toHaveBeenCalled();
    expect(state.converter).not.toHaveBeenCalled();
    expect(state.buscarNoCanal).not.toHaveBeenCalled();
  });

  it("continues downloading the authorized object for AAC playback", async () => {
    const answer = await ask("?formato=aac");
    expect(answer.status).toBe(200);
    expect(state.baixar).toHaveBeenCalledExactlyOnceWith(`${ORG}/${CONVERSATION}/entrada.ogg`);
    expect(state.converter).toHaveBeenCalledExactlyOnceWith(Buffer.from("ogg"), ORG);
    expect(state.assinar).not.toHaveBeenCalled();
  });

  it("without object persisted, continues searching for media on authorized channel", async () => {
    state.mensagem.media_storage_path = null;
    state.buscarNoCanal.mockResolvedValueOnce({ buffer: Buffer.from("canal"), mime: "image/png" });
    const answer = await ask();
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("canal");
    expect(state.buscarNoCanal).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ organizationId: ORG }));
    expect(state.assinar).not.toHaveBeenCalled();
    expect(state.baixar).not.toHaveBeenCalled();
  });
});
