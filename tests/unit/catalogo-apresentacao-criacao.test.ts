// @vitest-environment node
import { File as NodeFile } from "node:buffer";
import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

const mocks = vi.hoisted(() => ({
  cliente: vi.fn(), upload: vi.fn(), remover: vi.fn(), assinar: vi.fn(), audit: vi.fn(), ligada: vi.fn(), transcodificar: vi.fn(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn(async () => ({
  ok: true, org: { orgId: "a0647000-0000-4000-8000-000000000001", role: "manager" },
  user: { id: "a0647000-1111-4000-8000-000000000001", idioma: "pt-BR" },
})) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.cliente }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  storage: { from: () => ({ upload: mocks.upload, remove: mocks.remover, createSignedUrl: mocks.assinar }) },
}) }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (s: string) => s }));
vi.mock("@/lib/messaging/media/voice-transcode", () => ({ transcodificarNotaDeVoz: mocks.transcodificar }));
vi.mock("@/lib/catalogo/apresentacao-ligada", () => ({ apresentacaoDoCatalogoLigada: mocks.ligada }));

import { GET, PATCH } from "@/app/api/v1/products/[id]/ai-presentation/route";
import { POST, DELETE } from "@/app/api/v1/products/[id]/ai-presentation/audio/route";

const ORG = "a0647000-0000-4000-8000-000000000001";
const PROD = "a0647000-2222-4000-8000-000000000001";
const ID = "a0647000-3333-4000-8000-000000000001";
const T_0 = "2026-10-25T12:00:00.000Z";
const T_1 = "2026-10-25T12:00:01.000Z";
const AUDIO_PREVIOUS = `${ORG}/${PROD}/a0647000-4444-4000-8000-000000000001.ogg`;
type Row = Record<string, unknown>;
let presentation: Row | null;
let beforeOfUpdate: (() => void) | undefined;
let writes: Row[];

function row(extra: Row = {}): Row {
  return { id: ID, organization_id: ORG, catalog_product_id: PROD, enabled: false, kind: "text",
    title: null, text_content: null, use_catalog_photos: false, show_price: false,
    audio_storage_path: null, audio_mime: null, audio_size_bytes: null,
    created_at: T_0, updated_at: T_0, ...extra };
}



function database() {
  return { from(table: string) {
    const filters: ((l: Row) => boolean)[] = [];
    let patch: Row | undefined;
    let inserida: Row | undefined;
    const q = {
      select: () => q,
      eq(field: string, valueLocal: unknown) { filters.push(l => l[field] === valueLocal); return q; },
      update(values: Row) { patch = values; return q; },
      insert(values: Row) { inserida = values; return q; },
      async maybeSingle() {
        if (table === "catalog_products") {
          const product = { id: PROD, organization_id: ORG, fotos: [] };
          return { data: filters.every(f => f(product)) ? { ...product } : null, error: null };
        }
        if (table !== "catalog_product_presentations") throw new Error(`tabela inesperada: ${table}`);
        if (inserida) {
          if (presentation) return { data: null, error: { code: "23505" } };
          presentation = row({ ...inserida, updated_at: T_1 });
          writes.push({ operacao: "insert", ...inserida });
          return { data: structuredClone(presentation), error: null };
        }
        if (patch) beforeOfUpdate?.();
        const target = presentation && filters.every(f => f(presentation!)) ? presentation : null;
        if (patch && target) {
          Object.assign(target, patch, { updated_at: T_1 });
          writes.push({ operacao: "update", ...patch });
        }
        return { data: target ? structuredClone(target) : null, error: null };
      },
    };
    return q;
  } };
}

const ctx = () => ({ params: Promise.resolve({ id: PROD }) });
const data = (expected_updated_at: string | null) => ({ enabled: false, kind: "text", title: "Title",
  text_content: "Apresentação sintética", use_catalog_photos: false, show_price: false, expected_updated_at });
