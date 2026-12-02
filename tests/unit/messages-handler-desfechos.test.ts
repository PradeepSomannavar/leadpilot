import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendMessageHandler } from '@/app/api/v1/messages/_handler';
import { corpoDoEnvio } from '@/lib/agent-engine/edge/crm/send-message';
import type { HandlerCtx } from '@/lib/api/handlers/types';
import { deriveActor } from '@/lib/mcp/auth';
import type { SendMessageInput } from '@/lib/schemas';
import { criarDubleDoHandler } from '@/tests/helpers/duble-do-handler';
import { env } from '@/lib/env';

const ORG = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';
const CONTACT = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';
const USER = '55555555-5555-4555-8555-555555555555';
const WAHA_BASE = 'http://localhost:3030';

const URL_SIGNED_OWN_STORAGE = `${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/sign/propostas/org/a.pdf?token=t`;



const signedUrl = vi.fn<() => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>>(
  async () => ({ data: { signedUrl: 'https://signed.example/a.jpg' }, error: null }),
);
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: signedUrl }) } }),
}));

vi.mock('@/lib/audit', () => ({ audit: vi.fn(async () => {}) }));

type Row = Record<string, unknown>;

interface ConversationShape {
  isGroup?: boolean;
  groupChatId?: string | null;
  phoneNumber?: string | null;
  waIdentity?: string | null;
  isBlocked?: boolean;
  sessionStatus?: string | null;
  provider?: string;

  archivedAt?: string | null;
}

function conversationRow(shape: ConversationShape = {}): Row {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: shape.isGroup ?? false,
    group_chat_id: shape.groupChatId ?? null,
    contacts: {
      phone_number: shape.phoneNumber === undefined ? '+5531999998888' : shape.phoneNumber,
      wa_identity: shape.waIdentity ?? null,
      is_blocked: shape.isBlocked ?? false,
    },
    channel_sessions:
      shape.sessionStatus === null
        ? null
        : {


            provider: shape.provider ?? 'waha',
            waha_session_name: 'default',
            status: shape.sessionStatus ?? 'WORKING',
            archived_at: shape.archivedAt ?? null,
          },
  };
}

function doubleDo(
  conversation: Row,
  templateRow: Row | null = null,
  opts: { semColunaArquivada?: boolean; channelMetadata?: Row } = {},
) {
  return criarDubleDoHandler({
    conversation,
    templateRow,
    channelMetadata: opts.channelMetadata,
    semColunaArquivada: opts.semColunaArquivada,
  }).supabase;
}

const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-1' };

function textInput(over: Partial<SendMessageInput> = {}): SendMessageInput {
  return { conversation_id: CONV, type: 'text', body: 'oi', ...over } as SendMessageInput;
}

function wahaConfigured(configured: boolean) {
  vi.stubEnv('WAHA_API_BASE_URL', configured ? WAHA_BASE : '');
  vi.stubEnv('WAHA_API_KEY', configured ? 'hash123' : '');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  signedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example/a.jpg' }, error: null });
});

