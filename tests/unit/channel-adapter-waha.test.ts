import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdapter } from '@/lib/channels';
import { DETALHE_CREDENCIAL_RECUSADA } from '@/lib/channels/health';
import { statusHttpDoErroWaha } from '@/lib/channels/adapters/waha';
import {
  limparMemoCheckExists,
  TTL_DO_MEMO_CHECK_EXISTS_MS,
} from '@/lib/waha/resolve-contact-whatsapp-id';


const ORG = "00000000-0000-4000-8000-000000000236";

const WAHA_BASE = 'http://localhost:3030';


function stubWaha(
  response: unknown,
  checkExists?: (phone: string) => { numberExists: boolean; pn?: string; chatId?: string },
) {
  vi.stubEnv('WAHA_API_BASE_URL', WAHA_BASE);
  vi.stubEnv('WAHA_API_KEY', 'hash123');
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    const href = String(url);
    if (href.includes('/api/contacts/check-exists')) {
      const phone = new URL(href).searchParams.get('phone') ?? '';
      const body = checkExists?.(phone) ?? { numberExists: true, chatId: `${phone}@c.us` };
      return Promise.resolve(Response.json(body));
    }
    return Promise.resolve(Response.json(response));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sendTextBody(fetchMock: ReturnType<typeof vi.fn>) {
  const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/sendText'));
  expect(call, 'sendText não foi chamado').toBeTruthy();
  return JSON.parse(String((call![1] as RequestInit).body)) as Record<string, unknown>;
}

afterEach(() => {
  limparMemoCheckExists();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('adapter WAHA', () => {
  it('resolves recipient 1:1 by phone', () => {
    const a = getAdapter('waha');
    expect(
      a.resolveRecipient({
        isGroup: false,
        groupChatId: null,
        phoneNumber: '+5531999998888',
        waIdentity: null,
      }),
    ).toBe('5531999998888@c.us');
  });

  it('resolves recipient by lid when there is no phone', () => {
    const a = getAdapter('waha');
    expect(
      a.resolveRecipient({
        isGroup: false,
        groupChatId: null,
        phoneNumber: null,
        waIdentity: 'lid:12345',
      }),
    ).toBe('12345@lid');
  });

  it('adapter resolution is fail-closed', () => {
    // @ts-expect-error unknown provider is both a type and a runtime error
    expect(() => getAdapter('desconhecido')).toThrow(/unknown_channel_provider/);
  });

  it('isConfigured is false without channel env', () => {
    vi.stubEnv('WAHA_API_BASE_URL', '');
    vi.stubEnv('WAHA_API_KEY', '');
    expect(getAdapter('waha').isConfigured()).toBe(false);
  });

  it('isConfigured is true with channel env', () => {
    vi.stubEnv('WAHA_API_BASE_URL', WAHA_BASE);
    vi.stubEnv('WAHA_API_KEY', 'hash123');
    expect(getAdapter('waha').isConfigured()).toBe(true);
  });

  it('codes loads the literals that the handler writes', () => {
    expect(getAdapter('waha').codes).toEqual({
      notConfigured: 'waha_not_configured',
      sendFailed: 'waha_error',


      unknownError: 'waha_unknown',
    });
  });

  it('unconfigured channel is NOOP, not error — and nothing goes out over the network', async () => {
    vi.stubEnv('WAHA_API_BASE_URL', '');
    vi.stubEnv('WAHA_API_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      getAdapter('waha').send({
        organizationId: ORG,
        sessionRef: 's',
        to: '5531999998888@c.us',
        kind: 'text',
        body: 'oi',
      }),
    ).resolves.toEqual({ externalId: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('text goes through sendText and the external id is parsed', async () => {
    const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } });

    const responseLocal = await getAdapter('waha').send({
      organizationId: ORG,
      sessionRef: 'default',
      to: '5531999998888@c.us',
      kind: 'text',
      body: 'oi',
    });

    expect(responseLocal).toEqual({ externalId: 'ABC123' });
    expect(sendTextBody(fetchMock)).toEqual({
      session: 'default',
      chatId: '5531999998888@c.us',
      text: 'oi',
    });
  });

  it('sends via chatId without the ninth when WhatsApp does not recognize the 13 digits', async () => {
    const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } }, (phone) =>
      phone === '553198966398'
        ? { numberExists: true, pn: '553198966398@c.us' }
        : { numberExists: false },
    );

    await getAdapter('waha').send({
      organizationId: ORG,
      sessionRef: 'default',
      to: '5531998966398@c.us',
      kind: 'text',
      body: 'oi',
    });

    expect(sendTextBody(fetchMock).chatId).toBe('553198966398@c.us');
  });

  it('lead with telephone only: send it to @lid and the check-exists returned it', async () => {
    const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } }, () => ({
      numberExists: true,
      chatId: '23423462304912@lid',
      pn: '5532984793302@c.us',
    }));

    await getAdapter('waha').send({
      organizationId: ORG,
      sessionRef: 'default',
      to: '5532984793302@c.us',
      kind: 'text',
      body: 'oi',
    });

    expect(sendTextBody(fetchMock).chatId).toBe('23423462304912@lid');
  });

  describe('memo do check-exists', () => {
    const send = (to: string, sessionRef = 'default') =>
      getAdapter('waha').send({ organizationId: ORG, sessionRef, to, kind: 'text', body: 'oi' });
    const checks = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/contacts/check-exists'))
        .length;

    it('2 shipments to the same number make 1 check-exist, and the 2nd one leaves for the same destination', async () => {
      const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } }, () => ({
        numberExists: true,
        chatId: '23423462304912@lid',
      }));

      await send('5532984793302@c.us');
      await send('5532984793302@c.us');

      expect(checks(fetchMock)).toBe(1);
      const destinations = fetchMock.mock.calls
        .filter(([url]) => String(url).includes('/api/sendText'))
        .map(([, init]) => JSON.parse(String((init as RequestInit).body)).chatId);
      expect(destinations).toEqual(['23423462304912@lid', '23423462304912@lid']);
    });

    it('the session is part of the key: another session queries again', async () => {
      const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } });

      await send('5532984793302@c.us', 'org-a');
      await send('5532984793302@c.us', 'org-b');

      expect(checks(fetchMock)).toBe(2);
    });

    it('query that failed does not enter the memo', async () => {
      vi.stubEnv('WAHA_API_BASE_URL', WAHA_BASE);
      vi.stubEnv('WAHA_API_KEY', 'hash123');
      let fail = true;
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (String(url).includes('/api/contacts/check-exists')) {
          return Promise.resolve(
            fail ? new Response('{}', { status: 503 }) : Response.json({ numberExists: true, chatId: '23423462304912@lid' }),
          );
        }
        return Promise.resolve(Response.json({ id: { _serialized: 'ABC123' } }));
      });
      vi.stubGlobal('fetch', fetchMock);

      await send('5532984793302@c.us');
      const afterOfFailure = checks(fetchMock);
      fail = false;
      await send('5532984793302@c.us');

      expect(checks(fetchMock)).toBeGreaterThan(afterOfFailure);
      expect(sendTextBody(fetchMock).chatId).toBe('5532984793302@c.us');
      const last = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/sendText')).at(-1)!;
      expect(JSON.parse(String((last[1] as RequestInit).body)).chatId).toBe('23423462304912@lid');
    });

    it('negative does not enter the memo', async () => {
      const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } }, () => ({ numberExists: false }));

      await send('5532984793302@c.us');
      const afterDoFirst = checks(fetchMock);
      await send('5532984793302@c.us');

      expect(checks(fetchMock)).toBe(afterDoFirst * 2);
    });

    it('memo expires at TTL', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
      const fetchMock = stubWaha({ id: { _serialized: 'ABC123' } });

      await send('5532984793302@c.us');
      vi.setSystemTime(Date.now() + TTL_DO_MEMO_CHECK_EXISTS_MS - 1);
      await send('5532984793302@c.us');
      expect(checks(fetchMock)).toBe(1);

      vi.setSystemTime(Date.now() + 1);
      await send('5532984793302@c.us');
      expect(checks(fetchMock)).toBe(2);
    });
  });

  it('audio goes through the WAHA media plan (sendVoice), not through sendText', async () => {
    const fetchMock = stubWaha({ key: { id: 'VOICE1' } });

    const responseLocal = await getAdapter('waha').send({
      organizationId: ORG,
      sessionRef: 'default',
      to: '5531999998888@c.us',
      kind: 'audio',
      media: { url: 'https://x/a.ogg', mime: 'audio/ogg' },
    });

    expect(responseLocal).toEqual({ externalId: 'VOICE1' });
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/sendVoice'));
    expect(call).toBeTruthy();
    expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({
      session: 'default',
      chatId: '5531999998888@c.us',
      file: { url: 'https://x/a.ogg', mimetype: 'audio/ogg' },
      convert: true,
    });
  });

  describe('checkHealth translates transport error', () => {

    function stubWahaHttp(status: number, body = '{}') {
      vi.stubEnv('WAHA_API_BASE_URL', WAHA_BASE);
      vi.stubEnv('WAHA_API_KEY', 'hash123');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
    }

    it('401 is credential refused, not "couldn\'t ask"', async () => {
      stubWahaHttp(401, '{"message":"Unauthorized","statusCode":401}');
      const h = await getAdapter('waha').checkHealth!({ organizationId: ORG, sessionRef: 'org_x' });
      expect(h.detail).toBe(DETALHE_CREDENCIAL_RECUSADA);


      expect(h.status).toBeNull();
    });

    it('403 ditto — key exists and is not valid', async () => {
      stubWahaHttp(403);
      const h = await getAdapter('waha').checkHealth!({ organizationId: ORG, sessionRef: 'org_x' });
      expect(h.detail).toBe(DETALHE_CREDENCIAL_RECUSADA);
    });

    it('404 is session stopped — the only state that can be confirmed by error', async () => {
      stubWahaHttp(404);
      const h = await getAdapter('waha').checkHealth!({ organizationId: ORG, sessionRef: 'org_x' });
      expect(h).toEqual({ reachable: true, status: 'STOPPED', detail: null });
    });

    it('500 stays at "I don\'t know" — inventing a state is what teaches you to ignore the warning', async () => {
      stubWahaHttp(500);
      const h = await getAdapter('waha').checkHealth!({ organizationId: ORG, sessionRef: 'org_x' });
      expect(h.reachable).toBe(false);
      expect(h.status).toBeNull();
      expect(h.detail).not.toBe(DETALHE_CREDENCIAL_RECUSADA);
    });

    it('reads the status of the PREFIX, in the two ways that the client launches', () => {
      expect(statusHttpDoErroWaha('waha_401')).toBe(401);
      expect(statusHttpDoErroWaha('waha_create_401: {"message":"Unauthorized"}')).toBe(401);
      expect(statusHttpDoErroWaha('waha_404')).toBe(404);

      expect(statusHttpDoErroWaha('waha_stop_500: {"detail":"upstream 404 not found"}')).toBe(500);



      expect(statusHttpDoErroWaha('fetch failed 401')).toBeNull();
      expect(statusHttpDoErroWaha('erro_desconhecido')).toBeNull();
    });
  });
});

describe('adapter WAHA — change sent message', () => {
  it('edit by full id reconstructed from the tail recorded on submission', async () => {
    const fetchMock = stubWaha({});
    await getAdapter('waha').editMessage!({
      organizationId: ORG, sessionRef: 'numero-1', recipient: '5511999999999@c.us',
      externalId: 'ABC', text: 'depois',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${WAHA_BASE}/api/numero-1/chats/5511999999999%40c.us/messages/true_5511999999999%40c.us_ABC`);
    expect(init.method).toBe('PUT');
  });

  it('full id recorded by the webhook beats the contact address', async () => {
    const fetchMock = stubWaha({});
    await getAdapter('waha').revokeMessage!({
      organizationId: ORG, sessionRef: 's', recipient: '5511999999999@c.us',
      externalId: 'true_123@lid_ABC',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${WAHA_BASE}/api/s/chats/123%40lid/messages/true_123%40lid_ABC`);
    expect(init.method).toBe('DELETE');
  });

  it('no address possible, refuses before going online', async () => {
    const fetchMock = stubWaha({});
    await expect(getAdapter('waha').revokeMessage!({
      organizationId: ORG, sessionRef: 's', recipient: null, externalId: 'ABC',
    })).rejects.toThrow('recipient_unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
