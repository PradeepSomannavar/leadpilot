import { beforeEach, describe, expect, it } from "vitest";

import {
  aceitarEncaixe,
  oferecerVagaQueAbriu,
  recusarEncaixe,
  vencerOfertas,
  type PedidoDeOferta,
  type PortaDoEncaixe,
} from "@/lib/agenda/encaixe";
import type {
  ConfigDaListaDeEspera,
  InscricaoNaEspera,
  ServicoDaEspera,
  VagaAberta,
} from "@/lib/agenda/lista-de-espera";

const ORG = "org-1";
const TIMEZONE = "America/Sao_Paulo";

const SLOT_START = new Date("2026-11-03T12:00:00.000Z");
const NOW = new Date("2026-11-03T09:00:00.000Z");
const CONFIG: ConfigDaListaDeEspera = {
  ativa: true,
  prazo_maximo_minutos: 90,
  margem_antes_minutos: 10,
  prazo_minimo_minutos: 20,
};

const confirmsAlways = async () => true;

interface CommitmentFalse {
  id: string;
  startsAt: Date;
  endsAt: Date;
  ownerUserId: string | null;
  status: "pending" | "confirmed" | "cancelled";
}

function registration(id: string, over: Partial<InscricaoNaEspera> = {}): InscricaoNaEspera {
  return {
    id,
    contactId: `contato-${id}`,
    eventTypeId: "limpeza",
    ownerUserId: null,
    janelas: [],
    antecedenciaMinimaHoras: 0,
    validoAte: null,
    urgencia: 0,
    createdAt: new Date(`2026-11-0${id === "a" ? 1 : 2}T10:00:00.000Z`),
    ...over,
  };
}

function service(over: Partial<ServicoDaEspera> = {}): ServicoDaEspera {
  return { eventTypeId: "limpeza", nome: "Limpeza", duracaoMinutos: 60, avisoMinimoMinutos: 0, ...over };
}


function createPort(state: {
  fila: InscricaoNaEspera[];
  servicos?: Record<string, ServicoDaEspera>;
  compromissos?: Map<string, CommitmentFalse>;
  colisao?: boolean;
  inscricaoMudou?: boolean;
  semAviso?: readonly string[];
  avisoFalha?: readonly string[];
  config?: ConfigDaListaDeEspera | null;
  situacoes?: Map<string, string>;
}) {
  const appointments =
    state.compromissos ??
    new Map<string, CommitmentFalse>([
      [
        "vaga-1",
        {
          id: "vaga-1",
          startsAt: SLOT_START,
          endsAt: new Date(SLOT_START.getTime() + 60 * 60_000),
          ownerUserId: "doutora-ana",
          status: "cancelled",
        },
      ],
    ]);
  const statuses =
    state.situacoes ??
    new Map<string, string>(state.fila.map((i) => [i.id, "waiting"] as const));
  const services = state.servicos ?? { limpeza: service() };
  const calls: string[] = [];
  const segurados: PedidoDeOferta[] = [];
  let nextId = 0;

  const waitIdOwner = new Map<string, string>();
  const deadlines = new Map<string, Date>();
  const buracos = new Map<string, Date>();
  const refused = new Map<string, Date>();

  const offerCurrent = (waitId: string) => {
    for (const [id, c] of appointments) {
      if (c.status !== "pending") continue;

      if (waitIdOwner.get(id) !== waitId) continue;
      return {
        esperaId: waitId,
        contatoId: `contato-${waitId}`,
        compromissoId: id,
        compromissoStatus: c.status as string,
        contatoDisponivel: true,
        expiraEm: deadlines.get(id) ?? new Date(0),
        vagaFim: buracos.get(id) ?? c.endsAt,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        ownerUserId: c.ownerUserId,
        timeZone: TIMEZONE,
      };
    }
    return null;
  };

  const port: PortaDoEncaixe & { chamadas: string[]; segurados: PedidoDeOferta[] } = {
    chamadas: calls,
    segurados,
    async config() {
      return state.config === undefined ? CONFIG : state.config;
    },
    async vaga(org, appointmentId) {
      const c = appointments.get(appointmentId);
      if (!c || c.status !== "cancelled") return null;
      const slot: VagaAberta = {
        appointmentId: c.id,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        ownerUserId: c.ownerUserId,
        timeZone: TIMEZONE,
      };
      return slot;
    },
    async fila() {
      return state.fila
        .filter((i) => statuses.get(i.id) === "waiting")
        .map((i) => ({ ...i, vagaRecusadaInicio: refused.get(i.id) ?? null }));
    },
    async servico(org, eventTypeId) {
      return services[eventTypeId] ?? null;
    },
    async podeAvisar(org, contactId) {
      return !state.semAviso?.includes(contactId);
    },
    async ofertar(order) {
      calls.push(`ofertar:${order.esperaId}`);
      if (state.colisao) return { ok: false, motivo: "vaga_ja_ocupada" };
      if (state.inscricaoMudou) return { ok: false, motivo: "inscricao_mudou" };
      segurados.push(order);
      const id = `hold-${(nextId += 1)}`;
      appointments.set(id, {
        id,
        startsAt: order.inicio,
        endsAt: order.fim,
        ownerUserId: order.ownerUserId,
        status: "pending",
      });
      waitIdOwner.set(id, order.esperaId);
      deadlines.set(id, order.expiraEm);
      buracos.set(id, order.vagaFim);
      statuses.set(order.esperaId, "offered");
      return { ok: true, compromissoId: id };
    },
    async avisar(org, contactId) {
      calls.push(`avisar:${contactId}`);
      return !state.avisoFalha?.includes(contactId);
    },
    async oferta(org, waitId) {
      if (statuses.get(waitId) !== "offered") return null;
      return offerCurrent(waitId);
    },
    async ofertasVencidas(org, now) {
      const overdue = [];
      for (const i of state.fila) {
        if (statuses.get(i.id) !== "offered") continue;
        const offer = offerCurrent(i.id);
        if (offer && offer.expiraEm.getTime() <= now.getTime()) overdue.push(offer);
      }
      return overdue;
    },
    async soltar(org, commitmentId, reason) {
      calls.push(`soltar:${commitmentId}`);
      const c = appointments.get(commitmentId);
      if (c && c.status === "pending") c.status = "cancelled";
    },
    async situar(org, waitId, status, slotRecusada) {
      calls.push(`situar:${waitId}:${status}`);
      statuses.set(waitId, status);
      if (slotRecusada) refused.set(waitId, slotRecusada);
    },
  };

  return port;
}

