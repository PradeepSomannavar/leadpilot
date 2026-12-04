// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
  storage: {
    upload: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => h.storage } }),
}));

import { POST } from "@/app/api/v1/message-templates/[id]/midias/route";
import {
  TAMANHO_MAXIMO_DA_MIDIA,
  TAMANHO_MAXIMO_DO_AUDIO,
  ehMidiaDeAudio,
  extensaoDaMidia,
  farejarTipoDeMidia,
  midiaDeAudioDe,
  midiaPertenceAoTemplate,
  mimeDaMidia,
  tetoDaMidia,
} from "@/lib/templates/midias";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const TPL = "22222222-2222-4222-8222-222222222222";
const USER = "55555555-5555-4555-8555-555555555555";


const OGG = [0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];

const MP_3 = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00];

const AAC = [0xff, 0xf1, 0x50, 0x80, 0x00, 0x00, 0x00];

const WAV = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45];

const AMR = [0x23, 0x21, 0x41, 0x4d, 0x52, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];

const MP_4 = [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20];

type Row = Record<string, unknown>;


function template(row: Row | null) {
  const state = { linha: row, updates: [] as Row[] };
  h.from.mockImplementation(() => {
    let op: "select" | "update" = "select";
    let patch: Row = {};
    const b = {
      select: () => b,
      eq: () => b,
      update: (v: Row) => {
        op = "update";
        patch = v;
        return b;
      },
      maybeSingle: async () => {
        if (!state.linha) return { data: null, error: null };
        if (op === "update") {
          state.updates.push(patch);
          Object.assign(state.linha, patch);
        }
        return { data: { ...state.linha }, error: null };
      },
    };
    return b;
  });
  return state;
}

const params = { params: Promise.resolve({ id: TPL }) };

function multipart(bytes: number[] | Uint8Array<ArrayBuffer>, name: string, type: string) {
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const form = new FormData();
  form.append("file", new File([body], name, { type: type }));
  return pedidoComTamanho(`http://localhost/api/v1/message-templates/${TPL}/midias`, {
    method: "POST",
    body: form,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt" },
    org: { orgId: ORG, role: "manager" },
  });
  h.apoio.mockResolvedValue(null);
  h.storage.upload.mockResolvedValue({ error: null });
  h.storage.remove.mockResolvedValue({ error: null });
});

describe("the sniffer decides on BYTES — and the audio is like `midias`", () => {
  it.each([
    ["ogg (OggS/Opus)", OGG, "audio/ogg"],
    ["mp3 (ID3)", MP_3, "audio/mpeg"],
    ["aac (ADTS)", AAC, "audio/aac"],
    ["wav (RIFF/WAVE)", WAV, "audio/wav"],
    ["amr (#!AMR)", AMR, "audio/amr"],
    ["png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "image/png"],
    ["jpeg", JPEG, "image/jpeg"],
  ])("recognizes %s by signature", (nameLocal, bytes, expected) => {
    const type = farejarTipoDeMidia(new Uint8Array(bytes as number[]));
    expect(type).toBe(expected);
    if (!type) throw new Error("esperava um tipo");

    expect(mimeDaMidia(`org/templates/${TPL}/0a0b0c0d-0000-4000-8000-000000000001.${extensaoDaMidia(type)}`)).toBe(
      expected,
    );
  });

  it("do not confuse VIDEO with audio: the MP4 container is left out", () => {


    expect(farejarTipoDeMidia(new Uint8Array(MP_4))).toBeNull();
    expect(farejarTipoDeMidia(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))).toBeNull();
    expect(farejarTipoDeMidia(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBeNull();
  });

  it("the audio path passes through the SAME possession conference as the images", () => {
    const ogg = `${ORG}/templates/${TPL}/0a0b0c0d-0000-4000-8000-000000000001.ogg`;
    expect(midiaPertenceAoTemplate(ogg, ORG, TPL)).toBe(true);
    expect(midiaPertenceAoTemplate(ogg.replace(ORG, OTHER_ORG), ORG, TPL)).toBe(false);
    expect(midiaPertenceAoTemplate(`${ORG}/templates/${TPL}/x.ogg`, ORG, TPL)).toBe(false);
  });

  it("resource type leaves the input PATH of `midias`", () => {
    const audio = {
      storage_path: `${ORG}/templates/${TPL}/0a0b0c0d-0000-4000-8000-000000000001.ogg`,
      media_mime: "image/png",
      media_size_bytes: 10,
    };
    expect(ehMidiaDeAudio(audio)).toBe(true);
    expect(midiaDeAudioDe([audio])).toEqual(audio);
    expect(ehMidiaDeAudio({ storage_path: `${ORG}/templates/${TPL}/x.jpg` })).toBe(false);
  });

  it("the ceiling is the type that was sniffed", () => {
    expect(tetoDaMidia("audio/ogg")).toBe(TAMANHO_MAXIMO_DO_AUDIO);
    expect(tetoDaMidia("audio/mpeg")).toBe(TAMANHO_MAXIMO_DO_AUDIO);
    expect(tetoDaMidia("image/png")).toBe(TAMANHO_MAXIMO_DA_MIDIA);
    expect(TAMANHO_MAXIMO_DO_AUDIO).toBe(16 * 1024 * 1024);
    expect(TAMANHO_MAXIMO_DO_AUDIO).toBeGreaterThan(TAMANHO_MAXIMO_DA_MIDIA);
  });
});

describe("POST /message-templates/:id/midias — audio", () => {
  it("real audio announced as image: the path becomes .ogg and the line stores the audio", async () => {
    const db = template({ id: TPL, owner_user_id: USER, midias: [] });


    const r = await POST(await multipart(OGG, "foto.jpg", "image/png"), params);

    expect(r.status).toBe(200);
    const path = h.storage.upload.mock.calls[0]![0] as string;
    expect(path.startsWith(`${ORG}/templates/${TPL}/`)).toBe(true);
    expect(path.endsWith(".ogg")).toBe(true);
    expect(h.storage.upload.mock.calls[0]![2]).toMatchObject({ contentType: "audio/ogg" });
    expect(db.updates[0]!.midias).toEqual([
      { storage_path: path, media_mime: "audio/ogg", media_size_bytes: 12 },
    ]);
  });

  it("audio over 16 MB: 413 and nothing goes up", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [] });

    const large = new Uint8Array(TAMANHO_MAXIMO_DO_AUDIO + 1);
    large.set(new Uint8Array(OGG), 0);

    const r = await POST(await multipart(large, "longo.ogg", "audio/ogg"), params);

    expect(r.status).toBe(413);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("image above 5 MB remains 413, even with the route's audio ceiling", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [] });

    const large = new Uint8Array(TAMANHO_MAXIMO_DA_MIDIA + 1);
    large.set(new Uint8Array(JPEG), 0);

    const r = await POST(await multipart(large, "foto.jpg", "image/jpeg"), params);

    expect(r.status).toBe(413);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });

  it("type not accepted: 415 and nothing goes up", async () => {
    template({ id: TPL, owner_user_id: USER, midias: [] });

    const r = await POST(await multipart(MP_4, "clipe.m4a", "audio/mp4"), params);

    expect(r.status).toBe(415);
    expect(h.storage.upload).not.toHaveBeenCalled();
  });
});

