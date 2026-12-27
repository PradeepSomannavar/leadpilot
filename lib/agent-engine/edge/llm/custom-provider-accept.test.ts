import { describe, expect, it, vi } from 'vitest';


vi.mock('@/lib/automation/internal-destinations-authorized', () => ({
  fetchOrganizationDestination: (internal: typeof fetch) => internal,
}));

import { buildModel } from '@/lib/ai/runtime/agent';

import { createDefaultRegistry } from './providers';

const ADDRESS = 'https://gateway.exemplo.test/v1';

describe("custom provider", () => {
  it.each([
    [
      'turno do agente',
      () => createDefaultRegistry({ allowedHosts: ['gateway.exemplo.test'] }).custom!('chave', 'qualquer-modelo', ADDRESS),
    ],
    ['ensaio da aba Teste', () => buildModel('custom', 'chave', 'qualquer-modelo', ADDRESS)],
  ])("requests JSON (Accept: application/json) on a nonstreaming call (%s)", async (_label, build) => {
    const seen: Record<string, string> = {};
    const fakeFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      new Headers(init?.headers).forEach((v, k) => {
        seen[k] = v;
      });
      return new Response(
        JSON.stringify({
          id: 'x',
          object: 'chat.completion',
          created: 0,
          model: 'm',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fakeFetch);
    try {
      const { generateText } = await import('ai');
      await generateText({ model: build(), prompt: 'oi' });
      expect(seen.accept).toBe('application/json');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