let queue: InscricaoNaEspera[];

beforeEach(() => {
  queue = [registration("a"), registration("b")];
});

describe("offer the vacancy that opened", () => {
  it("holds the time for the first person in line who fits", async () => {
    const port = createPort({ fila: queue });
    const r = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });

    expect(r.ofertada).toBe(true);
    if (!r.ofertada) return;
    expect(r.esperaId).toBe("a");
    expect(r.contatoId).toBe("contato-a");
    expect(r.expiraEm.getTime()).toBe(NOW.getTime() + 90 * 60_000);
    expect(r.texto).toContain("Limpeza");

    expect(port.segurados[0]?.inicio.getTime()).toBe(SLOT_START.getTime());
    expect(port.segurados[0]?.fim.getTime()).toBe(SLOT_START.getTime() + 60 * 60_000);
    expect(port.segurados[0]?.ownerUserId).toBe("doutora-ana");
    expect(port.chamadas).toEqual(["ofertar:a", "avisar:contato-a"]);
  });

  it("with the organization offline, or without deadlines, nothing is read or held", async () => {
    const port = createPort({ fila: queue, config: null });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r).toEqual({ ofertada: false, motivo: "desligada" });
    expect(port.chamadas).toEqual([]);
  });

  it("Those who cannot be notified now do not receive the vacancy: call the next person", async () => {
    const port = createPort({ fila: queue, semAviso: ["contato-a"] });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r.ofertada && r.esperaId).toBe("b");
    expect(port.chamadas).not.toContain("ofertar:a");
  });

  it("notice that the vacancy has not been released, send the person back and follow the line", async () => {
    const port = createPort({ fila: queue, avisoFalha: ["contato-a"] });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r.ofertada && r.esperaId).toBe("b");
    expect(port.chamadas).toEqual([
      "ofertar:a",
      "avisar:contato-a",
      "soltar:hold-1",
      "situar:a:waiting",
      "ofertar:b",
      "avisar:contato-b",
    ]);
  });

  it("Skip whoever doesn't fit and call the next one - the first in line is not the first to fit", async () => {
    queue = [registration("a", { eventTypeId: "longo" }), registration("b")];
    const port = createPort({
      fila: queue,
      servicos: {
        limpeza: service(),
        longo: service({ eventTypeId: "longo", duracaoMinutos: 90 }),
      },
    });
    const r = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    expect(r.ofertada && r.esperaId).toBe("b");
  });

  it("without anyone who can fit in, NOBODY has their schedule insured", async () => {
    queue = [registration("a", { antecedenciaMinimaHoras: 72 })];
    const port = createPort({ fila: queue });
    const r = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    expect(r).toEqual({ ofertada: false, motivo: "sem_candidato" });
    expect(port.chamadas).toEqual([]);
    expect(port.segurados).toHaveLength(0);
  });

  it("appointment that is not canceled does not open a vacancy", async () => {
    const port = createPort({
      fila: queue,
      compromissos: new Map([
        ["vaga-1", { id: "vaga-1", startsAt: SLOT_START, endsAt: SLOT_START, ownerUserId: null, status: "confirmed" }],
      ]),
    });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r).toEqual({ ofertada: false, motivo: "vaga_indisponivel" });
  });

  it("vacancy that starts in 20 minutes is not offered", async () => {
    const start = new Date(NOW.getTime() + 20 * 60_000);
    const port = createPort({
      fila: queue,
      compromissos: new Map([
        [
          "vaga-1",
          { id: "vaga-1", startsAt: start, endsAt: new Date(start.getTime() + 60 * 60_000), ownerUserId: null, status: "cancelled" },
        ],
      ]),
    });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r).toEqual({ ofertada: false, motivo: "vaga_perto_demais" });
  });

  it("if another marking caught the instant, the fitting gives up instead of promising", async () => {
    const port = createPort({ fila: queue, colisao: true });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r).toEqual({ ofertada: false, motivo: "vaga_ja_ocupada" });
  });

  it("registration that left the queue in the race does not hold anything", async () => {
    const port = createPort({ fila: queue, inscricaoMudou: true });
    const r = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    expect(r).toEqual({ ofertada: false, motivo: "sem_candidato" });
    expect(port.segurados).toHaveLength(0);
  });
});