describe('sendMessageHandler — the 6 send outcomes', () => {
  it("revalidates the list in the sink, including for automation, without turning the test into an opt-out", async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const actor of [{ type: "ai_agent", id: USER, role: "agent" }, { type: "webhook_source", id: USER }] as const) {
      const message = await sendMessageHandler(doubleDo(conversationRow(), null, {
        channelMetadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [] },
      }), { ...ctx, actor }, textInput());
      expect(message).toMatchObject({ status: "failed", error_code: "pre_go_live" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("authorized number passes through the gate; human response does not depend on the list", async () => {
    wahaConfigured(false);
    const channelMetadata = { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: ["+5531999998888"] };
    const tester = await sendMessageHandler(doubleDo(conversationRow(), null, { channelMetadata }),
      { ...ctx, actor: { type: "ai_agent", id: USER, role: "agent" } }, textInput());
    expect(tester.status).toBe("queued");
    const human = await sendMessageHandler(doubleDo(conversationRow(), null, {
      channelMetadata: { ...channelMetadata, ai_test_phone_numbers: [] },
    }), ctx, textInput());
    expect(human.status).toBe("queued");
  });
  it('1. WAHA not configured: it is queued with queued_reason, nothing goes out over the network', async () => {
    wahaConfigured(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(doubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('waha_not_configured');
    expect(msg.error_code).toBeNull();
    expect(msg.external_id).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('2. No resolvable recipient: failed/missing_phone_number', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ phoneNumber: null, waIdentity: null })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('missing_phone_number');
    expect(msg.error_message).toBe('Contact has no phone number for sending WhatsApp messages.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('3. session not WORKING: gets queued with channel_session_not_working', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ sessionStatus: 'SCAN_QR_CODE' })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('channel_session_not_working');
    expect(msg.error_code).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('4. with media_storage_path: sent + external_id + ack 0, via media endpoint', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ id: { _serialized: 'MEDIA1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow()),
      ctx,
      textInput({ type: 'image', body: undefined, media_storage_path: `${ORG}/${CONV}/a.jpg`, media_mime: 'image/jpeg' }),
    );

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('MEDIA1');
    expect(msg.ack).toBe(0);
    expect(msg.error_code).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === `${WAHA_BASE}/api/sendImage`)).toBe(
      true,
    );
  });

  it('4b. with media_url (without media_storage_path): sent + external_id, via file endpoint', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ id: { _serialized: 'FILE1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow()),
      ctx,
      textInput({ type: 'document', body: undefined, media_url: URL_SIGNED_OWN_STORAGE, media_mime: 'application/pdf' }),
    );

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('FILE1');
    expect(msg.ack).toBe(0);
    expect(msg.error_code).toBeNull();
    const sendFile = fetchMock.mock.calls.find(([url]) => String(url) === `${WAHA_BASE}/api/sendFile`);
    expect(sendFile, 'sendFile não foi chamado').toBeTruthy();
    const body = JSON.parse(String((sendFile![1] as RequestInit).body)) as { file?: { url?: string } };
    expect(body.file?.url).toBe(URL_SIGNED_OWN_STORAGE);
  });

  it.each([
    ['metadata da nuvem', 'http://169.254.169.254/latest/meta-data/'],
    ['serviço do compose por IP', 'http://172.18.0.5:6379/'],
    ['loopback', 'http://localhost:3000/api/v1/health'],
  ])('4c. media_url for %s: 422 unsafe_media_url, nothing written, nothing sent', async (name, url) => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const double = criarDubleDoHandler({ conversation: conversationRow() });

    await expect(
      sendMessageHandler(double.supabase, ctx, textInput({ type: 'document', body: undefined, media_url: url })),
    ).rejects.toMatchObject({ status: 422, code: 'unsafe_media_url' });
    expect(double.capturas.inserts.messages).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('5. plain text: sent + external_id + ack 0, by text endpoint', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ key: { id: 'TEXT1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(doubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('TEXT1');
    expect(msg.ack).toBe(0);
    expect(msg.error_code).toBeNull();
    const sendText = fetchMock.mock.calls.find(([url]) => String(url) === `${WAHA_BASE}/api/sendText`);
    expect(sendText, 'sendText não foi chamado').toBeTruthy();
    const body = JSON.parse(String((sendText![1] as RequestInit).body)) as {
      session: string;
    };
    expect(body.session).toBe('default');
  });

  it('6. Send throws: failed/waha_error with the error message', async () => {
    wahaConfigured(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));

    const msg = await sendMessageHandler(doubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('waha_error');
    expect(msg.error_message).toBe('waha_500');
    expect(msg.external_id).toBeNull();
  });

  it('6c. throw that is not Error: error_message comes from adapter.codes.unknownError', async () => {
    wahaConfigured(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw 'nao-sou-um-Error';
      }),
    );

    const msg = await sendMessageHandler(doubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('waha_error');
    expect(msg.error_message).toBe('waha_unknown');
  });

  it('7. the channel comes from the session: unknown provider fails closed, does not fall into any channel', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      sendMessageHandler(
        doubleDo(conversationRow({ provider: 'canal_inexistente' })),
        ctx,
        textInput(),
      ),
    ).rejects.toThrow(/unknown_channel_provider: canal_inexistente/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('7b. meta_cloud session now RESOLVE adapter — Phase 3b created it', async () => {
    wahaConfigured(true);
    vi.stubEnv('META_PHONE_NUMBER_ID', '1103328999528818');
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.META' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ provider: 'meta_cloud' })),
      ctx,
      textInput(),
    );
    expect((msg as { status: string }).status).toBe('sent');
    expect(String(fetchMock.mock.calls[0]![0])).toContain('graph.facebook.com');
  });

  it('6b. Storage signature fails: failed/storage_sign_failed, not waha_error', async () => {
    wahaConfigured(true);
    signedUrl.mockResolvedValue({ data: null, error: { message: 'no_object' } });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow()),
      ctx,
      textInput({ type: 'image', body: undefined, media_storage_path: `${ORG}/${CONV}/a.jpg`, media_mime: 'image/jpeg' }),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('storage_sign_failed');
    expect(msg.error_message).toContain('no_object');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('order: no WAHA AND no phone → waha_not_configured, never missing_phone_number', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ phoneNumber: null, waIdentity: null })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('waha_not_configured');
    expect(msg.error_code).toBeNull();
  });

  it('8. type=template sends the template path and records name and language', async () => {


    wahaConfigured(true);
    vi.stubEnv('META_PHONE_NUMBER_ID', '1103328999528818');
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.TPL' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ provider: 'meta_cloud' }), {
        name: 'pedido_confirmado',
        language: 'pt_BR',
        status: 'APPROVED',
        contract_hash: 'h',
        components: [{ type: 'BODY', text: 'Ola {{1}}' }],
      }),
      ctx,
      {
        conversation_id: 'conv-1',
        type: 'template',
        template_name: 'pedido_confirmado',
        template_language: 'pt_BR',
        template_values: { '1': 'Rafael' },
      } as Parameters<typeof sendMessageHandler>[2],
    );

    const row = msg as unknown as { status: string; external_id: string; template_name: string };
    expect(row.status).toBe('sent');
    expect(row.external_id).toBe('wamid.TPL');
    expect(row.template_name).toBe('pedido_confirmado');
    expect(String(fetchMock.mock.calls[0]![0])).toContain('graph.facebook.com');
  });

  it('8b. template missing from mirror FAILS, won\'t send blindly', async () => {

    wahaConfigured(true);
    vi.stubEnv('META_PHONE_NUMBER_ID', '1103328999528818');
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ provider: 'meta_cloud' }), null),
      ctx,
      {
        conversation_id: 'conv-1',
        type: 'template',
        template_name: 'nao_existe',
        template_language: 'pt_BR',
        template_values: {},
      } as Parameters<typeof sendMessageHandler>[2],
    );

    const row = msg as unknown as { status: string; error_message: string };
    expect(row.status).toBe('failed');
    expect(row.error_message).toMatch(/template_missing/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('8. ARCHIVED channel: failed/channel_archived, nothing goes over the network', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow({ archivedAt: '2026-08-05T10:00:00.000Z' })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('channel_archived');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('9. database without the archived_at column (migration not applied): sending continues normally', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ key: { id: 'TEXT9' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow(), null, { semColunaArquivada: true }),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('TEXT9');
  });
});

