// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { isDeepStrictEqual } from "node:util";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
  storage: {
    remove: vi.fn(),
    upload: vi.fn(),
    download: vi.fn(),
  },
  objetos: new Map<string, Uint8Array>(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => h.storage } }),
}));

import { DELETE, PATCH } from "@/app/api/v1/message-templates/[id]/route";
import { POST } from "@/app/api/v1/message-templates/[id]/midias/route";
import { GET } from "@/app/api/v1/message-templates/[id]/midias/[indice]/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const TPL = "22222222-2222-4222-8222-222222222222";
const USER = "55555555-5555-4555-8555-555555555555";

const media = (org: string, n: number) => ({
  storage_path: `${org}/templates/${TPL}/0a0b0c0d-0000-4000-8000-00000000000${n}.jpg`,
  media_mime: "image/jpeg",
  media_size_bytes: n,
});
const my = (n: number) => media(ORG, n);
const alheia = (n: number) => media(OTHER_ORG, n);

type Row = Record<string, unknown>;


function template(row: Row | null) {
  const state = { linha: row, updates: [] as Row[], antesDeGravar: null as (() => void) | null,
    erroDeGravacao: null as { message: string } | null,
    perderConfirmacao: null as "rejeicao" | "erro" | null };
  h.from.mockImplementation(() => {
    let op: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    const filters = new Map<string, unknown>();
    const resolve = async () => {
      if (op === "update" && state.antesDeGravar) {
        const competitor = state.antesDeGravar;
        state.antesDeGravar = null;
        competitor();
      }
      if (!state.linha) return { data: null, error: null, count: 0 };
      if (op === "update" && state.erroDeGravacao) return { data: null, error: state.erroDeGravacao, count: null };
      if (filters.has("midias")) {
        const expected = JSON.parse(String(filters.get("midias")));
        if (!isDeepStrictEqual(state.linha.midias, expected)) return { data: null, error: null, count: 0 };
      }
      if (op === "update") {
        state.updates.push(patch);
        Object.assign(state.linha, patch);
        if (state.perderConfirmacao === "rejeicao") throw new Error("resposta perdida depois do commit");
        if (state.perderConfirmacao === "erro") return { data: null, error: { message: "fetch_failed" }, count: null };
      }
      const data = { ...state.linha };
      if (op === "delete") state.linha = null;
      return { data, error: null, count: 1 };
    };
    const b = {
      select: () => b,
      eq: (column: string, value: unknown) => {
        filters.set(column, value);
        return b;
      },
      update: (v: Row) => {
        op = "update";
        patch = v;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      maybeSingle: resolve,
      single: resolve,
    };
    return b;
  });
  return state;
}

const params = { params: Promise.resolve({ id: TPL }) };
const json = (method: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/v1/message-templates/${TPL}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
function multipart(bytes: number[], fields: Record<string, string> = {}) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], "foto.jpg", { type: "image/jpeg" }));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return pedidoComTamanho(`http://localhost/api/v1/message-templates/${TPL}/midias`, {
    method: "POST",
    body: form,
  });
}
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];
const OGG = [0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0];
const audio = (n: number) => ({ ...my(n),
  storage_path: my(n).storage_path.replace(".jpg", ".ogg"), media_mime: "audio/ogg" });

function howRole(role: string) {
  h.guard.mockResolvedValue({ ok: true, user: { id: USER, idioma: "pt" }, org: { orgId: ORG, role } });
}

beforeEach(() => {
  vi.resetAllMocks();
  howRole("manager");
  h.apoio.mockResolvedValue(null);
  h.storage.remove.mockResolvedValue({ error: null });
  h.objetos.clear();
  h.storage.remove.mockImplementation(async (paths: string[]) => {
    paths.forEach((path) => h.objetos.delete(path));
    return { error: null };
  });
  h.storage.upload.mockImplementation(async (path: string, bytes: Uint8Array) => {
    h.objetos.set(path, new Uint8Array(bytes));
    return { error: null };
  });
  h.storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(JPEG)]), error: null });
});