describe("the person answered YES", () => {
  it("confirms the insured appointment and removes the registration from the queue", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    expect(offer.ofertada).toBe(true);
    if (!offer.ofertada) return;

    const confirmedLocal: string[] = [];
    const r = await aceitarEncaixe(
      port,
      { organizationId: ORG, esperaId: offer.esperaId, agora: NOW },
      async (id) => {
        confirmedLocal.push(id);
        return true;
      },
    );
    expect(r).toEqual({ aceito: true, compromissoId: offer.compromissoId });
    expect(confirmedLocal).toEqual([offer.compromissoId]);
    expect(port.chamadas).toContain(`situar:${offer.esperaId}:booked`);
  });

  it("commitment that fell before the YES NO becomes accepted, and the person returns to the queue", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    if (!offer.ofertada) throw new Error("esperava oferta");

    const r = await aceitarEncaixe(
      port,
      { organizationId: ORG, esperaId: offer.esperaId, agora: NOW },
      async () => false,
    );
    expect(r).toEqual({ aceito: false, motivo: "vaga_perdida" });
    expect(port.chamadas).not.toContain(`situar:${offer.esperaId}:booked`);
    expect(port.chamadas).toContain(`situar:${offer.esperaId}:waiting`);
  });

  it("YES after the deadline NO confirm — the vacancy may have already gone to the next person", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    if (!offer.ofertada) throw new Error("esperava oferta");

    const after = new Date(offer.expiraEm.getTime() + 1);
    let confirmed = false;
    const r = await aceitarEncaixe(
      port,
      { organizationId: ORG, esperaId: offer.esperaId, agora: after },
      async () => {
        confirmed = true;
        return true;
      },
    );
    expect(r).toEqual({ aceito: false, motivo: "oferta_vencida" });
    expect(confirmed).toBe(false);
  });

  it("YES without a standing offer, do not invent a commitment", async () => {
    const port = createPort({ fila: queue });
    const r = await aceitarEncaixe(port, { organizationId: ORG, esperaId: "a", agora: NOW }, confirmsAlways);
    expect(r).toEqual({ aceito: false, motivo: "sem_oferta" });
  });
});

