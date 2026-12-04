// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TTL_CURTO_MS,
  comCacheCurto,
  etiquetaDeSessao,
  esquecerTudo,
  invalidarSessao,
  sessaoDosCookies,
} from "@/lib/auth/cache-curto";
import { validarIdentidade, type RespostaDeIdentidade } from "@/lib/supabase/identidade-validada";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const clock = { agora: Date.UTC(2026, 10, 11, 12, 0, 0) };

function cookieOfSession(secondsOfLife = 3600): { name: string; value: string } {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const expiresIn = Math.floor(clock.agora / 1000) + secondsOfLife;
  const token = `${b64({ alg: "HS256" })}.${b64({ sub: USER_ID, exp: expiresIn })}.assinatura`;
  return {
    name: "sb-deskcomm-auth",
    value: `base64-${b64({
      access_token: token,
      refresh_token: "refresh-de-teste",
      expires_at: expiresIn,
    })}`,
  };
}

const ok = (): RespostaDeIdentidade => ({ data: { user: { id: USER_ID } }, error: null });

beforeEach(() => {
  clock.agora = Date.UTC(2026, 10, 11, 12, 0, 0);
  vi.spyOn(Date, "now").mockImplementation(() => clock.agora);
  esquecerTudo();
});

afterEach(() => {
  vi.restoreAllMocks();
  esquecerTudo();
});

describe("Validate identity — proxy cache", () => {
  it("Without session cookies there is no key; always loads", async () => {
    const load = vi.fn(async () => ok());
    await validarIdentidade(load, []);
    await validarIdentidade(load, []);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("The same session within the window loads once", async () => {
    const loadLocal = vi.fn(async () => ok());
    const cookies = [cookieOfSession()];
    await validarIdentidade(loadLocal, cookies);
    await validarIdentidade(loadLocal, cookies);
    expect(loadLocal).toHaveBeenCalledTimes(1);
  });

  it("After the window, loads again", async () => {
    const loadLocal2 = vi.fn(async () => ok());
    const cookies = [cookieOfSession()];
    await validarIdentidade(loadLocal2, cookies);
    clock.agora += TTL_CURTO_MS + 1;
    await validarIdentidade(loadLocal2, cookies);
    expect(loadLocal2).toHaveBeenCalledTimes(2);
  });

  it("Invalid sessions without users are NOT cached", async () => {
    const loadLocal3 = vi.fn(
      async (): Promise<RespostaDeIdentidade> => ({
        data: { user: null },
        error: { name: "AuthApiError", message: "invalid JWT" },
      }),
    );
    const cookies = [cookieOfSession()];
    await validarIdentidade(loadLocal3, cookies);
    await validarIdentidade(loadLocal3, cookies);
    expect(loadLocal3).toHaveBeenCalledTimes(2);
  });

  it("Tokens within exp margin are not cached; getUser renews them", async () => {
    const loadLocal4 = vi.fn(async () => ok());
    const cookies = [cookieOfSession(3)];
    await validarIdentidade(loadLocal4, cookies);
    await validarIdentidade(loadLocal4, cookies);
    expect(loadLocal4).toHaveBeenCalledTimes(2);
  });

  it("Unreadable JWT exp takes the direct path", async () => {
    const loadLocal5 = vi.fn(async () => ok());
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const cookies = [
      {
        name: "sb-deskcomm-auth",
        value: `base64-${b64({ access_token: "sem.pontos", refresh_token: "r" })}`,
      },
    ];
    await validarIdentidade(loadLocal5, cookies);
    await validarIdentidade(loadLocal5, cookies);
    expect(loadLocal5).toHaveBeenCalledTimes(2);
  });

  it("Uses the SAME handler key so #3696 entries also serve the proxy", async () => {
    const cookies = [cookieOfSession()];
    const session = sessaoDosCookies(cookies);
    expect(session).not.toBeNull();

    await comCacheCurto<RespostaDeIdentidade>({
      chave: `sessao:${session!.chave}`,
      etiquetas: [etiquetaDeSessao(session!.chave)],
      ate: session!.expiraEm ?? undefined,
      carregar: async () => ok(),
    });

    const loadLocal6 = vi.fn(async () => ok());
    const response = await validarIdentidade(loadLocal6, cookies);
    expect(response.data.user).toEqual({ id: USER_ID });
    expect(loadLocal6).not.toHaveBeenCalled();
  });

  it("Session invalidation on logout removes the proxy entry", async () => {
    const loadLocal7 = vi.fn(async () => ok());
    const cookies = [cookieOfSession()];
    await validarIdentidade(loadLocal7, cookies);
    invalidarSessao(sessaoDosCookies(cookies)!.chave);
    await validarIdentidade(loadLocal7, cookies);
    expect(loadLocal7).toHaveBeenCalledTimes(2);
  });
});
