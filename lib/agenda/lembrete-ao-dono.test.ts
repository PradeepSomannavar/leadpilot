import { beforeEach, describe, expect, it } from "vitest";

import type { CanalDoAviso, DecisaoDePacing } from "@/lib/escalacao/aviso-ao-suporte";

import type { AvisoDeAgendamentoDb, AvisoDeAgendamentoDeps, ConfigDoAvisoDeAgendamento, EntregaDeAgendamento } from "./aviso-de-agendamento";
import { aplicaLembretesAoDono, type CompromissoDoLembrete, type LembreteAoDonoDb } from "./lembrete-ao-dono";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const APPOINTMENT_ERROR = "33333333-3333-4333-8333-333333333333";
const H = 60 * 60_000;
const START = new Date("2026-11-10T17:00:00.000Z");
const MEET = "https://meet.google.com/abc-defg-hij";

type Delivery = EntregaDeAgendamento & { degrau: number; inicio: string; enviado_em: string | null };

interface World {
  config: ConfigDoAvisoDeAgendamento | null;
  compromisso: CompromissoDoLembrete & { status: string };
  entregas: Delivery[];
  enviadas: string[];
  para: string[];
  anonimizado: boolean;
  canal: CanalDoAviso;
  pacing: DecisaoDePacing;
}

let world: World;
let seq = 0;

function newWorld(): World {
  return {
    config: {
      organization_id: ORG,
      channel_session_id: CHANNEL,
      telefone_destino: "+5519971636881",
      grupo_destino: null,
      ligado: true,
      lembrar_antes: true,
    },
    compromisso: {
      id: APPOINTMENT_ERROR,
      status: "confirmed",
      starts_at: START.toISOString(),
      created_at: "2026-11-06T13:00:00.000Z",
      starts_at_marked_at: null,
      contact_id: "c1",
      event_type_id: "t1",
      title: "Sales meeting",
      location_kind: "google_meet",
      meeting_state: "ready",
      meeting_url: MEET,
      degraus: [1440, 60],
    },
    entregas: [],
    enviadas: [],
    para: [],
    anonimizado: false,
    canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true },
    pacing: { liberado: true },
  };
}

function noticeDb(now: Date): AvisoDeAgendamentoDb {
  const nothing = async () => {
    throw new Error("não usado pelo lembrete");
  };
  return {
    carregaCanal: async () => world.canal,
    destinoEhDaPropriaOrganizacao: async () => false,
    contatoAnonimizado: async () => world.anonimizado,
    nomeDoContato: async () => "Maria Souza",
    marcaDaOrganizacao: async () => ({ nome: "Ricardo Mendes", idioma: "en" }),
    carregaConfig: async () => world.config,
    fusoDaOrganizacao: async () => "America/Sao_Paulo",
    carregaAgendamento: nothing,
    nomeDoServico: async () => "Sales meeting",
    nomeDoProfissional: async () => null,
    reivindicaAviso: nothing,
    reivindicaResumo: nothing,
    atualizaEntrega: async (_o, id, patch) => {
      const e = world.entregas.find((x) => x.id === id);
      if (e) Object.assign(e, patch, { updated_at: now.toISOString() });
    },
    cancelaPendentesDoAgendamento: nothing,
    houveAvisoEnviado: nothing,
    agendaEntre: nothing,
    represadasParaOResumo: nothing,
    marcaNoResumo: nothing,
  };
}

