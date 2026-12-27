import { describe, expect, it, vi } from "vitest";

import { buildNativeMediaParts } from "./media-parts";
import type { LeadContextMessage } from "@/lib/agent-engine/edge/crm/get-lead-context";

// admin.storage.from(bucket).download(path) → { data: Blob, error: null }
function fakeAdmin(bytes: Buffer, opts: { fail?: boolean } = {}) {
  return {
    storage: {
      from: () => ({
        download: vi.fn(async () =>
          opts.fail
            ? { data: null, error: new Error("boom") }
            : { data: { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }, error: null },
        ),
      }),
    },
  } as never;
}

const imageInbound: LeadContextMessage = {
  direction: "inbound",
  body: "[image]",
  sent_at: "2026-07-23T10:00:00Z",
  type: "image",
  media_storage_path: "org/conv/msg.jpg",
  media_mime: "image/jpeg",
};

describe("buildNativeMediaParts — native vision regression", () => {
  it("inbound image + capable provider + multimodal on → 1 file part with MIME mediaType and Buffer bytes", async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]); // header JPEG
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openai",
      model: "gpt-4o",
      multimodalInput: true,
      admin: fakeAdmin(bytes),
    });
    expect(parts).toHaveLength(1);
    expect(parts[0]!.type).toBe("file");
    expect(parts[0]!.mediaType).toBe("image/jpeg");
    expect(Buffer.isBuffer(parts[0]!.data)).toBe(true);
    expect(parts[0]!.data.equals(bytes)).toBe(true);
  });

  it("multimodalInput=false → []; feature disabled for the agent", async () => {
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openai",
      model: "gpt-4o",
      multimodalInput: false,
      admin: fakeAdmin(Buffer.from([1])),
    });
    expect(parts).toEqual([]);
  });

  it("provider without vision capability → []; textual derivation covers it", async () => {
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "desconhecido",
      model: "modelo-x",
      multimodalInput: true,
      admin: fakeAdmin(Buffer.from([1])),
    });
    expect(parts).toEqual([]);
  });

  it("latest inbound without media → []; never reattaches old history media", async () => {
    const parts = await buildNativeMediaParts({
      messages: [imageInbound, { direction: "inbound", body: "e aí?", sent_at: "2026-07-23T10:05:00Z" }],
      provider: "openai",
      model: "gpt-4o",
      multimodalInput: true,
      admin: fakeAdmin(Buffer.from([1])),
    });
    expect(parts).toEqual([]);
  });

  it("storage download failure → [] without throwing; media never aborts the turn", async () => {
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openai",
      model: "gpt-4o",
      multimodalInput: true,
      admin: fakeAdmin(Buffer.from([1]), { fail: true }),
    });
    expect(parts).toEqual([]);
  });
});

function fakeAdminWithCatalog(bytes: Buffer, supports_vision: boolean | null) {
  const queries: string[] = [];
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = (_c: string, v: string) => {
    queries.push(v);
    return chain;
  };
  chain.is = () => chain;
  chain.maybeSingle = async () => ({ data: supports_vision === null ? null : { supports_vision } });
  return {
    consultas: queries,
    admin: {
      from: () => chain,
      storage: {
        from: () => ({
          download: vi.fn(async () => ({
            data: { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) },
            error: null,
          })),
        }),
      },
    } as never,
  };
}

describe("buildNativeMediaParts — the catalog decides for router providers", () => {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

  it("openrouter + catalog says NO vision → no native parts", async () => {
    const db = fakeAdminWithCatalog(bytes, false);
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openrouter",
      model: "openai/gpt-3.5-turbo",
      multimodalInput: true,
      admin: db.admin,
    });
    expect(parts).toEqual([]);
    expect(db.consultas, "o catálogo nem foi consultado").toContain("openai/gpt-3.5-turbo");
  });

  it("openrouter + catalog says vision available → includes native parts", async () => {


    const db = fakeAdminWithCatalog(bytes, true);
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openrouter",
      model: "openai/gpt-4o",
      multimodalInput: true,
      admin: db.admin,
    });
    expect(parts).toHaveLength(1);
  });

  it("openrouter WITHOUT a catalog row → falls back to prefix, better than nothing", async () => {
    const db = fakeAdminWithCatalog(bytes, null);
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openrouter",
      model: "openai/gpt-4o",
      multimodalInput: true,
      admin: db.admin,
    });
    expect(parts).toHaveLength(1);
  });

  it("⚠️ DIRECT providers incur no database trip; the double throws if queried", async () => {
    const db = fakeAdminWithCatalog(bytes, false);
    (db.admin as unknown as { from: () => never }).from = () => {
      throw new Error("provedor direto NÃO pode consultar o catálogo");
    };
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openai",
      model: "gpt-4o",
      multimodalInput: true,
      admin: db.admin,
    });
    expect(parts).toHaveLength(1);
  });

  it("unavailable catalog does not crash the turn; falls back to the heuristic", async () => {
    const db = fakeAdminWithCatalog(bytes, false);
    (db.admin as unknown as { from: () => never }).from = () => {
      throw new Error("banco fora");
    };
    const parts = await buildNativeMediaParts({
      messages: [imageInbound],
      provider: "openrouter",
      model: "openai/gpt-4o",
      multimodalInput: true,
      admin: db.admin,
    });
    expect(parts).toHaveLength(1);
  });
});