const jsonRequest = (value: unknown) => ({ json: async () => value }) as NextRequest;
function audioRequest(expected: string | null): Promise<NextRequest> {


  const bytes = Buffer.alloc(64);
  bytes.write("OggS", 0); bytes.write("OpusHead", 28);
  return requestOfFile(bytes, "voz-sintetica.ogg", "audio/ogg;codecs=opus", expected ?? "null");
}

beforeEach(() => {
  vi.clearAllMocks();
  presentation = null; beforeOfUpdate = undefined; writes = [];
  mocks.cliente.mockResolvedValue(database());
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remover.mockResolvedValue({ error: null });
  mocks.assinar.mockResolvedValue({ data: { signedUrl: "https://test-placeholder.invalid/audio" }, error: null });
  mocks.audit.mockResolvedValue(undefined);
  mocks.ligada.mockResolvedValue(true);
  mocks.transcodificar.mockImplementation(() => { throw new Error("transcode real não autorizado neste teste de CAS"); });
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("rede real proibida neste teste isolado"); }));
});
afterEach(() => { vi.unstubAllGlobals(); });

function requestOfFile(bytes: Buffer, name: string, type: string, expected = "null"): Promise<NextRequest> {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name, { type: type }));
  form.set("expected_updated_at", expected);
  return pedidoComTamanho(`http://localhost/api/v1/products/${PROD}/ai-presentation/audio`, { method: "POST", body: form });
}
const OGG_CONVERTED = (() => {
  const bytes = Buffer.alloc(64);
  bytes.write("OggS", 0); bytes.write("OpusHead", 28);
  return bytes;
})();