function reminderDb(now: Date): LembreteAoDonoDb {
  return {
    compromissosALembrar: async (_o, since, until) => {
      const c = world.compromisso;
      const t = Date.parse(c.starts_at);
      return c.status === "confirmed" && t > since.getTime() && t <= until.getTime() ? [c] : [];
    },
    lembretesDoCompromisso: async (_o, id, target) =>
      world.entregas
        .filter((e) => e.appointment_id === id && e.alvo === target)
        .map((e) => ({ degrau: e.degrau, inicio: e.inicio, status: e.status, enviadoEm: e.enviado_em })),
    reivindicaLembrete: async (e) => {
      const already = world.entregas.find(
        (x) => x.appointment_id === e.appointmentId && x.alvo === e.alvo && x.degrau === e.degrau && x.inicio === e.inicio,
      );
      if (already) return { criada: false, entrega: already };
      seq += 1;
      const newValue: Delivery = {
        id: `e${seq}`,
        organization_id: ORG,
        appointment_id: e.appointmentId,
        evento: null,
        alvo: e.alvo,
        destino: e.destino,
        status: "pendente",
        tentativas: 0,
        created_at: now.toISOString(),
        updated_at: "2000-01-01T00:00:00.000Z",
        degrau: e.degrau,
        inicio: e.inicio,
        enviado_em: null,
      };
      world.entregas.push(newValue);
      return { criada: true, entrega: newValue };
    },
    cancelaLembretesOrfaos: async () => {
      let n = 0;
      for (const e of world.entregas) {
        if (e.status !== "pendente") continue;
        const c = world.compromisso;
        if (c.status !== "confirmed" || Date.parse(c.starts_at) !== Date.parse(e.inicio)) {
          e.status = "cancelado";
          n += 1;
        }
      }
      return n;
    },
  };
}

function run(now: Date) {
  const deps: Omit<AvisoDeAgendamentoDeps, "origemDoDreno"> = {
    db: noticeDb(now),
    transporte: {
      configurado: async () => true,
      resolveDestino: async (_o, _c, tel) => `${tel.replace("+", "")}@c.us`,
      envia: async (_o, _c, to, body) => {
        world.enviadas.push(body);
        world.para.push(to);
        return { externalId: `x${world.enviadas.length}` };
      },
    },
    pacing: { decide: async () => world.pacing, registraEnvio: async () => undefined },
    clock: () => now,
    audita: () => undefined,
  };
  return aplicaLembretesAoDono(deps, reminderDb(now), ORG);
}

beforeEach(() => {
  world = newWorld();
});

describe("owner reminder — 24 h and 1 h before, with the link", () => {
  it("24 h before: sends ONE reminder to the notice number with the Meet link and São Paulo time", async () => {
    const r = await run(new Date(START.getTime() - 24 * H + 5 * 60_000));
    expect(r.enviados).toBe(1);
    expect(world.para).toEqual(["5519971636881@c.us"]);
    expect(world.enviadas[0]).toContain("appointment reminder in 1 day");
    expect(world.enviadas[0]).toContain(`Meeting link: ${MEET}`);
    expect(world.enviadas[0]).toContain("Maria");
    expect(world.enviadas[0]).toMatch(/14:00/);
  });

  it("1 h before: sends the second reminder; the previous-day reminder does not repeat", async () => {
    await run(new Date(START.getTime() - 24 * H + 5 * 60_000));
    await run(new Date(START.getTime() - 55 * 60_000));
    expect(world.enviadas).toHaveLength(2);
    expect(world.enviadas[1]).toContain("in 1 hour");
    expect(world.enviadas[1]).toContain(MEET);
  });

  it("no duplicate notice: two runs on the same step send ONCE", async () => {
    const now = new Date(START.getTime() - 50 * 60_000);
    await run(now);
    await run(new Date(now.getTime() + 10 * 60_000));
    expect(world.enviadas).toHaveLength(1);
    expect(world.entregas.filter((e) => e.status === "enviado")).toHaveLength(1);
  });

  it("both overdue steps send as ONE reminder (the 1 h step)", async () => {
    world.compromisso.created_at = new Date(START.getTime() - 26 * H).toISOString();
    await run(new Date(START.getTime() - 40 * 60_000));
    await run(new Date(START.getTime() - 30 * 60_000));
    expect(world.enviadas).toHaveLength(1);
    expect(world.enviadas[0]).toContain("in 1 hour");
  });
});

describe("owner reminder — disabled does not send", () => {
  it("without `lembrar_antes` nothing sends even with appointment notices enabled", async () => {
    world.config = { ...world.config!, lembrar_antes: false };
    const r = await run(new Date(START.getTime() - 55 * 60_000));
    expect(r.enviados).toBe(0);
    expect(r.desfechos.sem_configuracao).toBe(1);
    expect(world.enviadas).toEqual([]);
  });

  it("with appointment notices disabled nothing sends", async () => {
    world.config = { ...world.config!, ligado: false };
    await run(new Date(START.getTime() - 55 * 60_000));
    expect(world.enviadas).toEqual([]);
  });
});

