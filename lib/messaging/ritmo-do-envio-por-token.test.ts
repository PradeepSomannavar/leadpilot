import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { CHANNEL_CAPABILITIES } from "@/lib/channels/capabilities";
import type { DecisaoDeEspacamento } from "@/lib/agent-engine/pacing/ledger-supabase";

import {
  ESPERA_MAXIMA_MS,
  registrarEnvioPorToken,
  segurarEnvioPorToken,
  type DepsDoRitmo,
} from "./ritmo-do-envio-por-token";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
// Pergunta a CAPACIDADE, não o nome: um canal com e um sem risco de ban.
function providerWith(risk: boolean): string {
  return Object.entries(CHANNEL_CAPABILITIES).find(([, c]) => c.banRisk === risk)![0];
}
const WITH_RISK = providerWith(true);
const WITHOUT_RISK = providerWith(false);
const NOW = new Date("2026-09-22T15:00:00.000Z");

function deps(
  channel: { channelSessionId: string; provider: string | null } | null,
  decision: DecisaoDeEspacamento,
): DepsDoRitmo & { decide: ReturnType<typeof vi.fn>; sleep: ReturnType<typeof vi.fn> } {
  const decide = vi.fn(async () => decision);
  const sleep = vi.fn(async () => {});
  return {
    lerCanalDaConversa: vi.fn(async () => channel),
    lerCanalDaSessao: vi.fn(async () => channel),
    pacing: { decide, registraEnvio: vi.fn(async () => {}) },
    sleep,
    agora: () => NOW,
    decide,
  };
}

const entry = { organizationId: ORG, conversationId: CONVERSATION, requestId: "req-1" };

describe("segurarEnvioPorToken", () => {
  it("libera in the hora when the ledger of the número está folgado", async () => {
    const d = deps({ channelSessionId: SESSION, provider: WITH_RISK }, { liberado: true });
    await expect(segurarEnvioPorToken(d, entry)).resolves.toEqual({ channelSessionId: SESSION });
    expect(d.decide).toHaveBeenCalledWith(ORG, SESSION, NOW);
    expect(d.sleep).not.toHaveBeenCalled();
  });

  it("aceita channelSessionId direto before of the conversation existir", async () => {
    const d = deps({ channelSessionId: SESSION, provider: WITH_RISK }, { liberado: true });
    await expect(
      segurarEnvioPorToken(d, { organizationId: ORG, channelSessionId: SESSION, requestId: "req-1" }),
    ).resolves.toEqual({ channelSessionId: SESSION });
    expect(d.lerCanalDaSessao).toHaveBeenCalledWith(ORG, SESSION);
    expect(d.lerCanalDaConversa).not.toHaveBeenCalled();
    expect(d.decide).toHaveBeenCalledWith(ORG, SESSION, NOW);
  });

  it("espera the espaçamento curto in vez of recusar", async () => {
    const releasesAt = new Date(NOW.getTime() + 1_500);
    const d = deps(
      { channelSessionId: SESSION, provider: WITH_RISK },
      { liberado: false, motivo: "espacamento", liberaEm: releasesAt },
    );
    await expect(segurarEnvioPorToken(d, entry)).resolves.toEqual({ channelSessionId: SESSION });
    expect(d.sleep).toHaveBeenCalledWith(1_500);
  });

  it("rejection with 429 when the espaçamento passes of the espera máxima", async () => {
    const releasesAt = new Date(NOW.getTime() + ESPERA_MAXIMA_MS + 1);
    const d = deps(
      { channelSessionId: SESSION, provider: WITH_RISK },
      { liberado: false, motivo: "espacamento", liberaEm: releasesAt },
    );
    const error = await segurarEnvioPorToken(d, entry).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect(d.sleep).not.toHaveBeenCalled();

    expect((error as ApiError).message).toContain(`${Math.ceil((ESPERA_MAXIMA_MS + 1) / 1000)}s`);
  });

  it("rejection with 429 and diz when volta when the teto diário of the número estourou", async () => {
    const releasesAt = new Date("2026-09-23T03:00:00.000Z");
    const d = deps(
      { channelSessionId: SESSION, provider: WITH_RISK },
      { liberado: false, motivo: "teto_diario", liberaEm: releasesAt },
    );
    const error = (await segurarEnvioPorToken(d, entry).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(429);
    expect(error.code).toBe("rate_limited");
    expect(error.details).toMatchObject({
      motivo: "teto_diario",
      libera_em: releasesAt.toISOString(),
      retry_after_seconds: 43_200,
    });

    expect(error.message).toContain(releasesAt.toISOString());
    expect(error.message).toContain("43200s");
  });

  it("nãthe freia channel without risco of banimento", async () => {
    const d = deps(
      { channelSessionId: SESSION, provider: WITHOUT_RISK },
      { liberado: false, motivo: "teto_diario", liberaEm: NOW },
    );
    await expect(segurarEnvioPorToken(d, entry)).resolves.toBeNull();
    expect(d.decide).not.toHaveBeenCalled();
  });

  it("trata provider ausente or unknown how channel with risco (failure fechada)", async () => {
    for (const provider of [null, "provider-que-nao-existe"]) {
      const d = deps(
        { channelSessionId: SESSION, provider },
        { liberado: false, motivo: "teto_diario", liberaEm: NOW },
      );
      const error = await segurarEnvioPorToken(d, entry).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
    }
  });

  it("deixa the handler decidir when the conversation nãthe é desta organizaçãthe", async () => {
    const d = deps(null, { liberado: true });
    await expect(segurarEnvioPorToken(d, entry)).resolves.toBeNull();
    expect(d.decide).not.toHaveBeenCalled();
  });
});

describe("registrarEnvioPorToken", () => {
  it("conta in the ledger the envio that nãthe falhou", async () => {
    const d = deps(null, { liberado: true });
    await registrarEnvioPorToken(d, ORG, { channelSessionId: SESSION }, "sent");
    expect(d.pacing.registraEnvio).toHaveBeenCalledWith(ORG, SESSION, NOW);
  });

  it("nãthe conta envio that falhou nem envio that nãthe passou by the freio", async () => {
    const d = deps(null, { liberado: true });
    await registrarEnvioPorToken(d, ORG, { channelSessionId: SESSION }, "failed");
    await registrarEnvioPorToken(d, ORG, null, "sent");
    expect(d.pacing.registraEnvio).not.toHaveBeenCalled();
  });
});
