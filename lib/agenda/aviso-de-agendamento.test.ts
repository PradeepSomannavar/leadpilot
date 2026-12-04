import { beforeEach, describe, expect, it } from "vitest";

import type { CanalDoAviso, DecisaoDePacing } from "@/lib/escalacao/aviso-ao-suporte";
import type { EventRow } from "@/lib/event-log/dispatcher";

import {
  aplicaAvisoDeAgendamento,
  aplicaResumoDoDia,
  ehMadrugada,
  type AgendamentoDoAviso,
  type AvisoDeAgendamentoDb,
  type AvisoDeAgendamentoDeps,
  type ConfigDoAvisoDeAgendamento,
  type EntregaDeAgendamento,
} from "./aviso-de-agendamento";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const APPOINTMENT_ERROR = "33333333-3333-4333-8333-333333333333";
const TIMEZONE = "America/Sao_Paulo";
const AFTERNOON = new Date("2026-10-21T17:00:00.000Z");
const NIGHT = new Date("2026-10-22T02:00:00.000Z");
const SEVEN_AND_TEN = new Date("2026-10-22T10:10:00.000Z");

interface World {
  config: ConfigDoAvisoDeAgendamento | null;
  agendamento: AgendamentoDoAviso | null;
  canal: CanalDoAviso | null;
  pacing: DecisaoDePacing;
  destinoProprio: boolean;
  anonimizado: boolean;
  entregas: Map<string, EntregaDeAgendamento & { event_id?: string; dia?: string; alvo?: string }>;
  enviadas: string[];
  para: string[];
  grupoFalha: boolean;
  auditadas: string[];
  auditMeta: Array<Record<string, unknown>>;
  envioFalha: boolean;
  relogio: Date;
}

function newWorld(): World {
  return {
    config: {
      organization_id: ORG,
      channel_session_id: CHANNEL,
      telefone_destino: "+5531999998888",
      grupo_destino: null,
      ligado: true,
    },
    agendamento: {
      id: APPOINTMENT_ERROR,
      status: "confirmed",
      starts_at: "2026-10-23T13:30:00.000Z",
      contact_id: "c1",
      owner_user_id: "u1",
      event_type_id: "t1",
      title: "Consultation",
      created_by_kind: "ai",
    },
    canal: { id: CHANNEL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true },
    pacing: { liberado: true },
    destinoProprio: false,
    anonimizado: false,
    entregas: new Map(),
    enviadas: [],
    para: [],
    grupoFalha: false,
    auditadas: [],
    auditMeta: [],
    envioFalha: false,
    relogio: AFTERNOON,
  };
}

let world: World;
let seq = 0;

