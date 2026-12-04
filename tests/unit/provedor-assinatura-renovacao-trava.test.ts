import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  JANELA_DE_RENOVACAO_MS,
  quedaPorTokenRevogado,
  renovacaoProxima,
  renovarSeProxima,
} from "@/lib/ai/pontos/renovacao-da-assinatura";

const SOURCE_OF_RENOVATION = path.join(process.cwd(), "lib/ai/pontos/renovacao-da-assinatura.ts");
const SOURCE_DO_LOGIN = path.join(process.cwd(), "lib/ai/credenciais/login-codex.ts");
const renovation = fs.readFileSync(SOURCE_OF_RENOVATION, "utf8");
const login = fs.readFileSync(SOURCE_DO_LOGIN, "utf8");

describe("the memory lock no longer exists — no one uses it by mistake", () => {
  it("rotationsEmCurso, comTravaDeRotacao, keysRevoked and renewComTrava have left the module", () => {
    expect(renovation, "a trava de processo voltou — ela não atravessa contêineres").not.toContain(
      "rotacoesEmCurso",
    );
    expect(renovation).not.toContain("comTravaDeRotacao");
    expect(renovation).not.toContain("chavesRevogadas");
    expect(renovation, "renovarComTrava prometia uma trava que não existe mais").not.toContain(
      "renovarComTrava(",
    );
  });

  it("Those who renew use the BANK lock, which is valid in all processes", () => {
    expect(login, "a rotação simultânea precisa do UPDATE condicional").toContain(
      "renovarComTravaDeBanco",
    );
  });
});

describe("the renewal window remains the same", () => {
  it("8 days — and the entire break is not yet time to renew", () => {
    expect(JANELA_DE_RENOVACAO_MS).toBe(8 * 24 * 60 * 60 * 1000);
    const now = 1_700_000_000_000;
    expect(renovacaoProxima(now + JANELA_DE_RENOVACAO_MS, now)).toBe(true);
    expect(renovacaoProxima(now + JANELA_DE_RENOVACAO_MS + 1, now)).toBe(false);
  });

  it("`expires_at` null never decides alone", () => {
    expect(renovacaoProxima(null)).toBe(false);
  });

  it("renewSeProxima only calls the provider when the window has opened", async () => {
    const renew = vi.fn(async () => ({ access_token: "x", refresh_token: "y", expires_at: null }));
    expect(await renovarSeProxima({ expiraEm: null, renovar: renew })).toBe(false);
    expect(renew).not.toHaveBeenCalled();

    expect(await renovarSeProxima({ expiraEm: Date.now() + 60 * 60 * 1000, renovar: renew })).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });
});

describe("refresh_token_revoked becomes a drop decision — due to functions that already exist", () => {
  it("If there is a reservation, the call goes to the company's key", () => {
    expect(quedaPorTokenRevogado(true)).toEqual({
      acao: "tentar_reserva",
      provedorDeReserva: "openai",
      motivo: "sem_autorizacao",
    });
  });

  it("without reservation, the conversation passes to a human — never silent", () => {
    expect(quedaPorTokenRevogado(false)).toEqual({
      acao: "passar_para_humano",
      motivo: "sem_autorizacao",
    });
  });
});
