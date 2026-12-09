import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { primaryCalendarAccount } from "@/lib/calendar/google/calendarios";
import { classifyGoogleError } from "@/lib/calendar/google/erros";

function answer(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("contaDaAgendaPrimaria", () => {
  it("removes email and time zone from primary calendar, in one call", async () => {


    vi.mocked(fetch).mockResolvedValue(
      answer({ id: "ana@clinica.com.br", summary: "Ana", timeZone: "America/Sao_Paulo" }),
    );
    const r = await primaryCalendarAccount("ya29.token");
    expect(r).toEqual({ ok: true, conta: { email: "ana@clinica.com.br", fuso: "America/Sao_Paulo" } });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: "Bearer ya29.token",
    });
  });

  it("missing spindle becomes `null` instead of empty string", async () => {


    vi.mocked(fetch).mockResolvedValue(answer({ id: "a@b.com" }));
    const r = await primaryCalendarAccount("t");
    expect(r).toEqual({ ok: true, conta: { email: "a@b.com", fuso: null } });
  });

  it("without `id` REFUSE — recording with an empty email would cause two accounts to collide", async () => {
    vi.mocked(fetch).mockResolvedValue(answer({ summary: "no id" }));
    const r = await primaryCalendarAccount("t");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detalhe).toContain("primary calendar without `id`");
  });

  it("Google's error comes back RAW, so those who rank can read it", async () => {
    const bodyRaw = {
      error: { code: 403, message: "insufficient", errors: [{ reason: "insufficientPermissions" }] },
    };
    vi.mocked(fetch).mockResolvedValue(answer(bodyRaw, 403));
    const r = await primaryCalendarAccount("t");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(classifyGoogleError(r.erro, "listar").desfecho).toBe("sem_permissao");
  });

  it("401 back classifiable as reconnection", async () => {
    vi.mocked(fetch).mockResolvedValue(answer({ error: { code: 401, errors: [] } }, 401));
    const r = await primaryCalendarAccount("t");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(classifyGoogleError(r.erro, "listar").desfecho).toBe("reautenticar");
  });

  it("fallen net and unreadable body do not launch", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("fetch failed"));
    await expect(primaryCalendarAccount("t")).resolves.toMatchObject({ ok: false });

    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error("nao e json");
      },
    } as unknown as Response);
    const r = await primaryCalendarAccount("t");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detalhe).toContain("502");
  });
});
