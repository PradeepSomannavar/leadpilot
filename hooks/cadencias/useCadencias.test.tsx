import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configuracaoPadrao } from "@/lib/cadencias/exemplos";
import { useCadencia, useCadencias } from "./useCadencias";
const t = (s: string) => s;
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => t }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const row = { id: "cad-1", name: "Confirmed", status: "ativa", configuracao: configuracaoPadrao(), passos: [], versao: 1, created_at: "2026-10-26T00:00:00Z", updated_at: "2026-10-26T00:00:00Z" };
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
const http = vi.fn<typeof fetch>();
beforeEach(() => { http.mockReset(); vi.stubGlobal("fetch", http); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("cadence actions preserve confirmed state", () => {
  it("editing an active name does not block pausing and the response confirms the state", async () => {
    http.mockResolvedValueOnce(response(row)).mockResolvedValueOnce(response({ ...row, status: "pausada", name: "Nome do servidor" }));
    const h = renderHook(() => useCadencia(row.id));
    await waitFor(() => expect(h.result.current.cadencia).not.toBeNull());
    await act(async () => { expect(await h.result.current.salvar({ ...h.result.current.cadencia!, nome: "Inválido enquanto ativa" })).toBe(false); });
    await act(async () => { expect(await h.result.current.salvar({ ...h.result.current.cadencia!, status: "pausada" })).toBe(true); });
    expect(http).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(http.mock.calls[1]![1]!.body))).toEqual({ status: "pausada" });
    expect(h.result.current.cadencia).toMatchObject({ nome: "Nome do servidor", status: "pausada" });
  });
  it("blocks content and duplicate transitions while pausing waits for the network", async () => {
    let respond!: (r: Response) => void;
    http.mockResolvedValueOnce(response(row)).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    const h = renderHook(() => useCadencia(row.id));
    await waitFor(() => expect(h.result.current.carregando).toBe(false));
    let pause!: Promise<boolean>;
    act(() => { pause = h.result.current.salvar({ ...h.result.current.cadencia!, status: "pausada" }); });
    await waitFor(() => expect(h.result.current.mudandoStatus).toBe(true));
    await act(async () => { expect(await h.result.current.salvar({ ...h.result.current.cadencia!, nome: "Tardio" })).toBe(false); });
    await act(async () => { expect(await h.result.current.salvar({ ...h.result.current.cadencia!, status: "pausada" })).toBe(false); });
    await act(async () => { respond(response({ ...row, status: "pausada" })); expect(await pause).toBe(true); });
    expect(http).toHaveBeenCalledTimes(2); expect(h.result.current.mudandoStatus).toBe(false);
  });
  it("activation waits for the last confirmed content and preserves the real response", async () => {
    let respond!: (r: Response) => void;
    http.mockResolvedValueOnce(response({ ...row, status: "rascunho" }))
      .mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }))
      .mockResolvedValueOnce(response({ ...row, status: "ativa", name: "Editado" }));
    const h = renderHook(() => useCadencia(row.id));
    await waitFor(() => expect(h.result.current.carregando).toBe(false));
    await act(async () => { await h.result.current.salvar({ ...h.result.current.cadencia!, nome: "Editado" }); });
    let activation!: Promise<boolean>;
    act(() => { activation = h.result.current.salvar({ ...h.result.current.cadencia!, status: "ativa" }); });
    await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(http.mock.calls[1]![1]!.body))).toEqual({ name: "Editado" });
    await act(async () => { respond(response({ ...row, status: "rascunho", name: "Editado" })); expect(await activation).toBe(true); });
    expect(JSON.parse(String(http.mock.calls[2]![1]!.body))).toEqual({ status: "ativa" });
    expect(h.result.current.cadencia?.nome).toBe("Editado");
  });
});
it("the list consumes cursors, retains previous pages on error, and allows retry", async () => {
  http.mockResolvedValueOnce(new Response(JSON.stringify({ data: [row], meta: { cursor: "pagina-2" } })))
    .mockResolvedValueOnce(new Response("falhou", { status: 500 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ ...row, id: "cad-2" }], meta: { cursor: null } })));
  const h = renderHook(useCadencias);
  await waitFor(() => expect(h.result.current.temMais).toBe(true));
  await act(async () => { await h.result.current.carregarMais(); });
  expect(h.result.current.lista.map((c) => c.id)).toEqual(["cad-1"]);
  expect(h.result.current.erroMais).toBe(true); expect(h.result.current.temMais).toBe(true);
  await act(async () => { await h.result.current.carregarMais(); });
  expect(http.mock.calls[2]![0]).toContain("cursor=pagina-2");
  expect(h.result.current.lista.map((c) => c.id)).toEqual(["cad-1", "cad-2"]);
  expect(h.result.current.temMais).toBe(false); expect(h.result.current.erroMais).toBe(false);
});