describe('sendMessageHandler — server token (api_token) at point of use', () => {
  const TOKEN_ID = '77777777-7777-4777-8777-777777777777';
  const tokenOfServer = deriveActor(['mcp:write'], TOKEN_ID);

  it('writes sent_by_user_id = null: TOKEN id does not go to column with FK for auth.users', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      doubleDo(conversationRow()),
      { ...ctx, actor: tokenOfServer },
      textInput(),
    );

    expect(tokenOfServer.type, 'o caso perdeu o alvo: o ator já não é api_token').toBe('api_token');
    expect(
      msg.sent_by_user_id,
      'o handler gravou o id do token em sent_by_user_id — em Postgres isso é violação de FK e o envio morre com 500',
    ).toBeNull();
  });

  it('checks the channel\'s test mode: numbers outside the list are not received, and nothing goes through the network', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ key: { id: 'NAO-DEVIA-SAIR' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      doubleDo(conversationRow(), null, {
        channelMetadata: { ai_gate: 'allowlist', ai_gate_mode: 'pre_go_live', ai_test_phone_numbers: [] },
      }),
      { ...ctx, actor: tokenOfServer },
      textInput(),
    );

    expect(
      msg,
      'o token atravessou o modo de teste do canal — pular o gate é privilégio de pessoa, não de integração',
    ).toMatchObject({ status: 'failed', error_code: 'pre_go_live' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('writes sent_via = "system": integration is not AI', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      doubleDo(conversationRow()),
      { ...ctx, actor: tokenOfServer },
      textInput(),
    );

    expect(
      msg.sent_via,
      'o envio da integração nasceu carimbado como `ai`: o balão mostra "IA" para o que a integração mandou e a contagem de mensagens da IA conta envio que nenhum algoritmo escreveu',
    ).toBe('system');
  });
});