describe("capacity off: both routes refuse and nothing is recorded", () => {
  it.each([
    ["GET", () => GET(jsonRequest(null), ctx())],
    ["PATCH", () => PATCH(jsonRequest(data(null)), ctx())],
    ["POST de áudio", async () => POST(await audioRequest(null), ctx())],
    ["DELETE de áudio", () => DELETE(jsonRequest({ expected_updated_at: null }), ctx())],
  ])("%s returns module_disabled", async (nameLocal, call) => {
    mocks.ligada.mockResolvedValue(false);
    const answer = await call();
    expect(answer.status).toBe(422);
    expect((await answer.json()).error.code).toBe("module_disabled");
    expect(writes).toEqual([]);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("iPhone audio in presentation", () => {
  it("m4a goes into conversion marked as a voice note and is saved in ogg", async () => {
    mocks.transcodificar.mockResolvedValue({ buffer: OGG_CONVERTED, mime: "audio/ogg;codecs=opus", convertido: true });
    const m4 = Buffer.from("ftypM4A sintético");
    const answer = await POST(await requestOfFile(m4, "voz.m4a", "audio/x-m4a"), ctx());
    expect(answer.status).toBe(201);
    expect(mocks.transcodificar).toHaveBeenCalledWith(expect.objectContaining({ mime: "audio/x-m4a", notaDeVoz: true }));
    expect(mocks.upload).toHaveBeenCalledOnce();
  });

  it("whoever doesn't convert receives 415 with the reason, without increasing anything", async () => {
    const mp3 = Buffer.from("ID3 sintético");
    mocks.transcodificar.mockResolvedValue({ buffer: mp3, mime: "audio/mpeg", convertido: false });
    const answer = await POST(await requestOfFile(mp3, "voz.mp3", "audio/mpeg"), ctx());
    expect(answer.status).toBe(415);
    expect((await answer.json()).error.message).toContain("M4A");
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("small m4a that converts to Opus above 16 MB receives 413, without increasing anything", async () => {
    const large = Buffer.alloc(16 * 1024 * 1024 + 1);
    large.write("OggS", 0); large.write("OpusHead", 28);
    mocks.transcodificar.mockResolvedValue({ buffer: large, mime: "audio/ogg;codecs=opus", convertido: true });
    const answer = await POST(await requestOfFile(Buffer.from("ftypM4A sintético"), "voz.m4a", "audio/x-m4a"), ctx());
    expect(answer.status).toBe(413);
    expect((await answer.json()).error).toMatchObject({ code: "payload_too_large", message: "The audio must be up to 16 MB." });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});

describe("new presentation uses null revision and edits remain conditional", () => {
  it("Absent GET returns the null that the screen will use, without creating a hidden line", async () => {
    const answer = await GET(jsonRequest(null), ctx());
    expect(answer.status).toBe(200);
    expect((await answer.json()).data.updated_at).toBeNull();
    expect(presentation).toBeNull(); expect(writes).toEqual([]);
  });

  it("Initial PATCH with expected null creates the presentation", async () => {
    const answer = await PATCH(jsonRequest(data(null)), ctx());
    expect(answer.status).toBe(200);
    expect(presentation).toMatchObject({ organization_id: ORG, catalog_product_id: PROD, text_content: "Apresentação sintética" });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.operacao).toBe("insert");
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("Initial POST with expected null creates the audio in the product namespace", async () => {
    const answer = await POST(await audioRequest(null), ctx());
    expect(answer.status).toBe(201);
    expect(presentation).toMatchObject({ organization_id: ORG, catalog_product_id: PROD, kind: "audio", audio_mime: "audio/ogg;codecs=opus" });
    expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${ORG}/${PROD}/[0-9a-f-]{36}\\.ogg$`)), expect.any(Buffer), expect.objectContaining({ upsert: false }));
    expect(writes[0]!.operacao).toBe("insert");
  });

  it("control: editing with correct revision updates the same line", async () => {
    presentation = row();
    const answer = await PATCH(jsonRequest(data(T_0)), ctx());
    expect(answer.status).toBe(200);
    expect(presentation).toMatchObject({ id: ID, updated_at: T_1, text_content: "Apresentação sintética" });
    expect(writes[0]!.operacao).toBe("update");
  });

  it("null revision does not overwrite existing presentation", async () => {
    presentation = row();
    const before = structuredClone(presentation);
    expect((await PATCH(jsonRequest(data(null)), ctx())).status).toBe(409);
    expect(presentation).toEqual(before); expect(writes).toEqual([]);
  });

  it("losing the CAS between reading and UPDATE preserves the edit that gained", async () => {
    presentation = row();
    beforeOfUpdate = () => { Object.assign(presentation!, { updated_at: T_1, text_content: "Edição concorrente" }); };
    const answer = await PATCH(jsonRequest(data(T_0)), ctx());
    expect(answer.status).toBe(409);
    expect(presentation).toMatchObject({ id: ID, text_content: "Edição concorrente", updated_at: T_1 });
    expect(writes).toEqual([]); expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("upload that loses CAS only removes your new file, preserving the winning audio", async () => {
    presentation = row({ kind: "audio", audio_storage_path: AUDIO_PREVIOUS, audio_mime: "audio/ogg;codecs=opus", audio_size_bytes: 64 });
    beforeOfUpdate = () => { Object.assign(presentation!, { updated_at: T_1 }); };
    const answer = await POST(await audioRequest(T_0), ctx());
    expect(answer.status).toBe(409);
    const newPath = mocks.upload.mock.calls[0]![0] as string;
    expect(newPath).not.toBe(AUDIO_PREVIOUS);
    expect(mocks.remover).toHaveBeenCalledExactlyOnceWith([newPath]);
    expect(presentation).toMatchObject({ audio_storage_path: AUDIO_PREVIOUS, updated_at: T_1 });
    expect(writes).toEqual([]); expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("remove presentation audio missing is the no-op predicted by the route", async () => {
    const answer = await DELETE(jsonRequest({ expected_updated_at: null }), ctx());
    expect(answer.status).toBe(200);
    expect((await answer.json()).data.updated_at).toBeNull();
    expect(writes).toEqual([]); expect(mocks.remover).not.toHaveBeenCalled();
  });
});
