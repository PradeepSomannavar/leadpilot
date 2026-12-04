import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";

import type { CatalogoDeExtensoes } from "./catalogo-extensoes";

const HOST = "127.0.0.1";
const PORT = 56331;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolves!: () => void;
  const promise = new Promise<void>((done) => {
    resolves = done;
  });
  return { promise, resolve: resolves };
}

export interface CatalogoInterrompido {
  esperarDownloadPausado(): Promise<void>;
  downloadPausadoContinuaAberto(): boolean;
  liberarDownloadPausado(): void;
  esperarSocketInterrompido(): Promise<void>;
  estatisticas(): {
    bytesPausadosEnviados: number;
    downloadPausadoFinalizado: boolean;
    bytesInterrompidosEnviados: number;
    socketsInterrompidos: number;
  };
  encerrar(): Promise<void>;
}

export async function iniciarCatalogoInterrompido(
  catalog: CatalogoDeExtensoes,
): Promise<CatalogoInterrompido> {
  if (catalog.estaLigado()) {
    throw new Error("Encerre o catálogo Python próprio antes de assumir a porta de ensaio.");
  }
  if (catalog.origem !== `http://${HOST}:${PORT}`) {
    throw new Error("A origem do catálogo controlado não corresponde à porta E2E reservada.");
  }

  const downloadPaused = deferred();
  const releasePause = deferred();
  const socketInterrupted = deferred();
  const sockets = new Set<Socket>();
  let pauseReleased = false;
  let responsePausedOpen = false;
  let bytesPausedSent = 0;
  let downloadPausedFinalizado = false;
  let bytesInterrompidosSent = 0;
  let socketsInterrompidos = 0;

  const server: Server = createServer((request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }

    const path = new URL(request.url ?? "/", catalog.origem).pathname;
    const pausedPath = `/packages/${catalog.pacote.digest}.json`;
    const interruptedPath = `/packages/${catalog.pacoteAlterado.digestAdmitido}.json`;

    if (path === pausedPath) {
      const bytes = catalog.pacote.bytes;
      const split = Math.max(1, Math.floor(bytes.byteLength / 2));
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(bytes.byteLength),
        "Content-Encoding": "identity",
      });
      response.write(bytes.subarray(0, split));
      bytesPausedSent = split;
      responsePausedOpen = true;
      downloadPaused.resolve();
      void releasePause.promise.then(() => {
        if (!response.destroyed) {
          response.end(bytes.subarray(split));
          downloadPausedFinalizado = true;
        }
        responsePausedOpen = false;
      });
      return;
    }

    if (path === interruptedPath) {
      const bytes = catalog.pacoteAlterado.bytes;
      const split = Math.max(1, Math.floor(bytes.byteLength / 2));
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(bytes.byteLength),
        "Content-Encoding": "identity",
      });
      response.write(bytes.subarray(0, split));
      bytesInterrompidosSent = split;
      setImmediate(() => {
        socketsInterrompidos += 1;
        response.destroy();
        socketInterrupted.resolve();
      });
      return;
    }

    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("not found");
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolves, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(PORT, HOST, () => {
      server.off("error", onError);
      const address = server.address() as AddressInfo | null;
      if (!address || address.address !== HOST || address.port !== PORT) {
        reject(new Error("O receiver de recuperação abriu endereço inesperado."));
        return;
      }
      resolves();
    });
  });

  return {
    esperarDownloadPausado: () => downloadPaused.promise,
    downloadPausadoContinuaAberto: () => responsePausedOpen && !pauseReleased,
    liberarDownloadPausado() {
      if (pauseReleased) return;
      pauseReleased = true;
      releasePause.resolve();
    },
    esperarSocketInterrompido: () => socketInterrupted.promise,
    estatisticas: () => ({
      bytesPausadosEnviados: bytesPausedSent,
      downloadPausadoFinalizado: downloadPausedFinalizado,
      bytesInterrompidosEnviados: bytesInterrompidosSent,
      socketsInterrompidos,
    }),
    async encerrar() {
      if (!pauseReleased) {
        pauseReleased = true;
        releasePause.resolve();
      }
      for (const socket of sockets) socket.destroy();
      if (!server.listening) return;
      await new Promise<void>((resolves, reject) => {
        server.close((error) => (error ? reject(error) : resolves()));
      });
    },
  };
}