describe("owner reminder — Meet link still pending", () => {
  it("waits for the link without claiming the step; once ready sends WITH the link", async () => {
    world.compromisso.meeting_state = "pending";
    world.compromisso.meeting_url = null;
    const r = await run(new Date(START.getTime() - 55 * 60_000));
    expect(r.enviados).toBe(0);
    expect(world.entregas).toHaveLength(0);

    world.compromisso.meeting_state = "ready";
    world.compromisso.meeting_url = MEET;
    await run(new Date(START.getTime() - 45 * 60_000));
    expect(world.enviadas).toHaveLength(1);
    expect(world.enviadas[0]).toContain(MEET);
  });

  it("15 min before start sends even without a link, stating where it is", async () => {
    world.compromisso.meeting_state = "pending";
    world.compromisso.meeting_url = null;
    await run(new Date(START.getTime() - 14 * 60_000));
    expect(world.enviadas).toHaveLength(1);
    expect(world.enviadas[0]).toContain("The Google Meet link is still being created; it appears in the event on your Google Calendar.");
    expect(world.enviadas[0]).not.toContain("https://");
  });
});

describe("owner reminder — cancellation and rescheduling", () => {
  it("a cancelled appointment is not reminded and its pending reminder is cancelled", async () => {
    world.pacing = { liberado: false, motivo: "espacamento", liberaEm: new Date(START.getTime()) } as DecisaoDePacing;
    await run(new Date(START.getTime() - 55 * 60_000));
    expect(world.entregas[0]?.status).toBe("pendente");

    world.compromisso.status = "cancelled";
    world.pacing = { liberado: true };
    const r = await run(new Date(START.getTime() - 45 * 60_000));
    expect(r.desfechos.cancelados_por_mudanca).toBe(1);
    expect(world.entregas[0]?.status).toBe("cancelado");
    expect(world.enviadas).toEqual([]);
  });

  it("rescheduled to another day: the new date receives its own reminders", async () => {
    await run(new Date(START.getTime() - 24 * H + 5 * 60_000));
    const newValueLocal = new Date(START.getTime() + 48 * H);
    world.compromisso.starts_at = newValueLocal.toISOString();
    world.compromisso.starts_at_marked_at = new Date(START.getTime() - 20 * H).toISOString();
    await run(new Date(newValueLocal.getTime() - 24 * H + 5 * 60_000));
    await run(new Date(newValueLocal.getTime() - 55 * 60_000));
    expect(world.enviadas).toHaveLength(3);
    expect(world.enviadas[1]).toMatch(/Thu, 11\/12/);
  });

  it("moved 30 min just after the previous-day reminder: does not immediately send another", async () => {
    const first = new Date(START.getTime() - 24 * H + 5 * 60_000);
    await run(first);
    world.compromisso.starts_at = new Date(START.getTime() + 30 * 60_000).toISOString();
    world.compromisso.starts_at_marked_at = new Date(first.getTime() + 60_000).toISOString();
    await run(new Date(first.getTime() + 40 * 60_000));
    expect(world.enviadas).toHaveLength(1);
  });
});

describe("owner reminder — timezone and overnight period", () => {
  it("claims nothing overnight in São Paulo; at 07:00 the still-due reminder sends", async () => {
    const early = new Date("2026-11-10T11:00:00.000Z");
    world.compromisso.starts_at = early.toISOString();
    world.compromisso.degraus = [120];
    await run(new Date("2026-11-10T09:30:00.000Z"));
    expect(world.entregas).toHaveLength(0);
    await run(new Date("2026-11-10T10:05:00.000Z"));
    expect(world.enviadas).toHaveLength(1);
    expect(world.enviadas[0]).toMatch(/08:00/);
  });
});

describe("owner reminder — LGPD", () => {
  it("anonymized data subject: cancels delivery and sends nothing", async () => {
    world.anonimizado = true;
    await run(new Date(START.getTime() - 55 * 60_000));
    expect(world.enviadas).toEqual([]);
    expect(world.entregas[0]?.status).toBe("cancelado");
  });
});
