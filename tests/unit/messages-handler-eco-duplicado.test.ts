import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendMessageHandler } from '@/app/api/v1/messages/_handler';
import type { HandlerCtx } from '@/lib/api/handlers/types';
import type { SendMessageInput } from '@/lib/schemas';
import { criarDubleDoHandler } from '@/tests/helpers/duble-do-handler';

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock('@/lib/audit', () => ({ audit: vi.fn(async () => {}) }));

const ORG = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';
const OTHER_CONV = '99999999-9999-4999-8999-999999999999';
const CONTACT = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';
const USER = '55555555-5555-4555-8555-555555555555';


const BARE = '3EB0ABCDEF0123456789';

const COMPOSTO = `true_5531999998888@c.us_${BARE}`;

type Row = Record<string, unknown>;

function conversationRow(): Row {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    contacts: { phone_number: '+5531999998888', wa_identity: null, is_blocked: false },
    channel_sessions: { provider: 'waha', waha_session_name: 'default', status: 'WORKING' },
  };
}

function doubleWith(preexistentes: Row[] = []) {
  const { supabase, mensagens: messagesLocal } = criarDubleDoHandler({
    conversation: conversationRow(),
    mensagensIniciais: preexistentes,
    indiceUnicoMensagem: true,
  });
  return { supabase, messages: messagesLocal };
}


function echoWebhook(over: Row = {}): Row {
  return {
    id: 'eco-1',
    organization_id: ORG,
    conversation_id: CONV,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    external_id: COMPOSTO,
    direction: 'outbound',
    status: 'sent',
    body: 'oi',
    sent_via: 'external_device',
    ...over,
  };
}

const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-1' };
const input = { conversation_id: CONV, type: 'text', body: 'oi' } as SendMessageInput;

function wahaAnswering(idBare: string) {
  vi.stubEnv('WAHA_API_BASE_URL', 'http://localhost:3030');
  vi.stubEnv('WAHA_API_KEY', 'hash123');

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ id: { id: idBare } }), { status: 200 })),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('echo of the send itself in the window where the line does not yet have external_id', () => {
  it('the echo that arrived first does not make the phrase duplicate', async () => {
    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith([echoWebhook()]);

    await sendMessageHandler(supabase, ctx, input);

    const ofMessage = messages.filter((m) => m.external_id === BARE || m.external_id === COMPOSTO);
    expect(ofMessage, 'a mesma frase ficou duas vezes na conversa').toHaveLength(1);
  });

  it('the remaining line is the SEND line, with authorship — not the webhook line', async () => {
    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith([echoWebhook()]);

    await sendMessageHandler(supabase, ctx, input);

    const left = messages.find((m) => m.external_id === BARE || m.external_id === COMPOSTO)!;
    expect(left.sent_by_user_id).toBe(USER);
    expect(left.sent_via).toBe('user');
    expect(left.status).toBe('sent');
  });

  it('without any echo, nothing is removed and shipping continues normally', async () => {
    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith();

    await sendMessageHandler(supabase, ctx, input);

    expect(messages).toHaveLength(1);
    expect(messages[0]!.external_id).toBe(BARE);
    expect(messages[0]!.status).toBe('sent');
  });
});

describe('echo with ANOTHER chat format (@lid × @c.us) — measured on 10/06/2026', () => {
  it('the sending was by number and the echo came back via @lid: the duplicate comes out anyway', async () => {


    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith([
      echoWebhook({ external_id: `true_65721790906556@lid_${BARE}` }),
    ]);

    await sendMessageHandler(supabase, ctx, input);

    expect(messages, 'o eco pelo @lid sobreviveu e a frase ficou duas vezes').toHaveLength(1);
    expect(messages[0]!.external_id).toBe(BARE);
  });

  it('the suffix is the WHOLE id: another message that only ends similar is not played', async () => {
    wahaAnswering(BARE);
    const other = echoWebhook({ id: 'celular-1', external_id: `true_65721790906556@lid_XX${BARE}`, body: 'outra' });
    const { supabase, messages } = doubleWith([other]);

    await sendMessageHandler(supabase, ctx, input);

    expect(messages.map((m) => m.id)).toContain('celular-1');
  });
});