describe('sendMessageHandler — company stuff via the same media path', () => {
  const MATERIAL = '66666666-6666-4666-8666-666666666666';
  const PATH = `${ORG}/${CONV}/material-77777777-7777-4777-8777-777777777777.pdf`;
  const bodyMaterial = () =>
    corpoDoEnvio(
      {
        tenantId: ORG,
        leadId: 'lead',
        jobId: 'job',
        seq: 1,
        conversationId: CONV,
        body: 'Segue o catálogo',
        media: { storagePath: PATH, mime: 'application/pdf', type: 'document', filename: 'Catálogo 2026.pdf' },
        materialId: MATERIAL,
      },
      'k-material',
    );

  it('contact that BLOCKED the service: 403, no line, nothing goes through the network', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const double = criarDubleDoHandler({ conversation: conversationRow({ isBlocked: true }) });

    await expect(sendMessageHandler(double.supabase, ctx, bodyMaterial())).rejects.toMatchObject({
      status: 403,
    });
    expect(double.capturas.inserts.messages).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('contact that did not block: document by signed URL, with the company name and material_id in the line', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (...args: unknown[]) => Response.json({ id: { _serialized: 'MAT1' } }));
    vi.stubGlobal('fetch', fetchMock);
    const double = criarDubleDoHandler({ conversation: conversationRow() });

    const msg = await sendMessageHandler(double.supabase, ctx, bodyMaterial());

    expect(msg.status).toBe('sent');
    expect(signedUrl).toHaveBeenCalledWith(PATH, 600);
    const sendFile = fetchMock.mock.calls.find(([url]) => String(url) === `${WAHA_BASE}/api/sendFile`);
    expect(sendFile, 'sendFile não foi chamado').toBeTruthy();
    const body = JSON.parse(String((sendFile![1] as RequestInit).body)) as {
      file?: { url?: string; filename?: string; data?: unknown };
    };
    expect(body.file?.url).toBe('https://signed.example/a.jpg');
    expect(body.file?.data).toBeUndefined();
    expect(body.file?.filename).toBe('Catálogo 2026.pdf');
    const row = double.capturas.inserts.messages![0] as { type?: string; metadata?: Record<string, unknown> };
    expect(row.type).toBe('document');
    expect(row.metadata).toMatchObject({ material_id: MATERIAL, media_filename: 'Catálogo 2026.pdf' });
  });
});