describe("the person replied NO", () => {
  it("release the vacancy, call the NEXT person and only then return it to the queue", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    if (!offer.ofertada) throw new Error("esperava oferta");
    expect(offer.esperaId).toBe("a");

    const r = await recusarEncaixe(port, {
      organizationId: ORG,
      esperaId: "a",
      definitivo: false,
      agora: NOW,
    });

    expect(r.solta).toBe(true);
    expect(r.proximo?.ofertada).toBe(true);
    if (!r.proximo?.ofertada) return;

    expect(r.proximo.esperaId).toBe("b");


    const indexRelease = port.chamadas.indexOf(`soltar:${offer.compromissoId}`);
    const indexNext = port.chamadas.indexOf("ofertar:b");
    const indexReactivate = port.chamadas.indexOf("situar:a:waiting");
    expect(indexRelease).toBeGreaterThanOrEqual(0);
    expect(indexNext).toBeGreaterThan(indexRelease);
    expect(indexReactivate).toBeGreaterThan(indexNext);
  });

  it("the vacancy DOES NOT shrink: the next person sees the original hole, not the job of the person who refused", async () => {
    queue = [registration("a", { eventTypeId: "curto" }), registration("b")];
    const port = createPort({
      fila: queue,
      servicos: { curto: service({ eventTypeId: "curto", duracaoMinutos: 30 }), limpeza: service() },
    });
    const offer = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    if (!offer.ofertada) throw new Error("esperava oferta");
    expect(port.segurados[0]?.fim.getTime()).toBe(SLOT_START.getTime() + 30 * 60_000);

    const r = await recusarEncaixe(port, { organizationId: ORG, esperaId: "a", definitivo: false, agora: NOW });
    expect(r.proximo?.ofertada && r.proximo.esperaId).toBe("b");
    expect(port.segurados[1]?.fim.getTime()).toBe(SLOT_START.getTime() + 60 * 60_000);
  });

  it("the refused place does not go back to the person who refused it when the next person also refuses", async () => {
    const port = createPort({ fila: queue });
    await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    await recusarEncaixe(port, { organizationId: ORG, esperaId: "a", definitivo: false, agora: NOW });
    const r = await recusarEncaixe(port, { organizationId: ORG, esperaId: "b", definitivo: false, agora: NOW });
    expect(r.proximo).toEqual({ ofertada: false, motivo: "sem_candidato" });
    expect(port.chamadas.filter((c) => c === "ofertar:a")).toHaveLength(1);
  });

  it("'I don't want to fit in anymore' takes the person out of the queue instead of reactivating them", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    if (!offer.ofertada) throw new Error("esperava oferta");

    await recusarEncaixe(port, { organizationId: ORG, esperaId: "a", definitivo: true, agora: NOW });
    expect(port.chamadas).toContain("situar:a:cancelled");
    expect(port.chamadas).not.toContain("situar:a:waiting");
  });

  it("without a standing offer there is no vacancy to release", async () => {
    const port = createPort({ fila: queue });
    const r = await recusarEncaixe(port, {
      organizationId: ORG,
      esperaId: "a",
      definitivo: false,
      agora: NOW,
    });
    expect(r).toEqual({ solta: false, proximo: null });
  });
});

describe("the offer expired without response", () => {
  it("release the vacancy, call the next one and return those who did not respond to the queue", async () => {
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    if (!offer.ofertada) throw new Error("esperava oferta");

    const after = new Date(offer.expiraEm.getTime() + 60_000);
    const r = await vencerOfertas(port, { organizationId: ORG, agora: after });

    expect(r.vencidas).toBe(1);
    expect(r.reoferecidas).toBe(1);
    expect(port.chamadas).toContain(`soltar:${offer.compromissoId}`);
    expect(port.chamadas).toContain("ofertar:b");
    expect(port.chamadas).toContain("situar:a:waiting");
  });

  it("loser who doesn't think it's close leaves the time FREE — empty and available is better than stuck", async () => {
    queue = [registration("a")];
    const port = createPort({ fila: queue });
    const offer = await oferecerVagaQueAbriu(port, {
      organizationId: ORG,
      appointmentId: "vaga-1",
      agora: NOW,
    });
    if (!offer.ofertada) throw new Error("esperava oferta");

    const r = await vencerOfertas(port, {
      organizationId: ORG,
      agora: new Date(offer.expiraEm.getTime() + 60_000),
    });
    expect(r).toEqual({ vencidas: 1, reoferecidas: 0 });
  });

  it("confirmed appointment whose closing did not happen becomes `booked`, does not return to the queue", async () => {
    const appointments = new Map<string, CommitmentFalse>([
      ["vaga-1", { id: "vaga-1", startsAt: SLOT_START, endsAt: new Date(SLOT_START.getTime() + 3_600_000), ownerUserId: "x", status: "cancelled" }],
    ]);
    const port = createPort({ fila: queue, compromissos: appointments });
    const offer = await oferecerVagaQueAbriu(port, { organizationId: ORG, appointmentId: "vaga-1", agora: NOW });
    if (!offer.ofertada) throw new Error("esperava oferta");
    const hold = appointments.get(offer.compromissoId);
    if (hold) hold.status = "pending";
    const r0 = await port.oferta(ORG, offer.esperaId);
    expect(r0?.compromissoStatus).toBe("pending");

    port.ofertasVencidas = async () => [{ ...r0!, compromissoStatus: "confirmed" }];
    const r = await vencerOfertas(port, { organizationId: ORG, agora: new Date(offer.expiraEm.getTime() + 60_000) });
    expect(r).toEqual({ vencidas: 1, reoferecidas: 0 });
    expect(port.chamadas).toContain("situar:a:booked");
    expect(port.chamadas).not.toContain(`soltar:${offer.compromissoId}`);
  });

  it("Nothing won doesn't change anything", async () => {
    const port = createPort({ fila: queue });
    const r = await vencerOfertas(port, { organizationId: ORG, agora: NOW });
    expect(r).toEqual({ vencidas: 0, reoferecidas: 0 });
    expect(port.chamadas).toEqual([]);
  });
});