describe("PATCH /message-templates/:id — media", () => {
  it("path of another template/org in the body: 422, without updating and without deleting anything", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [my(1), alheia(2)] });

    const r = await PATCH(json("PATCH", { midias: [alheia(2)] }), params);

    expect(r.status).toBe(422);
    expect(db.updates).toHaveLength(0);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it("removes from the list and writes the LINE entries, not the body mime", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [my(1), my(2)] });

    const r = await PATCH(json("PATCH", { midias: [{ ...my(2), media_mime: "text/html" }] }), params);

    expect(r.status).toBe(200);
    expect(db.updates[0]!.midias).toEqual([my(2)]);
    expect(h.storage.remove).toHaveBeenCalledWith([my(1).storage_path]);
  });

  it.each([
    ["outra organização", alheia(2)],
    ["outro template próprio", { ...my(2), storage_path: my(2).storage_path.replace(TPL, USER) }],
  ])("repairs %s reference without deleting its bytes", async (nameLocal, external) => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [my(1), external] });
    h.objetos.set(my(1).storage_path, new Uint8Array(JPEG));
    h.objetos.set(external.storage_path, new Uint8Array(OGG));
    const r = await PATCH(json("PATCH", { midias: [] }), params);
    expect(r.status).toBe(200);
    expect(db.linha!.midias).toEqual([]);
    expect(h.storage.remove).toHaveBeenCalledExactlyOnceWith([my(1).storage_path]);
    expect(h.objetos.has(my(1).storage_path)).toBe(false);
    expect(h.objetos.get(external.storage_path)).toEqual(new Uint8Array(OGG));
  });

  it.each([null, {}, { storage_path: 7 }, "arquivo", ["arquivo"]].map((entry) => ({ entrada: entry })))(
    "Malformed JSONB input is rejected before taking effect ($input)", async ({ entrada: entry }) => {
      const db = template({ id: TPL, owner_user_id: USER, midias: [entry] });
      const r = await PATCH(json("PATCH", { midias: [] }), params);
      expect(r.status).toBe(409);
      expect(db.updates).toHaveLength(0);
      expect(h.storage.remove).not.toHaveBeenCalled();
    },
  );
});

describe("DELETE /message-templates/:id", () => {
  it("delete only what belongs to this template from the bucket", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [my(1), alheia(2)] });

    const r = await DELETE(json("DELETE"), params);

    expect(r.status).toBe(204);
    expect(h.storage.remove).toHaveBeenCalledTimes(1);
    expect(h.storage.remove).toHaveBeenCalledWith([my(1).storage_path]);
  });
});

describe("POST /message-templates/:id/midias", () => {
  it("bytes that are not JPEG/PNG: 415, nothing goes up (declared content-type does not decide)", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [] });

    const r = await POST(await multipart([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]), params);

    expect(r.status).toBe(415);
    expect(h.storage.upload).not.toHaveBeenCalled();
    expect(db.updates).toHaveLength(0);
  });

  it("agent in shared template: 403, nothing goes up", async () => {
    howRole("agent");
    template({ id: TPL, owner_user_id: null, midias: [] });

    const r = await POST(await multipart(JPEG), params);

    expect(r.status).toBe(403);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("6th image: 422, nothing goes up", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [1, 2, 3, 4, 5].map(my) });

    const r = await POST(await multipart(JPEG), params);

    expect(r.status).toBe(422);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("Valid JPEG: the path is generated in the template prefix and enters the line", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [my(1)] });

    const r = await POST(await multipart(JPEG), params);

    expect(r.status).toBe(200);
    const path = h.storage.upload.mock.calls[0]![0] as string;
    expect(path.startsWith(`${ORG}/templates/${TPL}/`)).toBe(true);
    expect((db.updates[0]!.midias as { storage_path: string }[]).map((m) => m.storage_path)).toEqual([
      my(1).storage_path,
      path,
    ]);
  });
});