describe('what correction CANNOT erase', () => {
  it('message that the owner typed on his cell phone in the SAME conversation is still there', async () => {
    wahaAnswering(BARE);
    const otherMessage = echoWebhook({
      id: 'celular-1',
      external_id: 'true_5531999998888@c.us_3EB0OUTRAMENSAGEM99',
      body: 'vou verificar e ja te falo',
    });
    const { supabase, messages } = doubleWith([otherMessage]);

    await sendMessageHandler(supabase, ctx, input);

    expect(
      messages.find((m) => m.body === 'vou verificar e ja te falo'),
      'apagou uma mensagem legítima do celular',
    ).toBeDefined();
    expect(messages).toHaveLength(2);
  });

  it('echo with the same id in ANOTHER conversation is not played', async () => {
    wahaAnswering(BARE);
    const ofOtherConversation = echoWebhook({ id: 'outro-1', conversation_id: OTHER_CONV });
    const { supabase, messages } = doubleWith([ofOtherConversation]);

    await sendMessageHandler(supabase, ctx, input);

    expect(messages.find((m) => m.id === 'outro-1'), 'apagou linha de outra conversa').toBeDefined();
  });

  it('CRM line (non-webhook) with the same id is not touched', async () => {


    wahaAnswering(BARE);
    const doCrm = echoWebhook({ id: 'crm-1', sent_via: 'ai' });
    const { supabase, messages } = doubleWith([doCrm]);

    await sendMessageHandler(supabase, ctx, input);

    expect(messages.find((m) => m.id === 'crm-1'), 'apagou uma linha que não era eco de dispositivo').toBeDefined();
  });
});

describe('the echo that enters BETWEEN the cleaning and the stamp of the id (#1855)', () => {
  function echoEnterAfterOfCleanup(
    supabase: ReturnType<typeof doubleWith>['supabase'],
    messages: Row[],
    echo: Row,
  ) {
    const from = supabase.from.bind(supabase);
    let injetado = false;
    (supabase as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const q = from(table) as unknown as { delete?: () => { then: PromiseLike<unknown>['then'] } };
      if (table !== 'messages' || !q.delete) return q;
      const ofThe = q.delete.bind(q);
      q.delete = () => {
        const chain = ofThe();
        const then = chain.then.bind(chain);
        chain.then = (ok, failure) =>
          then((v) => {
            if (!injetado) {
              injetado = true;
              messages.push(echo);
            }
            return ok ? ok(v) : v;
          }, failure) as never;
        return chain;
      };
      return q;
    };
  }

  it('the sending is `sent` with the id, and the phrase appears only once', async () => {
    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith();
    echoEnterAfterOfCleanup(supabase, messages, echoWebhook({ external_id: BARE }));

    await sendMessageHandler(supabase, ctx, input);

    const ofMessage = messages.filter((m) => m.external_id === BARE);
    expect(ofMessage, 'a mesma frase ficou duas vezes, ou nenhuma linha ficou com o id').toHaveLength(1);
    expect(ofMessage[0]!.sent_via, 'sobrou o eco do webhook, não a linha do envio').toBe('user');
    expect(ofMessage[0]!.status).toBe('sent');
  });

  it('if the id is still occupied by a line that is not an echo, the sending is `sent` without an id — never stuck in `queued`', async () => {
    wahaAnswering(BARE);
    const { supabase, messages } = doubleWith([
      echoWebhook({ id: 'outro-1', conversation_id: OTHER_CONV, external_id: BARE }),
    ]);

    await sendMessageHandler(supabase, ctx, input);

    const doSend = messages.find((m) => m.sent_via === 'user')!;
    expect(doSend.status, 'a mensagem que saiu ficou presa em queued').toBe('sent');
    expect(doSend.external_id).toBeNull();
    expect(messages.find((m) => m.id === 'outro-1')).toBeDefined();
  });
});
