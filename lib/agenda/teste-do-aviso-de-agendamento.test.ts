import { describe, expect, it, vi } from "vitest";

import type { CanalDoAviso } from "@/lib/escalacao/aviso-ao-suporte";
import type { DepsDoAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { decidirEspacamento } from "@/lib/agent-engine/pacing/ledger-supabase";

import { ESPERA_MAXIMA_DO_GRUPO_MS, enviarTesteDoAvisoDeAgendamento } from "./teste-do-aviso-de-agendamento";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const PHONE = "+5531998966398";
const GROUP = "120363000000000001@g.us";
const NOW = new Date("2026-10-25T12:00:00.000Z");

const channel: CanalDoAviso = { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true };

type Decision = Awaited<ReturnType<DepsDoAvisoDeTeste["pacing"]["decide"]>>;

function scenario(options: { decisoes?: Decision[]; enviaGrupo?: () => Promise<{ externalId: string | null }> } = {}) {
  const sent: string[] = [];
  let clock = NOW.getTime();
  const decisions = [...(options.decisoes ?? [])];
  const deps: DepsDoAvisoDeTeste = {
    db: {
      carregaCanal: vi.fn(async () => channel),
      marcaDaOrganizacao: vi.fn(async () => ({ nome: "Acme", idioma: "en" as const })),
      destinoEhDaPropriaOrganizacao: vi.fn(async () => false),
    },
    transporte: {
      configurado: vi.fn(async () => true),
      resolveDestino: vi.fn(async (_o, _c, destination: string) =>
        destination.endsWith("@g.us") ? destination : `${destination.slice(1)}@c.us`,
      ),
      envia: vi.fn(async (_o, _c, to: string) => {
        if (to.endsWith("@g.us") && options.enviaGrupo) return await options.enviaGrupo();
        sent.push(to);
        return { externalId: "wamid.TESTE" };
      }),
    },
    pacing: {
      decide: vi.fn(async () => decisions.shift() ?? ({ liberado: true } as Decision)),
      registraEnvio: vi.fn(async () => {}),
    },
    clock: () => new Date(clock),
    urlPublica: "https://crm.exemplo.com.br",
  };
  const wait = vi.fn(async (ms: number) => {
    clock += ms;
  });
  return { deps, enviados: sent, esperar: wait };
}

const entry = (group: string | null) => ({
  organizationId: ORG,
  channelSessionId: CHANNEL,
  telefone: PHONE,
  grupo: group,
  corpo: () => "appointment alert test",
});

describe("'Send test' for appointment notices also sends to the group (issue #1)", () => {
  it("without a chosen group sends only to the number and reports no group", async () => {
    const { deps, enviados: sent, esperar: wait } = scenario();
    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(null), wait);

    expect(r.enviado).toBe(true);
    expect(r.grupo).toBeNull();
    expect(sent).toEqual(["5531998966398@c.us"]);
  });

  it("with a chosen group sends to both number and group and reports both sent", async () => {
    const { deps, enviados: sent, esperar: wait } = scenario();
    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(GROUP), wait);

    expect(r.enviado).toBe(true);
    expect(r.grupo).toEqual({ enviado: true });
    expect(sent).toEqual(["5531998966398@c.us", GROUP]);
    expect(deps.pacing.registraEnvio).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(r)).not.toContain("120363");
  });

  it("waits for anti-ban spacing between number and group; the group sends on the second attempt", async () => {
    const releaseAt = new Date(NOW.getTime() + 1_500);
    const { deps, enviados: sent, esperar: wait } = scenario({
      decisoes: [{ liberado: true }, { liberado: false, motivo: "espacamento", liberaEm: releaseAt } as Decision],
    });
    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(GROUP), wait);

    expect(wait).toHaveBeenCalledWith(1_500);
    expect(r.grupo).toEqual({ enviado: true });
    expect(sent).toEqual(["5531998966398@c.us", GROUP]);
  });

  it("jitter redrawn on every query does not drop the group: waits until allowed without bypassing spacing", async () => {
    const { deps, enviados: sent, esperar: wait } = scenario();
    const draws = [0.1, 0.9, 0.5];
    let lastSent: Date | null = null;
    const releasedAt: number[] = [];
    deps.pacing.decide = vi.fn(async (_o, _c, now: Date) => {
      const d = decidirEspacamento({
        agora: now,
        estado: { lastSentAt: lastSent, sentToday: 0, numberActivatedAt: null },
        throttleMs: 1_200,
        jitterMaxMs: 800,
        timezone: "America/Sao_Paulo",
        warmupDailyCaps: [],
        crmDailyLimit: null,
        rng: () => draws.shift() ?? 0,
      });
      if (d.liberado) releasedAt.push(now.getTime() - NOW.getTime());
      return d;
    });
    deps.pacing.registraEnvio = vi.fn(async (_o, _c, now: Date) => {
      lastSent = now;
    });

    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(GROUP), wait);

    expect(r.grupo).toEqual({ enviado: true });
    expect(sent).toEqual(["5531998966398@c.us", GROUP]);
    expect(wait.mock.calls.map(([ms]) => ms)).toEqual([1_280, 640]);
    expect(releasedAt).toEqual([0, 1_920]);
  });

  it("does not wait excessively: the group returns a reason and the number remains sent", async () => {
    const releaseAt = new Date(NOW.getTime() + ESPERA_MAXIMA_DO_GRUPO_MS + 1);
    const { deps, esperar: wait } = scenario({
      decisoes: [{ liberado: true }, { liberado: false, motivo: "espacamento", liberaEm: releaseAt } as Decision],
    });
    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(GROUP), wait);

    expect(wait).not.toHaveBeenCalled();
    expect(r.enviado).toBe(true);
    expect(r.grupo).toEqual({ enviado: false, codigo: "espacamento", liberaEm: releaseAt.toISOString() });
  });

  it("group delivery refusal returns only the group's failure; the number was sent", async () => {
    const { deps, enviados: sent, esperar: wait } = scenario({
      enviaGrupo: async () => {
        throw new Error("group not found");
      },
    });
    const r = await enviarTesteDoAvisoDeAgendamento(deps, entry(GROUP), wait);

    expect(r.enviado).toBe(true);
    expect(r.grupo).toEqual({ enviado: false, codigo: "falha_no_envio" });
    expect(sent).toEqual(["5531998966398@c.us"]);
  });
});
