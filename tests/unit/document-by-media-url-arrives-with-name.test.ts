import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { createHandlerDouble } from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }),
    },
    from: () => {
      const target: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
      };
      target.select = () => target;
      target.eq = () => target;
      target.is = () => target;
      return target;
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const PLAN = {
  id: CONV,
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: SESSION,
  is_group: false,
  group_chat_id: null,
  provider_conversation_id: null,
  contacts: {
    phone_number: "+595****3685",
    wa_identity: null,
    wa_lid: "999888",
    is_blocked: false,
  },
  channel_sessions: {
    provider: "waha",
    waha_session_name: "default",
    meta_phone_number_id: null,
    zernio_account_id: null,
    status: "WORKING",
    archived_at: null,
  },
};

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-4524",
};

function urlSigned(name: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://test-placeholder.invalid";
  return `${base}/storage/v1/object/sign/whatsapp-media/${name}`;
}


function document(over: Partial<SendMessageInput> = {}): SendMessageInput {
  return {
    conversation_id: CONV,
    type: "document",
    media_url: urlSigned("9f2c1a7b3d.pdf"),
    media_mime: "application/pdf",
    ...over,
  } as SendMessageInput;
}

function answerWaha(id: string) {
  return vi.fn(async (...args: unknown[]) => Response.json({ id }));
}


function bodySend(fetchMock: { mock: { calls: unknown[][] } }): Record<string, unknown> {
  const call = fetchMock.mock.calls.find((c) => String(c[0] ?? "").includes("/api/sendFile"));
  expect(call, "o documento saiu por /api/sendFile").toBeTruthy();
  return JSON.parse(String((call?.[1] as RequestInit | undefined)?.body ?? "{}")) as Record<
    string,
    unknown
  >;
}

function fileDoSend(fetchMock: { mock: { calls: unknown[][] } }): Record<string, unknown> {
  const body = bodySend(fetchMock);
  return (body.file ?? {}) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "hash123");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("document by media_url arrives with the chosen name (#4524)", () => {
  it("RED issue: body with `metadata.media_filename` comes out with THAT name, never `file`", async () => {
    const fetchMock = answerWaha("MEDIA1");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createHandlerDouble({ conversation: PLAN });
    const msg = await sendMessageHandler(
      supabase,
      ctx,
      document({ metadata: { media_filename: "Diagnostico-Clinica-Exemplo.pdf" } }),
    );

    expect(msg.status).toBe("sent");
    const file = fileDoSend(fetchMock);
    expect(file.filename).toBe("Diagnostico-Clinica-Exemplo.pdf");
    expect(String(file.filename).toLowerCase()).not.toBe("file");
  });

  it("new field `media_filename` wins over metadata and URL", async () => {
    const fetchMock = answerWaha("MEDIA2");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createSupabase();
    await sendMessageHandler(
      supabase,
      ctx,
      document({
        media_filename: "Contrato assinado.pdf",
        metadata: { media_filename: "Da metadata.pdf" },
      }),
    );

    expect(fileDoSend(fetchMock).filename).toBe("Contrato assinado.pdf");
  });

  it("without any name, the last segment of the URL becomes the name", async () => {
    const fetchMock = answerWaha("MEDIA3");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createSupabase();
    await sendMessageHandler(supabase, ctx, document());

    expect(fileDoSend(fetchMock).filename).toBe("9f2c1a7b3d.pdf");
  });

  it("URL without extension does not become a meaningless name: MIME-readable reservation", async () => {
    const fetchMock = answerWaha("MEDIA4");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createSupabase();
    await sendMessageHandler(supabase, ctx, document({ media_url: urlSigned("9f2c1a7b3d") }));

    expect(fileDoSend(fetchMock).filename).toBe("documento.pdf");
  });

  it("accent and space arrive intact in the payload", async () => {
    const fetchMock = answerWaha("MEDIA5");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createSupabase();
    await sendMessageHandler(
      supabase,
      ctx,
      document({ media_filename: "Orçamento Ação 2026.pdf" }),
    );

    expect(fileDoSend(fetchMock).filename).toBe("Orçamento Ação 2026.pdf");
  });

  it("SECURITY: name with `../` does not cross — neither in the payload nor in the line", async () => {
    const fetchMock = answerWaha("MEDIA6");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, capturas } = createSupabase();
    await sendMessageHandler(supabase, ctx, document({ media_filename: "../../etc/passwd.pdf" }));

    const name = String(fileDoSend(fetchMock).filename);
    expect(name).toBe("passwd.pdf");
    expect(name).not.toContain("..");
    expect(name).not.toContain("/");

    const row = capturas.inserts.messages?.at(-1) ?? {};
    expect(JSON.stringify(row.metadata)).not.toContain("..");
  });

  it("POSITIVE CONTROL: OLD request (without the new field) is accepted and exits", async () => {
    const fetchMock = answerWaha("MEDIA7");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, capturas } = createSupabase();
    const msg = await sendMessageHandler(supabase, ctx, document());

    expect(msg.status).toBe("sent");
    expect(fetchMock.mock.calls.some((c) => String(c[0] ?? "").includes("/api/sendFile"))).toBe(
      true,
    );


    const row = capturas.inserts.messages?.at(-1) ?? {};
    expect(row.metadata as Record<string, unknown> | undefined).not.toHaveProperty(
      "media_filename",
    );

    expect(fileDoSend(fetchMock).url).toBe(urlSigned("9f2c1a7b3d.pdf"));
  });

  it("empty name, just bars or giant: shipping goes out, with legible reservation", async () => {
    for (const nameExplicit of ["", "   ", "///", `${"a".repeat(600)}.pdf`]) {
      const fetchMock = answerWaha("MEDIA8");
      vi.stubGlobal("fetch", fetchMock);

      const { supabase } = createSupabase();
      const msg = await sendMessageHandler(
        supabase,
        ctx,
        document({ media_filename: nameExplicit }),
      );

      expect(msg.status, `entrada: ${JSON.stringify(nameExplicit.slice(0, 12))}`).toBe("sent");
      const name = String(fileDoSend(fetchMock).filename);
      expect(name.length).toBeGreaterThan(0);
      expect(name).not.toContain("/");
      expect(name.toLowerCase()).not.toBe("file");
      if (nameExplicit.endsWith(".pdf")) expect(name.endsWith(".pdf")).toBe(true);
    }
  });

  it("the line bears the name DECLARED — the card and the download tell the same story", async () => {
    const fetchMock = answerWaha("MEDIA9");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase, capturas } = createSupabase();
    await sendMessageHandler(supabase, ctx, document({ media_filename: "Laudo final.pdf" }));

    const row = capturas.inserts.messages?.at(-1) ?? {};
    expect((row.metadata as Record<string, unknown>).media_filename).toBe("Laudo final.pdf");
  });

  it("the name does not change the URL or MIME of the sent object", async () => {
    const fetchMock = answerWaha("MEDIA10");
    vi.stubGlobal("fetch", fetchMock);

    const { supabase } = createSupabase();
    await sendMessageHandler(
      supabase,
      ctx,
      document({ media_filename: "Outro nome.pdf", media_mime: "application/pdf" }),
    );

    const file = fileDoSend(fetchMock);
    expect(file.url).toBe(urlSigned("9f2c1a7b3d.pdf"));
    expect(file.mimetype).toBe("application/pdf");
    expect(file.filename).toBe("Outro nome.pdf");
  });
});


function createSupabase() {
  return createHandlerDouble({ conversation: PLAN });
}
