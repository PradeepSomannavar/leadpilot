import { mkdirSync, writeFileSync } from "node:fs";

import type { Page, Request } from "@playwright/test";

interface Row {
  metodo: string;
  caminho: string;
  quando: number;
  filaMs: number | null;
  servidorMs: number | null;
  transferenciaMs: number | null;
  totalMs: number | null;
  cancelado: boolean;
}

export interface EndpointMeasurement {
  metodo: string;
  caminho: string;
  get: number;
  cancelados: number;
  filaMedianaMs: number;
  servidorMedianaMs: number;
  servidorMaxMs: number;
  transferenciaMedianaMs: number;
  totalMedianaMs: number;
}

export class HopMeter {
  private linhas: Row[] = [];
  private marcos = new Map<string, number>();
  private ativo = false;

  constructor(private readonly page: Page) {}

  iniciar(): void {
    if (process.env.E2E_MEDIR_HOPS !== "1") return;
    this.ativo = true;
    const record = (r: Request, cancelado: boolean) => {
      const t = r.timing();
      const hasTiming = !!t && t.responseStart > 0 && t.responseEnd > 0;
      if (!hasTiming && !cancelado) return;
      const url = new URL(r.url());
      this.linhas.push({
        metodo: r.method(),
        caminho: url.pathname + (url.search || ""),
        quando: Date.now(),
        filaMs: hasTiming ? Math.max(0, t.requestStart) : null,
        servidorMs: hasTiming ? Math.max(0, t.responseStart - t.requestStart) : null, // TTFB
        transferenciaMs: hasTiming ? Math.max(0, t.responseEnd - t.responseStart) : null,
        totalMs: hasTiming ? Math.max(0, t.responseEnd) : null,
        cancelado,
      });
    };
    this.page.on("requestfinished", (r) => record(r, false));
    this.page.on("requestfailed", (r) => record(r, true));
  }

  marcar(name: string): void {
    if (this.ativo) this.marcos.set(name, Date.now());
  }

  tabela(window?: { desde?: number; ate?: number }): EndpointMeasurement[] {
    const byEndpoint = new Map<string, Row[]>();
    for (const l of this.linhas) {
      if (!l.caminho.startsWith("/api/")) continue;
      if (window?.desde !== undefined && l.quando < window.desde) continue;
      if (window?.ate !== undefined && l.quando > window.ate) continue;
      const key = `${l.metodo} ${l.caminho
        .split("?")[0]!
        .replace(
          /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
          "/:id",
        )}`;
      (byEndpoint.get(key) ?? byEndpoint.set(key, []).get(key)!).push(l);
    }
    const withTime = (xs: (number | null)[]): number[] =>
      xs.filter((x): x is number => x !== null);
    const median = (xs: (number | null)[]): number => {
      const o = withTime(xs).sort((a, b) => a - b);
      if (o.length === 0) return 0;
      return Math.round(o[Math.floor(o.length / 2)]!);
    };
    return [...byEndpoint.entries()]
      .map(([key, ls]) => {
        const [metodo, path] = key.split(" ", 2) as [string, string];
        return {
          metodo,
          caminho: path,
          get: ls.length,
          cancelados: ls.filter((l) => l.cancelado).length,
          filaMedianaMs: median(ls.map((l) => l.filaMs)),
          servidorMedianaMs: median(ls.map((l) => l.servidorMs)),
          servidorMaxMs: Math.round(Math.max(0, ...withTime(ls.map((l) => l.servidorMs)))),
          transferenciaMedianaMs: median(ls.map((l) => l.transferenciaMs)),
          totalMedianaMs: median(ls.map((l) => l.totalMs)),
        };
      })
      .sort((a, b) => b.totalMedianaMs - a.totalMedianaMs);
  }

  despejar(destinationJson: string): string {
    if (!this.ativo) return "";
    const since = this.marcos.get("antes_da_entrada_2");
    const until = this.marcos.get("depois_da_asseracao_240");
    const table = this.tabela({ desde: since, ate: until });
    mkdirSync(destinationJson.replace(/\/[^/]+$/, ""), { recursive: true });
    writeFileSync(
      destinationJson,
      JSON.stringify({ marcos: Object.fromEntries(this.marcos), janelaMs: until && since ? until - since : null, tabela: table }, null, 2),
      "utf8",
    );
    if (until && since) console.info(`\n=== HOPS #2399 (E2E_MEDIR_HOPS) — janela da asserção :240 (${until - since}ms) ===`);
    console.info(
      "metodo caminho".padEnd(58) + "| n  | canc | envio | srv-med | srv-max | transf | total",
    );
    for (const m of table) {
      const esq = `${m.metodo} ${m.caminho}`.slice(0, 57).padEnd(58);
      console.info(
        `${esq}| ${String(m.get).padStart(2)} | ${String(m.cancelados).padStart(4)} | ` +
          `${String(m.filaMedianaMs).padStart(5)} | ${String(m.servidorMedianaMs).padStart(7)} | ` +
          `${String(m.servidorMaxMs).padStart(7)} | ${String(m.transferenciaMedianaMs).padStart(6)} | ` +
          `${String(m.totalMedianaMs).padStart(5)}`,
      );
    }
    console.info(`=== fim HOPS (json em ${destinationJson}) ===\n`);
    return destinationJson;
  }
}
