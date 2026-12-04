import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("apiClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("t1: POST injects Idempotency-Key (uuid) and X-Request-Id headers", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));
    await apiClient.post("/x", { a: 1 });
    const headers = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    expect(headers["X-Request-Id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(headers["Idempotency-Key"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("t2: GET injects X-Request-Id but NOT Idempotency-Key", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));
    await apiClient.get("/x");
    const headers = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    expect(headers["X-Request-Id"]).toBeTruthy();
    expect(headers["Idempotency-Key"]).toBeUndefined();
  });

  it("t3: 200 response returns parsed JSON", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { hello: "world" } }));
    const result = await apiClient.get<{ data: { hello: string } }>("/x");
    expect(result).toEqual({ data: { hello: "world" } });
  });

  it("t4: 422 response throws ApiError with status, code, and fieldErrors in details", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(422, {
        error: {
          code: "validation_error",
          message: "Validation failed",
          details: { fieldErrors: { name: ["Required"] } },
        },
      }),
    );
    await expect(apiClient.post("/x", {})).rejects.toMatchObject({
      status: 422,
      code: "validation_error",
      details: { fieldErrors: { name: ["Required"] } },
    });
  });

  it("t5: 500 response throws ApiError immediately (no retry)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(500, { error: { code: "internal_error", message: "boom" } }),
    );
    await expect(apiClient.get("/x")).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("t6: 429 with Retry-After=1 retries once and succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          429,
          { error: { code: "rate_limited", message: "slow down" } },
          { "Retry-After": "1" },
        ),
      )
      .mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));
    const result = await apiClient.get<{ data: { ok: boolean } }>("/x");
    expect(result).toEqual({ data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("t7: opts.idempotencyKey overrides auto-uuid", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));
    await apiClient.post("/x", { a: 1 }, { idempotencyKey: "custom-key-123" });
    const headers = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("custom-key-123");
  });

  it("t8: timeout carries a descriptive reason, not the generic browser message", async () => {


    fetchMock.mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        }),
    );

    const err: unknown = await apiClient
      .get("/x", { timeoutMs: 5 })
      .catch((e: unknown) => e);



    const e = err as { name: string; message: string };
    expect(e.name).toBe("TimeoutError");
    expect(e.message).not.toMatch(/aborted without reason/i);
    expect(e.message).toMatch(/\d+ms/);
  }, 10_000);

  function alwaysAborts() {
    return (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      });
  }

  it("t9: a timed-out POST is NOT retried because the write may have happened", async () => {
    fetchMock.mockImplementation(alwaysAborts());

    await apiClient.post("/x", { a: 1 }, { timeoutMs: 5 }).catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("t9b: PATCH and DELETE follow the same rule", async () => {
    for (const call of [
      () => apiClient.patch("/x", { a: 1 }, { timeoutMs: 5 }),
      () => apiClient.delete("/x", undefined, { timeoutMs: 5 }),
    ]) {
      fetchMock.mockClear();
      fetchMock.mockImplementation(alwaysAborts());
      await call().catch(() => undefined);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("t10: a timed-out GET is STILL retried because rereading is cheap and safe", async () => {
    fetchMock.mockImplementation(alwaysAborts());

    await apiClient.get("/x", { timeoutMs: 5 }).catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("t11: a POST 429 still retries because the server SAID it did not process", async () => {


    fetchMock
      .mockResolvedValueOnce(jsonResponse(429, { error: {} }, { "Retry-After": "0" }))
      .mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));

    await apiClient.post("/x", { a: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("t11b: a POST 503 with Retry-After also retries after the server-requested wait", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          503,
          { error: { code: "wacalls_not_connected", message: "sem conexão" } },
          { "Retry-After": "1" },
        ),
      )
      .mockResolvedValueOnce(jsonResponse(201, { data: { id: "c1" } }));

    const pending = apiClient.post<{ data: { id: string } }>("/api/v1/voice/calls", {
      contactId: "x",
    });

    await vi.advanceTimersByTimeAsync(900);
    expect(fetchMock, "repetiu antes do Retry-After").toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await pending).toEqual({ data: { id: "c1" } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("t12: writes give up only after 30s; at 10s they remain active", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(alwaysAborts());

    const outcome = vi.fn();
    void apiClient.post("/x", { a: 1 }).then(outcome, outcome);



    await vi.advanceTimersByTimeAsync(10_500);
    expect(outcome).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(outcome).toHaveBeenCalled();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("t13: reads still give up at 10s; they retry and should not hold the screen", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(alwaysAborts());

    const outcome = vi.fn();
    void apiClient.get("/x").then(outcome, outcome);


    await vi.advanceTimersByTimeAsync(10_500);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(outcome).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("apiClient — when the organization disappears beneath the screen", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn>;

  function withoutOrganization() {
    return jsonResponse(403, {
      error: { code: "no_active_org", message: "No active organization." },
    });
  }

  beforeEach(() => {
    vi.resetModules();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    reload = vi.fn();

    vi.stubGlobal("window", {
      location: { reload },
      sessionStorage: (() => {
        const caseValue = new Map<string, string>();
        return {
          getItem: (k: string) => caseValue.get(k) ?? null,
          setItem: (k: string, v: string) => void caseValue.set(k, v),
          removeItem: (k: string) => void caseValue.delete(k),
        };
      })(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks the server to decide again rather than leaving a broken screen", async () => {
    fetchMock.mockResolvedValue(withoutOrganization());
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow(
      "No active organization.",
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does NOT loop: a second consecutive refusal does not reload again", async () => {

    fetchMock.mockResolvedValue(withoutOrganization());
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("CONTROL: another 403 error reloads nothing", async () => {


    fetchMock.mockResolvedValue(
      jsonResponse(403, { error: { code: "forbidden", message: "sem permissão" } }),
    );
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });

  it("after the installation responds again, a later revocation reloads again", async () => {


    const { apiClient: client } = await import("@/lib/api/client");

    fetchMock.mockResolvedValue(withoutOrganization());
    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(jsonResponse(200, { data: [] }));
    await client.get("/api/v1/conversations");

    fetchMock.mockResolvedValue(withoutOrganization());
    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe("apiClient — when the company is suspended with the screen open", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let assign: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn>;
  let pathname: string;

  const suspended = () =>
    jsonResponse(403, {
      error: { code: "org_suspended", message: "This company's account is suspended." },
    });

  beforeEach(() => {
    vi.resetModules();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    assign = vi.fn();
    reload = vi.fn();
    pathname = "/app/inbox";
    vi.stubGlobal("window", {
      location: { assign, reload, get pathname() { return pathname; } },
      sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("navigates the window to /account-suspended and completes the caller with the error", async () => {
    fetchMock.mockResolvedValue(suspended());
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow(
      "This company's account is suspended.",
    );
    expect(assign).toHaveBeenCalledWith("/account-suspended");
    expect(reload).not.toHaveBeenCalled();
  });

  it("already at the hub, does not navigate again (no loop)", async () => {
    pathname = "/account-suspended";
    fetchMock.mockResolvedValue(suspended());
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(assign).not.toHaveBeenCalled();
  });

  it("CONTROL: another 403 does not navigate", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, { error: { code: "forbidden", message: "sem permissão" } }),
    );
    const { apiClient: client } = await import("@/lib/api/client");

    await expect(client.get("/api/v1/conversations")).rejects.toThrow();
    expect(assign).not.toHaveBeenCalled();
  });
});
