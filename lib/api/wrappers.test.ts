import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

import { fail } from "./wrappers";

type Row = { level: string; msg: string; requestId?: string; code?: string; status?: number };

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;


function rows(): Row[] {
  return [...errorSpy.mock.calls, ...warnSpy.mock.calls].map((c) => JSON.parse(String(c[0])) as Row);
}


function idRows(id: string): Row[] {
  return rows().filter((l) => l.requestId === id);
}

beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

describe("fail() and X-Request-Id", () => {
  it("⭐ 500 without requestId: header UUID appears once in the log with code and status", () => {
    const res = fail("internal_error", "Não foi possível carregar.", 500);
    const id = res.headers.get("X-Request-Id");

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    const fromId = idRows(id!);
    expect(fromId).toHaveLength(1);
    expect(fromId[0]).toMatchObject({ level: "error", code: "internal_error", status: 500 });
    expect(String(id)).toBe(fromId[0]?.requestId); // literal, não "parece"
  });

  it("⭐ 500 with caller requestId: logs exactly that ID once", () => {
    const id = "req-do-chamador-3971";
    const res = fail("internal_error", "Falhou.", 500, { requestId: id });

    expect(res.headers.get("X-Request-Id")).toBe(id);
    const fromId = idRows(id);
    expect(fromId).toHaveLength(1);
    expect(fromId[0]).toMatchObject({ level: "error", code: "internal_error", status: 500 });
  });

  it("4xx writes no row: expected refusal does not fill the log", () => {
    const res = fail("validation_error", "Invalid data.", 400, { requestId: "req-400" });

    expect(res.headers.get("X-Request-Id")).toBe("req-400");
    expect(rows()).toHaveLength(0);
  });

  it("a route already logging requestId gets no second fail() row", () => {
    const id = "req-ja-logado-3971";

    logger.error("contact-tags: leitura das tags do contato falhou", { requestId: id, cause: "boom" });

    const res = fail("internal_error", "We couldn't load the tags.", 500, { requestId: id });

    expect(res.headers.get("X-Request-Id")).toBe(id);
    const fromId = idRows(id);
    expect(fromId).toHaveLength(1);
    expect(fromId[0]?.msg).toBe("contact-tags: leitura das tags do contato falhou");
  });

  it("success does not receive an error log", async () => {
    const { ok } = await import("./wrappers");
    const res = ok({ a: 1 }, { requestId: "req-ok-3971" });

    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(0);
  });

  it("envelope, status and body remain unchanged: only logging changes", async () => {
    const before = fail("internal_error", "Erro interno.", 500, { requestId: "req-corpo" });

    expect(before.status).toBe(500);
    expect(before.headers.get("content-type")).toContain("application/json");
    expect(await before.text()).toBe(
      JSON.stringify({ error: { code: "internal_error", message: "Erro interno." } }),
    );

    const withDetails = fail("validation_error", "Confira.", 422, {
      requestId: "req-corpo-2",
      details: { campo: "nome" },
      headers: { "Retry-After": "5" },
    });
    expect(withDetails.status).toBe(422);
    expect(withDetails.headers.get("Retry-After")).toBe("5");
    expect(await withDetails.text()).toBe(
      JSON.stringify({ error: { code: "validation_error", message: "Confira.", details: { campo: "nome" } } }),
    );
  });

  it("5xx from inside a catch remains 5xx with the same body", () => {
    let res!: ReturnType<typeof fail>;
    try {
      throw new Error("estourou");
    } catch {
      res = fail("internal_error", "Erro interno.", 503);
    }

    expect(res.status).toBe(503);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    expect(idRows(res.headers.get("X-Request-Id")!)).toHaveLength(1);
  });
});