function db(): AvisoDeAgendamentoDb {
  const newValue = (fields: Partial<EntregaDeAgendamento> & { event_id?: string; dia?: string; alvo?: string }) => {
    seq += 1;
    const now = new Date().toISOString();
    const e = {
      id: `e${seq}`,
      organization_id: ORG,
      appointment_id: null,
      evento: null,
      alvo: "numero" as const,
      destino: "+5531999998888",
      status: "pendente",
      tentativas: 0,
      created_at: now,
      updated_at: "2000-01-01T00:00:00.000Z",
      ...fields,
    };
    world.entregas.set(e.id, e);
    return e;
  };
  return {
    carregaCanal: async () => world.canal,
    destinoEhDaPropriaOrganizacao: async () => world.destinoProprio,
    contatoAnonimizado: async () => world.anonimizado,
    nomeDoContato: async () => "Maria Souza",
    marcaDaOrganizacao: async () => ({ nome: "Clínica Sol", idioma: "en" }),
    carregaConfig: async () => world.config,
    fusoDaOrganizacao: async () => TIMEZONE,
    carregaAgendamento: async () => world.agendamento,
    nomeDoServico: async () => "Limpeza",
    nomeDoProfissional: async () => "Ana Lima",
    reivindicaAviso: async (e) => {
      const already = [...world.entregas.values()].find((x) => x.event_id === e.eventId && x.alvo === e.alvo);
      if (already) return { criada: false, entrega: already };
      return {
        criada: true,
        entrega: newValue({
          event_id: e.eventId,
          appointment_id: e.appointmentId,
          evento: e.evento,
          alvo: e.alvo,
          destino: e.destino,
          status: e.status,
          created_at: world.relogio.toISOString(),
        }),
      };
    },
    reivindicaResumo: async (e) => {
      const already = [...world.entregas.values()].find((x) => x.dia === e.dia && x.alvo === e.alvo);
      if (already) return { criada: false, entrega: already };
      return {
        criada: true,
        entrega: newValue({ dia: e.dia, alvo: e.alvo, destino: e.destino, created_at: world.relogio.toISOString() }),
      };
    },
    atualizaEntrega: async (_o, id, patch) => {
      const e = world.entregas.get(id);
      if (e) Object.assign(e, patch, { updated_at: world.relogio.toISOString() });
    },
    cancelaPendentesDoAgendamento: async (_o, appointmentId, exceptEventId) => {
      let n = 0;
      for (const e of world.entregas.values()) {
        if (e.appointment_id === appointmentId && e.event_id !== exceptEventId &&
            (e.status === "pendente" || e.status === "para_o_resumo")) {
          e.status = "cancelado";
          n += 1;
        }
      }
      return n;
    },
    houveAvisoEnviado: async (_o, appointmentId, target) =>
      [...world.entregas.values()].some(
        (e) => e.appointment_id === appointmentId && e.alvo === target && (e.status === "enviado" || e.status === "no_resumo"),
      ),
    agendaEntre: async () => (world.agendamento ? [world.agendamento] : []),
    represadasParaOResumo: async (_o, target) =>
      [...world.entregas.values()]
        .filter((e) => e.status === "para_o_resumo" && e.alvo === target)
        .map((delivery) => ({ entrega: delivery, agendamento: world.agendamento })),
    marcaNoResumo: async (_o, ids) => {
      for (const id of ids) {
        const e = world.entregas.get(id);
        if (e) e.status = "no_resumo";
      }
    },
  };
}

function deps(now: Date, origin: "worker" | "request" = "worker"): AvisoDeAgendamentoDeps {
  world.relogio = now;
  return {
    db: db(),
    transporte: {
      configurado: async () => true,
      resolveDestino: async (_o, _c, tel) => (tel.endsWith("@g.us") ? tel : `${tel.replace("+", "")}@c.us`),
      envia: async (_o, _c, to, body) => {
        if (world.envioFalha || (world.grupoFalha && to.endsWith("@g.us"))) throw new Error("recusado");
        world.enviadas.push(body);
        world.para.push(to);
        return { externalId: `x${world.enviadas.length}` };
      },
    },
    pacing: { decide: async () => world.pacing, registraEnvio: async () => undefined },
    clock: () => now,
    origemDoDreno: () => origin,
    audita: (a) => {
      world.auditadas.push(a.action);
      world.auditMeta.push(a.metadata);
    },
  };
}

function event(type: string, id: string, issuedAt: Date, payload: Record<string, unknown> = {}): EventRow {
  return {
    id,
    organization_id: ORG,
    event_type: type,
    entity_kind: "calendar_appointment",
    entity_id: APPOINTMENT_ERROR,
    payload: { appointment_id: APPOINTMENT_ERROR, ...payload },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: issuedAt.toISOString(),
  };
}

beforeEach(() => {
  world = newWorld();
  seq = 0;
});

describe("overnight period — from 22:00 to 07:00", () => {
  it.each([
    [21, false],
    [22, true],
    [23, true],
    [0, true],
    [6, true],
    [7, false],
    [12, false],
  ])("%ih → %s", (time, expected) => {
    expect(ehMadrugada(time)).toBe(expected);
  });
});

