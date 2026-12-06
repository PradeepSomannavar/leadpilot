import { describe, expect, it } from "vitest";

import { podarHistoricoDeCaptacao } from "@/lib/webhooks/retencao-da-captacao";
import {
  DEFAULT_LEAD_CAPTURE_RETENTION_DAYS,
  MIN_LEAD_CAPTURE_RETENTION_DAYS,
} from "@/lib/retencao/politica";

interface Order {
  tabela: string;
  op: string;
  limiteRecebido?: string;
  colunaDoLt?: string;
  loteRecebido?: number;
  filtrouOrganizacao: boolean;
}


function fakeAdmin(answer: { data?: { id: string }[]; error?: { message: string } } = {}) {
  const orders: Order[] = [];
  const admin = {
    from(table: string) {
      const p: Order = { tabela: table, op: "", filtrouOrganizacao: false };
      const q: Record<string, unknown> = {
        delete() {
          p.op = "delete";
          return q;
        },
        lt(column: string, value: string) {
          p.colunaDoLt = column;
          p.limiteRecebido = value;
          return q;
        },
        eq(column: string) {
          if (column === "organization_id") p.filtrouOrganizacao = true;
          return q;
        },
        select() {
          return q;
        },
        order() {
          return q;
        },
        limit(n: number) {
          p.loteRecebido = n;
          orders.push(p);
          return Promise.resolve({
            data: answer.data ?? [],
            error: answer.error ?? null,
          });
        },
      };
      return q;
    },
  };
  return { admin: admin as never, pedidos: orders };
}


function daysInLimit(iso: string): number {
  return Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

describe("pruning the fundraising history — the floor", () => {
  it("a horizon BELOW the floor is raised to the floor, not obeyed", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "1" }).then((r) => {
      expect(r.diasAplicados).toBe(MIN_LEAD_CAPTURE_RETENTION_DAYS);
      expect(daysInLimit(orders[0]!.limiteRecebido!)).toBe(MIN_LEAD_CAPTURE_RETENTION_DAYS);
    });
  });

  it("zero does not turn off pruning or erase everything — and it falls into the STANDARD, not the floor", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "0" }).then((r) => {
      expect(r.diasAplicados).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
    });
  });

  it("NEGATIVE also falls into the pattern — it never becomes a date in the future", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "-30" }).then((r) => {
      expect(r.diasAplicados).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
      expect(daysInLimit(orders[0]!.limiteRecebido!)).toBeGreaterThan(0);
    });
  });

  it("a horizon ABOVE the floor is obeyed — the floor is the floor, not the ceiling", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then((r) => {
      expect(r.diasAplicados).toBe(365);
      expect(daysInLimit(orders[0]!.limiteRecebido!)).toBe(365);
    });
  });

  it("the floor is not too generous to the point of never pruning", () => {
    expect(MIN_LEAD_CAPTURE_RETENTION_DAYS).toBeGreaterThanOrEqual(30);
    expect(MIN_LEAD_CAPTURE_RETENTION_DAYS).toBeLessThan(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
  });
});

describe("pruning the fundraising history — what it DOESN’T do", () => {
  it("doesn’t know how to choose organization — it’s not a directed eraser", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then(() => {
      expect(orders[0]!.filtrouOrganizacao).toBe(false);
    });
  });

  it("scans by the oldest end, by received_at (the index column of 0174)", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then(() => {
      expect(orders[0]!.tabela).toBe("webhook_lead_captures");
      expect(orders[0]!.op).toBe("delete");
      expect(orders[0]!.colunaDoLt).toBe("received_at");
    });
  });

  it("asks for a maximum lot size—never a roofless sweep", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 42 }).then(() => {
      expect(orders[0]!.loteRecebido).toBe(42);
    });
  });

  it("FULL batch means queue — next round continues", () => {
    const full = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
    const { admin } = fakeAdmin({ data: full });
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 10 }).then((r) => {
      expect(r.apagadas).toBe(10);
      expect(r.temMais).toBe(true);
    });
  });

  it("batch with CLEARANCE means it is over", () => {
    const { admin } = fakeAdmin({ data: [{ id: "c1" }] });
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 10 }).then((r) => {
      expect(r.temMais).toBe(false);
    });
  });

  it("SOBE bank error — pruning does not swallow the failure (issue #1721)", async () => {
    const { admin } = fakeAdmin({ error: { message: "connection reset" } });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toThrow(
      /webhook_lead_captures: connection reset/,
    );
  });
});

describe("pickup history pruning — the missing key and the trash", () => {
  it("key MISSING uses the default without warning — it is the path of every installation that has never edited .env", () => {
    const { admin, pedidos: orders } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: undefined }).then((r) => {
      expect(r.diasAplicados).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
      expect(daysInLimit(orders[0]!.limiteRecebido!)).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
    });
  });

  it("NON-NUMERIC value falls into pattern, not floor — junk does not shorten retention", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "trezentos" }).then((r) => {
      expect(r.diasAplicados).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
    });
  });

  it("silent suffix is garbage, not 365 — `365d` does not pass as a number", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365d" }).then((r) => {
      expect(r.diasAplicados).toBe(DEFAULT_LEAD_CAPTURE_RETENTION_DAYS);
    });
  });
});
