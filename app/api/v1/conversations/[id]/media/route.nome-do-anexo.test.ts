// @vitest-environment node
//
// Real multipart (File/FormData) needs the Node realm: jsdom (the project
// default) has its own File/FormData types that NextRequest's multipart parser
// (undici) cannot read. Same pragma as the other upload routes.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NextRequest } from "next/server";

import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAuthDual } from "@/lib/api/auth-dual";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tetoDeEscritaDoToken: vi.fn(async () => null),
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const UPLOAD_URL = `http://localhost/api/v1/conversations/${CONV_ID}/media`;
const ORIGINAL_FILENAME =
  "Dom Travel - Voucher LOC 123456 - Nome do Passageiro - Maceió.pdf";

let uploadedStoragePath: string | null = null;

/** Fake client: the conversation exists in the active organization. */
function existingConversation() {
  const maybeSingle = vi.fn(async () => ({ data: { id: CONV_ID }, error: null }));
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = maybeSingle;
  return { from: vi.fn(() => chain) };
}

/** Fake bucket: records the path the route uploads. */
function acceptingBucket() {
  const upload = vi.fn(async (path: string) => {
    uploadedStoragePath = path;
    return { error: null };
  });
  return { storage: { from: vi.fn(() => ({ upload })) } };
}

function uploadRequest(name: string): Promise<NextRequest> {
  const form = new FormData();
  form.set(
    "file",
    new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: "application/pdf" }),
  );
  return pedidoComTamanho(UPLOAD_URL, { method: "POST", body: form });
}

const ctx = { params: Promise.resolve({ id: CONV_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  uploadedStoragePath = null;
  const supabase = existingConversation();
  vi.mocked(createAdminClient).mockReturnValue(acceptingBucket() as never);
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    supabase,
    organizationId: ORG_ID,
    role: "agent",
    idioma: "pt-BR",
    actor: { type: "user", id: USER_ID, role: "agent" },
  } as never);
});

describe("POST /api/v1/conversations/[id]/media — attachment filename (#4457)", () => {
  it("returns the ORIGINAL filename, including accents, spaces, and hyphens", async () => {
    const { POST } = await import("./route");
    const res = await POST(await uploadRequest(ORIGINAL_FILENAME), ctx);

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { media_filename?: string } };
    expect(json.data.media_filename).toBe(ORIGINAL_FILENAME);
  });

  it("keeps the bucket path random so the original filename is not used as an address", async () => {
    const { POST } = await import("./route");
    await POST(await uploadRequest(ORIGINAL_FILENAME), ctx);

    expect(uploadedStoragePath).toMatch(
      new RegExp(`^${ORG_ID}/${CONV_ID}/out-[0-9a-f-]{36}\\.pdf$`),
    );
    expect(uploadedStoragePath).not.toContain("Voucher");
  });
});