describe("apply appointment notice", () => {
  it("off by default: no configuration sends nothing and is not an error", async () => {
    world.config = null;
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r).toEqual({ status: "skipped", detail: "sem_configuracao" });
    expect(world.enviadas).toHaveLength(0);
  });

  it("paused configuration (`ligado=false`) also sends nothing", async () => {
    world.config = { ...world.config!, ligado: false };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("skipped");
    expect(world.enviadas).toHaveLength(0);
  });

  it("an afternoon booking sends a notice with customer, service, local time, professional, and origin", async () => {
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("ok");
    expect(world.enviadas).toHaveLength(1);
    const bodyLocal = world.enviadas[0]!;
    expect(bodyLocal).toContain("new appointment");
    expect(bodyLocal).toContain("Client: Maria");
    expect(bodyLocal).not.toContain("Souza");
    expect(bodyLocal).toContain("Service: Limpeza");
    expect(bodyLocal).toContain("10:30");
    expect(bodyLocal).toContain("Professional: Ana");
    expect(bodyLocal).toContain("Source: AI");
    expect(world.auditadas).toEqual(["agenda.aviso_whatsapp_enviado"]);
  });

  it("the change author in the payload decides the origin (Google Calendar)", async () => {
    await aplicaAvisoDeAgendamento(
      deps(AFTERNOON),
      event("appointment.rescheduled", "ev1", AFTERNOON, { autor: "google" }),
    );
    expect(world.enviadas[0]).toContain("Source: Google Calendar");
    expect(world.enviadas[0]).toContain("appointment rescheduled");
  });

  it("delivering the SAME event twice sends it only once", async () => {
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    const second = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(second).toEqual({ status: "skipped", detail: "ja_resolvido:enviado" });
    expect(world.enviadas).toHaveLength(1);
  });

  it("rescheduling is different news: new event, new notice", async () => {
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.rescheduled", "ev2", AFTERNOON));
    expect(world.enviadas).toHaveLength(2);
  });

  it("discards events older than 30 minutes", async () => {
    const issued = new Date(AFTERNOON.getTime() - 31 * 60 * 1000);
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", issued));
    expect(r).toEqual({ status: "skipped", detail: "evento_velho" });
    expect(world.enviadas).toHaveLength(0);
  });

  it("does not send overnight: delivery waits for the 07:00 summary", async () => {
    const r = await aplicaAvisoDeAgendamento(deps(NIGHT), event("appointment.created", "ev1", NIGHT));
    expect(r).toEqual({ status: "skipped", detail: "madrugada:vai_no_resumo" });
    expect(world.enviadas).toHaveLength(0);
    expect([...world.entregas.values()][0]?.status).toBe("para_o_resumo");
  });

  it("cancelled before the notice is sent: cancels pending delivery and does not announce cancellation", async () => {
    world.pacing = { liberado: false, motivo: "espacamento", liberaEm: new Date(AFTERNOON.getTime() + 2000) };
    const first = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(first.status).toBe("retry");

    world.pacing = { liberado: true };
    world.agendamento = { ...world.agendamento!, status: "cancelled" };
    const cancel = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.cancelled", "ev2", AFTERNOON));
    expect(cancel).toEqual({ status: "ok", detail: "cancelado=1:nada_a_avisar" });

    const resumption = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(resumption.status).toBe("skipped");
    expect(world.enviadas).toHaveLength(0);
  });

  it("cancelled AFTER notification: announces cancellation", async () => {
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    world.agendamento = { ...world.agendamento!, status: "cancelled" };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.cancelled", "ev2", AFTERNOON));
    expect(r.status).toBe("ok");
    expect(world.enviadas).toHaveLength(2);
    expect(world.enviadas[1]).toContain("appointment canceled");
  });

  it("booked and already cancelled when draining begins: does not announce the booking", async () => {
    world.agendamento = { ...world.agendamento!, status: "cancelled" };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r).toEqual({ status: "skipped", detail: "agendamento_cancelled" });
  });

  it("respects number spacing and daily limits (retry, never error)", async () => {
    const release = new Date(AFTERNOON.getTime() + 60 * 60 * 1000);
    world.pacing = { liberado: false, motivo: "teto_diario", liberaEm: release };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r).toMatchObject({ status: "retry", retry_at: release.toISOString() });
    expect(world.enviadas).toHaveLength(0);
  });

  it("rejects a destination that became a number of the organization's own connection", async () => {
    world.destinoProprio = true;
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r).toEqual({ status: "skipped", detail: "falhou:destino_da_propria_organizacao" });
    expect(world.enviadas).toHaveLength(0);
    expect(world.auditadas).toEqual(["agenda.aviso_whatsapp_falhou"]);
  });

  it("an offline channel postpones; transport refusal postpones — neither is `error`", async () => {
    world.canal = { ...world.canal!, status: "STOPPED" };
    expect((await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON))).status).toBe(
      "retry",
    );
    world.canal = { ...world.canal!, status: "WORKING" };
    world.envioFalha = true;
    const after = new Date(AFTERNOON.getTime() + 3 * 60 * 1000);
    expect((await aplicaAvisoDeAgendamento(deps(after), event("appointment.created", "ev1", AFTERNOON))).status).toBe(
      "retry",
    );
  });

  it("draining inside a webhook postpones without network access", async () => {
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON, "request"), event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("retry");
    expect(world.entregas.size).toBe(0);
  });

  it("an anonymized contact is not notified", async () => {
    world.anonimizado = true;
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r).toEqual({ status: "skipped", detail: "titular_anonimizado" });
    expect(world.enviadas).toHaveLength(0);
  });

  it("ignores events outside the notice vocabulary", async () => {
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.no_show", "ev1", AFTERNOON));
    expect(r).toEqual({ status: "skipped", detail: "evento_ignorado" });
  });
});

