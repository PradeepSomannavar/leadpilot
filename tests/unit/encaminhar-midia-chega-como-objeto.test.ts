import { afterEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { encaminharMensagem } from "@/lib/inbox/encaminhar-mensagem";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORIGIN_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN_CONV = "33333333-3333-4333-8333-333333333333";
const DESTINATION_CONV = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const USER = "77777777-7777-4777-8777-777777777777";
const WAHA_BASE = "http://localhost:3030";


const URL_DO_WAHA = "http://localhost:3000/api/files/default/ABC.jpg";

const OBJECT_IN_ORIGIN = `${ORG}/${ORIGIN_CONV}/m1.jpg`;
const OBJECT_IN_DESTINATION = `${ORG}/${DESTINATION_CONV}/m1.jpg`;


const { copias, copy, signedUrl } = vi.hoisted(() => {
  const copias: Array<{ origem: string; destino: string }> = [];
  return {
    copias,
    copy: vi.fn(async (origin: string, destination: string) => {
      copias.push({ origem: origin, destino: destination });
      return { error: null };
    }),
    signedUrl: vi.fn(async () => ({
      data: { signedUrl: "https://storage.example/sign/m1.jpg" },
      error: null,
    })),
  };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ copy, createSignedUrl: signedUrl }) },
  }),
}));

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
  idioma: "en",
};


function conversationRow() {
  return {
    id: DESTINATION_CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    contacts: { phone_number: "+553****8888", wa_identity: null, is_blocked: false },
    channel_sessions: {
      provider: "waha",
      waha_session_name: "default",
      status: "WORKING",
      archived_at: null,
    },
  };
}


function originReceived(extra: Record<string, unknown> = {}) {
  return {
    id: ORIGIN_ID,
    organization_id: ORG,
    conversation_id: ORIGIN_CONV,
    type: "image",
    body: "Olha o comprovante",
    media_url: URL_DO_WAHA,
    media_storage_path: OBJECT_IN_ORIGIN,
    media_mime: "image/jpeg",
    revoked_at: null,
    ...extra,
  };
}

function doubleWith(origin: Record<string, unknown>) {
  return criarDubleDoHandler({ conversation: conversationRow(), mensagensIniciais: [origin] });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  copias.length = 0;
  vi.clearAllMocks();
});

describe("forward received media — copied object, never the raw media_url", () => {
  it("copies the object to the DESTINATION folder and sends it via media_storage_path", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn(async (...args: unknown[]) =>
      Response.json({ id: { _serialized: "MEDIA1" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { supabase, capturas } = doubleWith(originReceived());

    const message = await encaminharMensagem(supabase, ctx, {
      messageId: ORIGIN_ID,
      conversationIdDestino: DESTINATION_CONV,
      via: "session",
    });


    expect(copias).toEqual([{ origem: OBJECT_IN_ORIGIN, destino: OBJECT_IN_DESTINATION }]);

    expect(signedUrl).toHaveBeenCalledWith(OBJECT_IN_DESTINATION, 600);

    const rowRecorded = (capturas.inserts.messages ?? [])[0] as Record<string, unknown>;
    expect(rowRecorded.media_storage_path).toBe(OBJECT_IN_DESTINATION);
    expect(rowRecorded.media_url).toBeNull();

    expect(fetchMock.mock.calls.some(([url]) => String(url) === `${WAHA_BASE}/api/sendImage`)).toBe(
      true,
    );
    expect(message.status).toBe("sent");
    expect(message.conversation_id).toBe(DESTINATION_CONV);
  });

  it("media not yet persisted (only the WAHA URL): refusal with TRANSLATED reason, never with the technical text", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { supabase, capturas } = doubleWith(
      originReceived({ media_storage_path: null, body: "Olha o comprovante" }),
    );

    await expect(
      encaminharMensagem(supabase, ctx, {
        messageId: ORIGIN_ID,
        conversationIdDestino: DESTINATION_CONV,
        via: "session",
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "nao_encaminhavel",
      message:
        "This message's media hasn't reached the CRM yet. Try forwarding again in a few seconds.",
    });



    expect(fetchMock).not.toHaveBeenCalled();
    expect(capturas.inserts.messages ?? []).toEqual([]);
    expect(copias).toEqual([]);
  });

  it("Meta media-url (meta-media:<id>): same translated refusal", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    vi.stubGlobal("fetch", vi.fn());
    const { supabase } = doubleWith(
      originReceived({ media_storage_path: null, media_url: "meta-media:123456", type: "document" }),
    );

    await expect(
      encaminharMensagem(supabase, ctx, {
        messageId: ORIGIN_ID,
        conversationIdDestino: DESTINATION_CONV,
        via: "session",
      }),
    ).rejects.toMatchObject({ status: 422, code: "nao_encaminhavel" });
  });

  it("our object outside the source conversation is not copied — high refusal", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    vi.stubGlobal("fetch", vi.fn());
    const { supabase } = doubleWith(

      originReceived({ media_storage_path: `${ORG}/${DESTINATION_CONV}/../${ORIGIN_CONV}/x.jpg` }),
    );

    await expect(
      encaminharMensagem(supabase, ctx, {
        messageId: ORIGIN_ID,
        conversationIdDestino: DESTINATION_CONV,
        via: "session",
      }),
    ).rejects.toMatchObject({ status: 422, code: "nao_encaminhavel" });
    expect(copias).toEqual([]);
  });

  it("proposal in PDF (object outside the conversation folder): decline without 'try again'", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    vi.stubGlobal("fetch", vi.fn());
    const { supabase } = doubleWith(


      originReceived({
        media_storage_path: `${ORG}/88888888-8888-4888-8888-888888888888.pdf`,
        type: "document",
      }),
    );

    await expect(
      encaminharMensagem(supabase, ctx, {
        messageId: ORIGIN_ID,
        conversationIdDestino: DESTINATION_CONV,
        via: "session",
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "nao_encaminhavel",
      message: "This media can't be forwarded.",
    });
    expect(copias).toEqual([]);
  });
});