describe("audio switching and competition from the entire list", () => {
  it("replaces the audio input on the ceiling5 and only cleans the old one after recording", async () => {
    const current = [...[1, 2, 3, 4].map(my), audio(5)];
    const db = template({ id: TPL, owner_user_id: USER, midias: current });
    h.storage.remove.mockImplementation(async (paths) => {
      expect(db.updates).toHaveLength(1);
      expect((db.linha!.midias as Row[]).some((m) => m.storage_path === audio(5).storage_path)).toBe(false);
      expect(paths).toEqual([audio(5).storage_path]);
      return { error: null };
    });

    const r = await POST(await multipart(OGG, {
      substituir_audio: audio(5).storage_path, midias_esperadas: JSON.stringify(current),
    }), params);

    expect(r.status).toBe(200);
    const path = h.storage.upload.mock.calls[0]![0] as string;
    expect(db.linha!.midias).toEqual([...current.slice(0, 4), {
      storage_path: path, media_mime: "audio/ogg", media_size_bytes: OGG.length,
    }]);
    expect(h.storage.remove).toHaveBeenCalledTimes(1);
  });

  it("upload refused leaves old reference without removing object", async () => {
    const current = [audio(1)];
    const db = template({ id: TPL, owner_user_id: USER, midias: current });
    h.storage.upload.mockResolvedValue({ error: { message: "falha sintética" } });
    const r = await POST(await multipart(OGG, { substituir_audio: audio(1).storage_path }), params);
    expect(r.status).toBe(500);
    expect(db.linha!.midias).toEqual(current);
    expect(db.updates).toHaveLength(0);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  const substitutionsInvalid: Array<[string, string, number[]]> = [
    ["entrada ausente", audio(2).storage_path, OGG],
    ["prefixo alheio mesmo presente na linha", alheia(2).storage_path, OGG],
    ["imagem não substitui o áudio", audio(1).storage_path, JPEG],
  ];
  it.each(substitutionsInvalid)("refuses %s before upload", async (nameLocal, referencia, bytes) => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [audio(1), alheia(2)] });
    const r = await POST(await multipart(bytes, { substituir_audio: referencia }), params);
    expect([409, 422]).toContain(r.status);
    expect(h.storage.upload).not.toHaveBeenCalled();
    expect(h.storage.remove).not.toHaveBeenCalled();
    expect(db.updates).toHaveLength(0);
  });

  it("old expected snapshot refuses to remove an audio that has already changed", async () => {
    const current = [my(1), audio(3)];
    const db = template({ id: TPL, owner_user_id: USER, midias: current });
    const r = await PATCH(json("PATCH", {
      midias: [my(1)], midias_esperadas: [my(1), audio(2)],
    }), params);
    expect(r.status).toBe(409);
    expect(db.linha!.midias).toEqual(current);
    expect(db.updates).toHaveLength(0);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it("PATCH without legacy snapshot also does not restore list read before a concurrent switch", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [my(1), audio(2)] });
    const concorrentes = [my(1), audio(3)];
    db.antesDeGravar = () => { db.linha!.midias = concorrentes; };
    const r = await PATCH(json("PATCH", { midias: [audio(2)] }), params);
    expect(r.status).toBe(409);
    expect(db.linha!.midias).toEqual(concorrentes);
    expect(db.updates).toHaveLength(0);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it("legacy upload does not overwrite competitor exchange and only cleans the own upload", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [audio(1)] });
    const concorrentes = [audio(2)];
    db.antesDeGravar = () => { db.linha!.midias = concorrentes; };
    const r = await POST(await multipart(OGG), params);
    expect(r.status).toBe(409);
    expect(db.linha!.midias).toEqual(concorrentes);
    expect(db.updates).toHaveLength(0);
    const own = h.storage.upload.mock.calls[0]![0];
    expect(h.storage.remove).toHaveBeenCalledExactlyOnceWith([own]);
  });

  it.each(["erro estruturado", "rejeição"])("writing error without confirmation (%s) keeps the upload uncertain", async (modo) => {
    const current = [audio(1)];
    const db = template({ id: TPL, owner_user_id: USER, midias: current });
    if (modo === "erro estruturado") db.erroDeGravacao = { message: "falha sintética" };
    else db.antesDeGravar = () => { throw new Error("falha sintética"); };
    const r = await POST(await multipart(OGG, { substituir_audio: audio(1).storage_path }), params);
    expect(r.status).toBe(500);
    expect(db.linha!.midias).toEqual(current);
    expect(db.updates).toHaveLength(0);
    expect(h.objetos.has(h.storage.upload.mock.calls[0]![0] as string)).toBe(true);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it("rejection of subsequent cleaning does not turn persisted swap into failure", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [audio(1)] });
    h.storage.remove.mockRejectedValue(new Error("falha sintética"));
    const r = await POST(await multipart(OGG, { substituir_audio: audio(1).storage_path }), params);
    expect(r.status).toBe(200);
    expect(db.updates).toHaveLength(1);
    expect((db.linha!.midias as Row[])[0]!.storage_path).toBe(h.storage.upload.mock.calls[0]![0]);
  });

  it.each(["rejeicao", "erro"] as const)("commit followed by lost commit (%s) preserves the bytes of the new reference", async (modo) => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [audio(1)] });
    h.objetos.set(audio(1).storage_path, new Uint8Array(OGG));
    db.perderConfirmacao = modo;
    const r = await POST(await multipart(OGG, { substituir_audio: audio(1).storage_path }), params);
    expect(r.status).toBe(500);
    expect(db.updates).toHaveLength(1);
    const referencia = (db.linha!.midias as Row[])[0]!.storage_path as string;
    expect(referencia).toBe(h.storage.upload.mock.calls[0]![0]);
    expect(h.objetos.get(referencia)).toEqual(new Uint8Array(OGG));
    expect(h.objetos.has(audio(1).storage_path)).toBe(true);
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it.each(["rejeicao", "erro"] as const)("first upload persisted without confirmation (%s) keeps line/bytes", async (modo) => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [] });
    db.perderConfirmacao = modo;
    const r = await POST(await multipart(OGG, { midias_esperadas: "[]" }), params);
    expect(r.status).toBe(500);
    expect(db.updates).toHaveLength(1);
    const referencia = (db.linha!.midias as Row[])[0]!.storage_path as string;
    expect(h.objetos.get(referencia)).toEqual(new Uint8Array(OGG));
    expect(h.storage.remove).not.toHaveBeenCalled();
  });

  it.each([null, {}, { storage_path: 7 }, "arquivo", ["arquivo"]].map((entry) => ({ entrada: entry })))(
    "upload refuses malformed JSONB input before Storage ($input)", async ({ entrada: entry }) => {
      const db = template({ id: TPL, owner_user_id: USER, midias: [entry] });
      const r = await POST(await multipart(OGG), params);
      expect(r.status).toBe(409);
      expect(db.updates).toHaveLength(0);
      expect(h.storage.upload).not.toHaveBeenCalled();
      expect(h.storage.remove).not.toHaveBeenCalled();
    },
  );

  it("null multipart snapshot is refused before upload;[] remains valid snapshot", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [] });
    const r = await POST(await multipart(OGG, { midias_esperadas: "null" }), params);
    expect(r.status).toBe(422);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("positive control: snapshot[] allows appending to empty line", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [] });
    const r = await POST(await multipart(OGG, { midias_esperadas: "[]" }), params);
    expect(r.status).toBe(200);
    expect(db.updates).toHaveLength(1);
  });
});

describe("GET /message-templates/:id/midias/:index", () => {
  const get = (index: string) =>
    GET(new NextRequest(`http://localhost/api/v1/message-templates/${TPL}/midias/${index}`), {
      params: Promise.resolve({ id: TPL, indice: index }),
    });

  it("foreign path recorded on line: 404, without downloading", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [alheia(1)] });

    const r = await get("0");

    expect(r.status).toBe(404);
    expect(h.storage.download).not.toHaveBeenCalled();
  });

  it("path of this template: returns the bytes", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [my(1)] });

    const r = await get("0");

    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toBe("image/jpeg");

    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect(h.storage.download).toHaveBeenCalledWith(my(1).storage_path);
  });
});
