import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listarEventos, JANELA_INICIAL_DIAS } from "@/lib/agenda/google/eventos-remotos";
import { classificarErroDoGoogle } from "@/lib/agenda/google/erros";

const NOW = new Date("2026-08-26T12:00:00.000Z");

function page(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const urlOfCall = (i: number) => String(vi.mocked(fetch).mock.calls[i]?.[0] ?? "");

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("listarEventos", () => {
  it("goes through ALL the pages — what is on the last one is busy time", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page({ items: [{ id: "a" }], nextPageToken: "p2" }))
      .mockResolvedValueOnce(page({ items: [{ id: "b" }], nextPageToken: "p3" }))
      .mockResolvedValueOnce(page({ items: [{ id: "c" }], nextSyncToken: "TOKEN" }));

    const r = await listarEventos("ya29.t", "ana@clinica.com.br", { agora: NOW });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pagina.eventos.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(r.pagina.truncada).toBe(false);
  });

  it("the syncToken is only saved when the reading HAS COME TO THE END", async () => {


    vi.mocked(fetch)
      .mockResolvedValueOnce(page({ items: [{ id: "a" }], nextPageToken: "p2", nextSyncToken: "CEDO_DEMAIS" }))
      .mockResolvedValueOnce(page({ items: [{ id: "b" }], nextSyncToken: "CERTO" }));

    const r = await listarEventos("t", "c", { agora: NOW });
    expect(r.ok && r.pagina.syncToken).toBe("CERTO");
  });

  it("first sync sends window; incremental sends syncToken — and never both", async () => {


    vi.mocked(fetch).mockResolvedValue(page({ items: [], nextSyncToken: "T" }));

    await listarEventos("t", "c", { agora: NOW });
    const first = urlOfCall(0);
    expect(first).toContain("timeMin=");
    expect(first).toContain("timeMax=");
    expect(first).not.toContain("syncToken=");

    vi.mocked(fetch).mockClear();
    await listarEventos("t", "c", { agora: NOW, syncToken: "T-ANTERIOR" });
    const incremental = urlOfCall(0);
    expect(incremental).toContain("syncToken=T-ANTERIOR");
    expect(incremental).not.toContain("timeMin=");
  });

  it("`singleEvents` is constant, not parameter — changing it invalidates the token", async () => {


    vi.mocked(fetch).mockResolvedValue(page({ items: [] }));
    await listarEventos("t", "c", { agora: NOW });
    expect(urlOfCall(0)).toContain("singleEvents=true");
  });

  it("the first sync window is the one declared, not a guess", async () => {
    vi.mocked(fetch).mockResolvedValue(page({ items: [] }));
    await listarEventos("t", "c", { agora: NOW });
    const url = new URL(urlOfCall(0));
    const end = new Date(url.searchParams.get("timeMax") ?? "");
    const days = Math.round((end.getTime() - NOW.getTime()) / 86_400_000);
    expect(days).toBe(JANELA_INICIAL_DIAS);
  });

  it("`410 fullSyncRequired` comes back RAW and sortable as resync", async () => {


    const bodyRaw = {
      error: { code: 410, message: "Sync token invalid", errors: [{ reason: "fullSyncRequired" }] },
    };
    vi.mocked(fetch).mockResolvedValue(page(bodyRaw, 410));

    const r = await listarEventos("t", "c", { agora: NOW, syncToken: "MORTO" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(classificarErroDoGoogle(r.erro, "sincronizar").desfecho).toBe("ressincronizar");
  });

  it("reading CUT by ceiling does not save token — and says it was cut", async () => {


    vi.mocked(fetch).mockResolvedValue(page({ items: [{ id: "x" }], nextPageToken: "sempre" }));
    const r = await listarEventos("t", "c", { agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pagina.truncada).toBe(true);
    expect(r.pagina.syncToken).toBeNull();
    expect(vi.mocked(fetch).mock.calls.length).toBe(20);
  });

  it("fallen net and unreadable body do not launch", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("fetch failed"));
    await expect(listarEventos("t", "c", { agora: NOW })).resolves.toMatchObject({ ok: false });
  });
});