describe("apply daily summary", () => {
  it("does nothing outside local 07:00–10:00", async () => {
    const r = await aplicaResumoDoDia(deps(AFTERNOON), ORG);
    expect(r).toEqual({ status: "skipped", detail: "fora_da_hora" });
    expect(world.enviadas).toHaveLength(0);
  });

  it("at 07:00 sends the summary with buffered overnight changes exactly once", async () => {
    await aplicaAvisoDeAgendamento(deps(NIGHT), event("appointment.created", "ev1", NIGHT));
    const r = await aplicaResumoDoDia(deps(SEVEN_AND_TEN), ORG);
    expect(r.status).toBe("ok");
    expect(world.enviadas).toHaveLength(1);
    const bodyLocal = world.enviadas[0]!;
    expect(bodyLocal).toContain("today's schedule");
    expect(bodyLocal).toContain("Total: 1");
    expect(bodyLocal).toContain("Overnight (10 p.m. to 7 a.m.):");
    expect([...world.entregas.values()].find((e) => e.event_id === "ev1")?.status).toBe("no_resumo");

    const second = await aplicaResumoDoDia(deps(new Date(SEVEN_AND_TEN.getTime() + 10 * 60 * 1000)), ORG);
    expect(second).toEqual({ status: "skipped", detail: "ja_resolvido:enviado" });
    expect(world.enviadas).toHaveLength(1);
  });

  it("does not send a summary without configuration", async () => {
    world.config = null;
    expect(await aplicaResumoDoDia(deps(SEVEN_AND_TEN), ORG)).toEqual({ status: "skipped", detail: "sem_configuracao" });
  });

  it("the summary also respects the number's limit", async () => {
    world.pacing = { liberado: false, motivo: "teto_diario", liberaEm: new Date(SEVEN_AND_TEN.getTime() + 3600_000) };
    const r = await aplicaResumoDoDia(deps(SEVEN_AND_TEN), ORG);
    expect(r.status).toBe("retry");
    expect(world.enviadas).toHaveLength(0);
  });
});

