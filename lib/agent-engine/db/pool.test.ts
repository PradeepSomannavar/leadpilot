import net from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPool, QUERY_TIMEOUT_MS } from './pool';

function servidorMudo(): Promise<{ porta: number; queryChegou: Promise<void>; fechar: () => void }> {
  let avisar: () => void = () => undefined;
  const queryChegou = new Promise<void>((resolve) => (avisar = resolve));
  const sockets: net.Socket[] = [];
  const server = net.createServer((socket) => {
    sockets.push(socket);
    let handshake = false;
    socket.on('data', (buf) => {
      if (!handshake) {
        handshake = true;
        socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]));
        return;
      }
      if (buf[0] === 0x51) avisar(); // 'Q' — e nunca responde
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      resolve({
        porta: port,
        queryChegou,
        fechar: () => {
          for (const s of sockets) s.destroy();
          server.close();
        },
      });
    });
  });
}

describe('createPool', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('falha a query num socket mudo em vez de esperar para sempre', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const srv = await servidorMudo();
    const pool = createPool(`postgres://teste@127.0.0.1:${srv.porta}/db`, () => undefined);
    try {
      const resultado = pool.query('select 1').then(
        () => 'respondeu',
        (err: Error) => err.message,
      );
      await srv.queryChegou;
      await vi.advanceTimersByTimeAsync(QUERY_TIMEOUT_MS + 1);
      expect(await resultado).toBe('Query read timeout');
    } finally {
      srv.fechar();
      await pool.end().catch(() => undefined);
    }
  });

  it('com o pool cheio, quem chega espera a vaga em vez de errar', async () => {
    vi.stubEnv('DB_POOL_MAX', '1');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const srv = await servidorMudo();
    const pool = createPool(`postgres://teste@127.0.0.1:${srv.porta}/db`, () => undefined);
    try {
      const primeiro = await pool.connect();
      let desfecho = 'esperando';
      const segundo = pool.connect().then(
        (client) => {
          desfecho = 'conectou';
          return client;
        },
        (err: Error) => {
          desfecho = err.message;
          return undefined;
        },
      );
      await vi.advanceTimersByTimeAsync(2 * QUERY_TIMEOUT_MS);
      const antesDaVaga = desfecho;
      // libera ANTES de afirmar: com cliente em checkout, o pool.end() do finally
      // esperaria para sempre e o vermelho viraria timeout do vitest.
      primeiro.release();
      (await segundo)?.release();
      expect(antesDaVaga).toBe('esperando');
      expect(desfecho).toBe('conectou');
    } finally {
      srv.fechar();
      await pool.end().catch(() => undefined);
    }
  });
});
