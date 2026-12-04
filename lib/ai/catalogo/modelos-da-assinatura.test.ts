import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const update = vi.hoisted(() => vi.fn());
const withoutAccount = vi.hoisted(() => vi.fn((): { access_token: string } | null => ({ access_token: "at" })));

vi.mock("@/lib/ai/credenciais/login-codex", () => ({
  lerLoginCodexRenovandoSeProxima: vi.fn(async () => withoutAccount()),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: { id: "cred-1" }, error: null });
      chain.update = (values: unknown) => {
        update(values);
        const filter: Record<string, unknown> = {};
        filter.eq = () => filter;
        return filter;
      };
      return chain;
    },
  }),
}));

import {
  FalhaAoListarModelosDaAssinatura,
  listarModelosDaAssinatura,
  listarModelosDaAssinaturaOuVazio,
} from "./modelos-da-assinatura";

const OFFICIAL_ENDPOINT = "https://api.openai.com/v1/models";

function fetchStub(response: () => Promise<Response>) {
  const call = vi.fn(response);
  vi.stubGlobal("fetch", call);
  return call;
}

function respondWith(body: unknown, status = 200) {
  return fetchStub(async () => new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  update.mockClear();
  withoutAccount.mockImplementation(() => ({ access_token: "at" }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("listarModelosDaAssinatura", () => {
  it("(a) queries the official SIWC catalog and rewrites its mirror with the list", async () => {
    const call = respondWith({
      models: [
        { slug: "gpt-a", visibility: "list" },
        { slug: "gpt-oculto", visibility: "hide" },
      ],
    });

    const models = await listarModelosDaAssinatura("org-1");

    expect(call).toHaveBeenCalledTimes(1);
    const [url, init] = call.mock.calls[0] as unknown as [string, RequestInit];
    expect(url, "a listagem foi para o endpoint oficial SIWC").toBe(OFFICIAL_ENDPOINT);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer at");
    expect(models?.map((m) => m.model_id)).toEqual(["gpt-a"]);
    expect(update).toHaveBeenCalledWith({ models_available: ["gpt-a"] });
  });

  it("(b) HTTP errors remain visible and leave the mirror intact", async () => {
    respondWith(
      {
        error: { message: "Unauthorized" },
      },
      401,
    );

    const failure = await listarModelosDaAssinatura("org-1").then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(FalhaAoListarModelosDaAssinatura);
    expect((failure as FalhaAoListarModelosDaAssinatura).motivo).toBe("http_401");
    expect((failure as FalhaAoListarModelosDaAssinatura).status).toBe(401);
    expect(update, "uma falha não pode tocar no espelho").not.toHaveBeenCalled();
  });

  it("(c) an unknown 200 response format writes no garbage and does not swallow the problem", async () => {
    respondWith({ data: [{ id: "gpt-x" }] });

    const failure = await listarModelosDaAssinatura("org-1").then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(FalhaAoListarModelosDaAssinatura);
    expect((failure as FalhaAoListarModelosDaAssinatura).motivo).toBe("formato_de_resposta_desconhecido");
    expect(update).not.toHaveBeenCalled();
  });

  it("network failure is also a visible error, not null interpreted as no account", async () => {
    fetchStub(async () => {
      throw new TypeError("fetch failed");
    });

    const failure = await listarModelosDaAssinatura("org-1").then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(FalhaAoListarModelosDaAssinatura);
    expect((failure as FalhaAoListarModelosDaAssinatura).motivo).toBe("sem_resposta_da_api_de_modelos");
    expect(update).not.toHaveBeenCalled();
  });

  it("without a connected account, still returns null and never fetches", async () => {
    withoutAccount.mockImplementation(() => null);
    const call = fetchStub(async () => new Response("{}", { status: 200 }));

    expect(await listarModelosDaAssinatura("org-1")).toBeNull();
    expect(call).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

});

describe("listarModelosDaAssinaturaOuVazio", () => {
  it("backend failure becomes an empty list with a logged reason without crashing the route", async () => {
    respondWith({ message: "denied" }, 403);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await listarModelosDaAssinaturaOuVazio("org-1")).toEqual([]);
    expect(warning).toHaveBeenCalledWith("modelos-da-assinatura: listagem falhou", "http_403");
    expect(update).not.toHaveBeenCalled();
  });

  it("without a connected account, still returns an empty list without a failure log", async () => {
    withoutAccount.mockImplementation(() => null);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await listarModelosDaAssinaturaOuVazio("org-1")).toEqual([]);
    expect(warning).not.toHaveBeenCalled();
  });
});