describe("notices also reach the WhatsApp group", () => {
  const GROUP = "120363025246125486@g.us";
  const NUMBER = "5531999998888@c.us";

  beforeEach(() => {
    world.config = { ...world.config!, grupo_destino: GROUP };
  });

  it.each(["appointment.created", "appointment.rescheduled"])(
    "%s: one delivery to the number and one to the group, each exactly once",
    async (type) => {
      const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event(type, "ev1", AFTERNOON));
      expect(r.status).toBe("ok");
      expect(world.para).toEqual([NUMBER, GROUP]);

      const second = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event(type, "ev1", AFTERNOON));
      expect(second.status).toBe("skipped");
      expect(world.para).toHaveLength(2);
      expect([...world.entregas.values()].map((e) => e.alvo)).toEqual(["numero", "grupo"]);
      expect(world.auditMeta.map((m) => m.alvo)).toEqual(["numero", "grupo"]);
    },
  );

  it("cancelled after notification: cancellation goes to both exactly once", async () => {
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    world.agendamento = { ...world.agendamento!, status: "cancelled" };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.cancelled", "ev2", AFTERNOON));
    await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.cancelled", "ev2", AFTERNOON));
    expect(r.status).toBe("ok");
    expect(world.para).toEqual([NUMBER, GROUP, NUMBER, GROUP]);
    expect(world.enviadas[3]).toContain("appointment canceled");
  });

  it("cancelled when only the number was notified: the group does not receive an unseen booking's cancellation", async () => {
    world.grupoFalha = true;
    const first = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(first.status).toBe("retry");
    expect(world.para).toEqual([NUMBER]);

    world.grupoFalha = false;
    world.agendamento = { ...world.agendamento!, status: "cancelled" };
    const after = new Date(AFTERNOON.getTime() + 3 * 60 * 1000);
    const cancel = await aplicaAvisoDeAgendamento(deps(after), event("appointment.cancelled", "ev2", after));
    expect(cancel.status).toBe("ok");
    expect(cancel.detail).toContain("grupo:cancelado=1:nada_a_avisar");
    expect(world.para).toEqual([NUMBER, NUMBER]);
    expect(world.enviadas[1]).toContain("appointment canceled");

    await aplicaAvisoDeAgendamento(deps(after), event("appointment.created", "ev1", AFTERNOON));
    expect(world.para).toEqual([NUMBER, NUMBER]);
  });

  it("only a group without a number: sends the notice to the group", async () => {
    world.config = { ...world.config!, telefone_destino: null };
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("ok");
    expect(world.para).toEqual([GROUP]);
  });

  it("the group also waits overnight; the 07:00 summary goes to both exactly once", async () => {
    const r = await aplicaAvisoDeAgendamento(deps(NIGHT), event("appointment.created", "ev1", NIGHT));
    expect(r.status).toBe("skipped");
    expect(world.para).toHaveLength(0);
    expect([...world.entregas.values()].map((e) => `${e.alvo}:${e.status}`)).toEqual([
      "numero:para_o_resumo",
      "grupo:para_o_resumo",
    ]);

    const summary = await aplicaResumoDoDia(deps(SEVEN_AND_TEN), ORG);
    expect(summary.status).toBe("ok");
    expect(world.para).toEqual([NUMBER, GROUP]);
    for (const bodyLocal of world.enviadas) expect(bodyLocal).toContain("Overnight (10 p.m. to 7 a.m.):");
    expect([...world.entregas.values()].filter((e) => e.event_id).map((e) => e.status)).toEqual([
      "no_resumo",
      "no_resumo",
    ]);

    await aplicaResumoDoDia(deps(new Date(SEVEN_AND_TEN.getTime() + 10 * 60 * 1000)), ORG);
    expect(world.para).toHaveLength(2);
  });

  it("a group refusing delivery only postpones the group: the number sends and is not repeated", async () => {
    world.grupoFalha = true;
    const r = await aplicaAvisoDeAgendamento(deps(AFTERNOON), event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("retry");
    expect(world.para).toEqual([NUMBER]);

    world.grupoFalha = false;
    const after = new Date(AFTERNOON.getTime() + 3 * 60 * 1000);
    const resumption = await aplicaAvisoDeAgendamento(deps(after), event("appointment.created", "ev1", AFTERNOON));
    expect(resumption.status).toBe("ok");
    expect(world.para).toEqual([NUMBER, GROUP]);
  });

  it("a group without a usable address fails alone; the number sends and nothing is `error`", async () => {
    const d = deps(AFTERNOON);
    const resolve = d.transporte.resolveDestino;
    d.transporte.resolveDestino = async (o, c, tel) => (tel.endsWith("@g.us") ? null : resolve(o, c, tel));
    const r = await aplicaAvisoDeAgendamento(d, event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("grupo:falhou:destino_invalido");
    expect(world.para).toEqual([NUMBER]);
    expect(world.auditadas).toEqual(["agenda.aviso_whatsapp_enviado", "agenda.aviso_whatsapp_falhou"]);
    expect(world.auditMeta.map((m) => m.alvo)).toEqual(["numero", "grupo"]);
  });

  it("a throwing read in the group path becomes a group retry, never `error`", async () => {
    const d = deps(AFTERNOON);
    const claim = d.db.reivindicaAviso;
    d.db.reivindicaAviso = async (e) => {
      if (e.alvo === "grupo") throw new Error("banco fora");
      return claim(e);
    };
    const r = await aplicaAvisoDeAgendamento(d, event("appointment.created", "ev1", AFTERNOON));
    expect(r.status).toBe("retry");
    expect(world.para).toEqual([NUMBER]);
  });
});
