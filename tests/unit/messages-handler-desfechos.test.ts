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
// A URL que o envio da proposta passa: assinada pelo Storage DESTA instalação.
const URL_ASSINADA_DO_PROPRIO_STORAGE = `${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/sign/propostas/org/a.pdf?token=t`;

// A URL assinada do Storage é montada com o admin client; ele valida env no
// import, e o desfecho de mídia precisa controlar sucesso E falha da assinatura.
const signedUrl = vi.fn<() => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>>(
  async () => ({ data: { signedUrl: 'https://signed.example/a.jpg' }, error: null }),
);
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: signedUrl }) } }),
}));
// Audit é fire-and-forget e escreve em outra tabela; fora do escopo dos desfechos.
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
  /** Canal excluído pelo usuário (migration 0106) — a linha sobrevive, o canal não. */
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
            // `provider` sai do banco desde a migration 0087 — o handler não
            // supõe mais o canal, então a linha falsa também não pode supor.
            provider: shape.provider ?? 'waha',
            waha_session_name: 'default',
            status: shape.sessionStatus ?? 'WORKING',
            archived_at: shape.archivedAt ?? null,
          },
  };
}

function dubleDo(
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

describe('sendMessageHandler — os 6 desfechos do envio', () => {
  it("revalida a lista no sink, inclusive para automação, sem transformar teste em opt-out", async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const actor of [{ type: "ai_agent", id: USER, role: "agent" }, { type: "webhook_source", id: USER }] as const) {
      const message = await sendMessageHandler(dubleDo(conversationRow(), null, {
        channelMetadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [] },
      }), { ...ctx, actor }, textInput());
      expect(message).toMatchObject({ status: "failed", error_code: "pre_go_live" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("número autorizado passa pelo gate; resposta humana não depende da lista", async () => {
    wahaConfigured(false);
    const channelMetadata = { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: ["+5531999998888"] };
    const tester = await sendMessageHandler(dubleDo(conversationRow(), null, { channelMetadata }),
      { ...ctx, actor: { type: "ai_agent", id: USER, role: "agent" } }, textInput());
    expect(tester.status).toBe("queued");
    const human = await sendMessageHandler(dubleDo(conversationRow(), null, {
      channelMetadata: { ...channelMetadata, ai_test_phone_numbers: [] },
    }), ctx, textInput());
    expect(human.status).toBe("queued");
  });
  it('1. WAHA não configurado: fica queued com queued_reason, nada sai pela rede', async () => {
    wahaConfigured(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(dubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('waha_not_configured');
    expect(msg.error_code).toBeNull();
    expect(msg.external_id).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('2. sem destinatário resolvível: failed/missing_phone_number', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow({ phoneNumber: null, waIdentity: null })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('missing_phone_number');
    expect(msg.error_message).toBe('Contact has no phone number for sending WhatsApp messages.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('3. sessão fora de WORKING: fica queued com channel_session_not_working', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow({ sessionStatus: 'SCAN_QR_CODE' })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('channel_session_not_working');
    expect(msg.error_code).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('4. com media_storage_path: sent + external_id + ack 0, pelo endpoint de mídia', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ id: { _serialized: 'MEDIA1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow()),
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

  it('4b. com media_url (sem media_storage_path): sent + external_id, pelo endpoint de arquivo', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ id: { _serialized: 'FILE1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow()),
      ctx,
      textInput({ type: 'document', body: undefined, media_url: URL_ASSINADA_DO_PROPRIO_STORAGE, media_mime: 'application/pdf' }),
    );

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('FILE1');
    expect(msg.ack).toBe(0);
    expect(msg.error_code).toBeNull();
    const sendFile = fetchMock.mock.calls.find(([url]) => String(url) === `${WAHA_BASE}/api/sendFile`);
    expect(sendFile, 'sendFile não foi chamado').toBeTruthy();
    const body = JSON.parse(String((sendFile![1] as RequestInit).body)) as { file?: { url?: string } };
    expect(body.file?.url).toBe(URL_ASSINADA_DO_PROPRIO_STORAGE);
  });

  it.each([
    ['metadata da nuvem', 'http://169.254.169.254/latest/meta-data/'],
    ['serviço do compose por IP', 'http://172.18.0.5:6379/'],
    ['loopback', 'http://localhost:3000/api/v1/health'],
  ])('4c. media_url para %s: 422 unsafe_media_url, nada gravado, nada enviado', async (_nome, url) => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const duble = criarDubleDoHandler({ conversation: conversationRow() });

    await expect(
      sendMessageHandler(duble.supabase, ctx, textInput({ type: 'document', body: undefined, media_url: url })),
    ).rejects.toMatchObject({ status: 422, code: 'unsafe_media_url' });
    expect(duble.capturas.inserts.messages).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('5. texto puro: sent + external_id + ack 0, pelo endpoint de texto', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ key: { id: 'TEXT1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(dubleDo(conversationRow()), ctx, textInput());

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

  it('6. envio lança: failed/waha_error com a mensagem do erro', async () => {
    wahaConfigured(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));

    const msg = await sendMessageHandler(dubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('waha_error');
    expect(msg.error_message).toBe('waha_500');
    expect(msg.external_id).toBeNull();
  });

  it('6c. throw que não é Error: error_message vem de adapter.codes.unknownError', async () => {
    wahaConfigured(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw 'nao-sou-um-Error';
      }),
    );

    const msg = await sendMessageHandler(dubleDo(conversationRow()), ctx, textInput());

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('waha_error');
    expect(msg.error_message).toBe('waha_unknown');
  });

  it('7. o canal vem da sessão: provider desconhecido falha fechado, não cai em nenhum canal', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      sendMessageHandler(
        dubleDo(conversationRow({ provider: 'canal_inexistente' })),
        ctx,
        textInput(),
      ),
    ).rejects.toThrow(/unknown_channel_provider: canal_inexistente/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('7b. sessão meta_cloud agora RESOLVE adapter — a Fase 3b o criou', async () => {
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
      dubleDo(conversationRow({ provider: 'meta_cloud' })),
      ctx,
      textInput(),
    );
    expect((msg as { status: string }).status).toBe('sent');
    expect(String(fetchMock.mock.calls[0]![0])).toContain('graph.facebook.com');
  });

  it('6b. assinatura do Storage falha: failed/storage_sign_failed, não waha_error', async () => {
    wahaConfigured(true);
    signedUrl.mockResolvedValue({ data: null, error: { message: 'no_object' } });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow()),
      ctx,
      textInput({ type: 'image', body: undefined, media_storage_path: `${ORG}/${CONV}/a.jpg`, media_mime: 'image/jpeg' }),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('storage_sign_failed');
    expect(msg.error_message).toContain('no_object');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ordem: sem WAHA E sem telefone → waha_not_configured, nunca missing_phone_number', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      dubleDo(conversationRow({ phoneNumber: null, waIdentity: null })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('queued');
    expect((msg.metadata as Record<string, unknown>).queued_reason).toBe('waha_not_configured');
    expect(msg.error_code).toBeNull();
  });

  it('8. type=template envia pelo caminho do template e grava nome e idioma', async () => {
    // O ramo NOVO. Grava `template_name`/`template_language` porque o tipo sozinho
    // não responde "qual template custou o quê" — e template é cobrado por entrega.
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
      dubleDo(conversationRow({ provider: 'meta_cloud' }), {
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

    const linha = msg as unknown as { status: string; external_id: string; template_name: string };
    expect(linha.status).toBe('sent');
    expect(linha.external_id).toBe('wamid.TPL');
    expect(linha.template_name).toBe('pedido_confirmado');
    expect(String(fetchMock.mock.calls[0]![0])).toContain('graph.facebook.com');
  });

  it('8b. template ausente do espelho FALHA, não envia às cegas', async () => {
    // Sem esta guarda, um nome errado viraria 132000 na Meta — cobrado e tarde.
    wahaConfigured(true);
    vi.stubEnv('META_PHONE_NUMBER_ID', '1103328999528818');
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow({ provider: 'meta_cloud' }), null),
      ctx,
      {
        conversation_id: 'conv-1',
        type: 'template',
        template_name: 'nao_existe',
        template_language: 'pt_BR',
        template_values: {},
      } as Parameters<typeof sendMessageHandler>[2],
    );

    const linha = msg as unknown as { status: string; error_message: string };
    expect(linha.status).toBe('failed');
    expect(linha.error_message).toMatch(/template_missing/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('8. canal ARQUIVADO: failed/channel_archived, nada sai pela rede', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow({ archivedAt: '2026-08-05T10:00:00.000Z' })),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('failed');
    expect(msg.error_code).toBe('channel_archived');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('9. banco sem a coluna archived_at (migration não aplicada): o envio segue normalmente', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ key: { id: 'TEXT9' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow(), null, { semColunaArquivada: true }),
      ctx,
      textInput(),
    );

    expect(msg.status).toBe('sent');
    expect(msg.external_id).toBe('TEXT9');
  });
});

describe('sendMessageHandler — token de servidor (api_token) no ponto de uso', () => {
  const TOKEN_ID = '77777777-7777-4777-8777-777777777777';
  const tokenDeServidor = deriveActor(['mcp:write'], TOKEN_ID);

  it('grava sent_by_user_id = null: o id do TOKEN não vai para a coluna com FK para auth.users', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      dubleDo(conversationRow()),
      { ...ctx, actor: tokenDeServidor },
      textInput(),
    );

    expect(tokenDeServidor.type, 'o caso perdeu o alvo: o ator já não é api_token').toBe('api_token');
    expect(
      msg.sent_by_user_id,
      'o handler gravou o id do token em sent_by_user_id — em Postgres isso é violação de FK e o envio morre com 500',
    ).toBeNull();
  });

  it('consulta o modo de teste do canal: número fora da lista não recebe, e nada sai pela rede', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ key: { id: 'NAO-DEVIA-SAIR' } }));
    vi.stubGlobal('fetch', fetchMock);

    const msg = await sendMessageHandler(
      dubleDo(conversationRow(), null, {
        channelMetadata: { ai_gate: 'allowlist', ai_gate_mode: 'pre_go_live', ai_test_phone_numbers: [] },
      }),
      { ...ctx, actor: tokenDeServidor },
      textInput(),
    );

    expect(
      msg,
      'o token atravessou o modo de teste do canal — pular o gate é privilégio de pessoa, não de integração',
    ).toMatchObject({ status: 'failed', error_code: 'pre_go_live' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('grava sent_via = "system": a integração não é a IA', async () => {
    wahaConfigured(false);
    vi.stubGlobal('fetch', vi.fn());

    const msg = await sendMessageHandler(
      dubleDo(conversationRow()),
      { ...ctx, actor: tokenDeServidor },
      textInput(),
    );

    expect(
      msg.sent_via,
      'o envio da integração nasceu carimbado como `ai`: o balão mostra "IA" para o que a integração mandou e a contagem de mensagens da IA conta envio que nenhum algoritmo escreveu',
    ).toBe('system');
  });
});

describe('sendMessageHandler — o material da empresa pelo mesmo caminho de mídia', () => {
  const MATERIAL = '66666666-6666-4666-8666-666666666666';
  const CAMINHO = `${ORG}/${CONV}/material-77777777-7777-4777-8777-777777777777.pdf`;
  const corpoDoMaterial = () =>
    corpoDoEnvio(
      {
        tenantId: ORG,
        leadId: 'lead',
        jobId: 'job',
        seq: 1,
        conversationId: CONV,
        body: 'Segue o catálogo',
        media: { storagePath: CAMINHO, mime: 'application/pdf', type: 'document', filename: 'Catálogo 2026.pdf' },
        materialId: MATERIAL,
      },
      'k-material',
    );

  it('contato que BLOQUEOU o atendimento: 403, nenhuma linha, nada sai pela rede', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const duble = criarDubleDoHandler({ conversation: conversationRow({ isBlocked: true }) });

    await expect(sendMessageHandler(duble.supabase, ctx, corpoDoMaterial())).rejects.toMatchObject({
      status: 403,
    });
    expect(duble.capturas.inserts.messages).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('contato que não bloqueou: documento por URL assinada, com o nome da empresa e o material_id na linha', async () => {
    wahaConfigured(true);
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ id: { _serialized: 'MAT1' } }));
    vi.stubGlobal('fetch', fetchMock);
    const duble = criarDubleDoHandler({ conversation: conversationRow() });

    const msg = await sendMessageHandler(duble.supabase, ctx, corpoDoMaterial());

    expect(msg.status).toBe('sent');
    expect(signedUrl).toHaveBeenCalledWith(CAMINHO, 600);
    const sendFile = fetchMock.mock.calls.find(([url]) => String(url) === `${WAHA_BASE}/api/sendFile`);
    expect(sendFile, 'sendFile não foi chamado').toBeTruthy();
    const body = JSON.parse(String((sendFile![1] as RequestInit).body)) as {
      file?: { url?: string; filename?: string; data?: unknown };
    };
    expect(body.file?.url).toBe('https://signed.example/a.jpg');
    expect(body.file?.data).toBeUndefined();
    expect(body.file?.filename).toBe('Catálogo 2026.pdf');
    const linha = duble.capturas.inserts.messages![0] as { type?: string; metadata?: Record<string, unknown> };
    expect(linha.type).toBe('document');
    expect(linha.metadata).toMatchObject({ material_id: MATERIAL, media_filename: 'Catálogo 2026.pdf' });
  });
});
