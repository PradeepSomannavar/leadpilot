import type {
  ConfigDaListaDeEspera,
  InscricaoNaEspera,
  ServicoDaEspera,
  VagaAberta,
} from "./lista-de-espera";
import { candidatosAoEncaixe, prazoDaOferta, textoDaOferta } from "./lista-de-espera";

export interface OfertaCorrente {
  esperaId: string;
  contatoId: string;
  compromissoId: string;
  compromissoStatus: string;
  contatoDisponivel: boolean;
  expiraEm: Date;
  vagaFim: Date;
  startsAt: Date;
  endsAt: Date;
  ownerUserId: string | null;
  timeZone: string;
}

export interface PedidoDeOferta {
  organizationId: string;
  esperaId: string;
  inicio: Date;
  fim: Date;
  fuso: string;
  ownerUserId: string | null;
  vagaFim: Date;
  expiraEm: Date;
}

export type DesfechoDaOferta =
  | { ok: true; compromissoId: string }
  | {
      ok: false;
      motivo: "inscricao_mudou" | "contato_indisponivel" | "servico_indisponivel" | "vaga_ja_ocupada";
    };

export interface PortaDoEncaixe {
  config(organizationId: string): Promise<ConfigDaListaDeEspera | null>;
  vaga(organizationId: string, appointmentId: string): Promise<VagaAberta | null>;
  fila(organizationId: string): Promise<InscricaoNaEspera[]>;
  servico(organizationId: string, eventTypeId: string): Promise<ServicoDaEspera | null>;
  podeAvisar(organizationId: string, contactId: string): Promise<boolean>;
  ofertar(request: PedidoDeOferta): Promise<DesfechoDaOferta>;
  avisar(organizationId: string, contactId: string, text: string): Promise<boolean>;
  oferta(organizationId: string, waitId: string): Promise<OfertaCorrente | null>;
  ofertasVencidas(organizationId: string, now: Date): Promise<OfertaCorrente[]>;
  soltar(organizationId: string, appointmentIdLocal: string, reason: string): Promise<void>;
  situar(
    organizationId: string,
    waitId: string,
    status: "waiting" | "booked" | "cancelled",
    slotRefused?: Date,
  ): Promise<void>;
}

export type ResultadoDaOferta =
  | {
      ofertada: true;
      esperaId: string;
      contatoId: string;
      compromissoId: string;
      expiraEm: Date;
      texto: string;
    }
  | {
      ofertada: false;
      motivo: "desligada" | "vaga_indisponivel" | "sem_candidato" | "vaga_perto_demais" | "vaga_ja_ocupada";
    };

export async function oferecerVagaQueAbriu(
  port: PortaDoEncaixe,
  entry: { organizationId: string; appointmentId: string; agora: Date; fimDaVaga?: Date },
): Promise<ResultadoDaOferta> {
  const { organizationId, agora: now } = entry;
  const config = await port.config(organizationId);
  if (!config) return { ofertada: false, motivo: "desligada" };

  const open = await port.vaga(organizationId, entry.appointmentId);
  if (!open) return { ofertada: false, motivo: "vaga_indisponivel" };
  const slot = { ...open, endsAt: entry.fimDaVaga ?? open.endsAt };

  const expiresAt = prazoDaOferta(slot, now, config);
  if (!expiresAt) return { ofertada: false, motivo: "vaga_perto_demais" };

  const queue = await port.fila(organizationId);
  if (queue.length === 0) return { ofertada: false, motivo: "sem_candidato" };

  const services = new Map<string, ServicoDaEspera | null>();
  for (const type of new Set(queue.map((i) => i.eventTypeId))) {
    services.set(type, await port.servico(organizationId, type));
  }
  const serviceOf = (type: string) => services.get(type) ?? null;

  for (const { inscricao: enrollment, servico: service } of candidatosAoEncaixe(slot, queue, serviceOf, now)) {
    if (!(await port.podeAvisar(organizationId, enrollment.contactId))) continue;

    const outcome = await port.ofertar({
      organizationId,
      esperaId: enrollment.id,
      inicio: slot.startsAt,
      fim: new Date(slot.startsAt.getTime() + service.duracaoMinutos * 60_000),
      fuso: slot.timeZone,
      ownerUserId: slot.ownerUserId,
      vagaFim: slot.endsAt,
      expiraEm: expiresAt,
    });
    if (!outcome.ok) {
      if (outcome.motivo === "vaga_ja_ocupada") return { ofertada: false, motivo: "vaga_ja_ocupada" };
      continue;
    }

    const text = textoDaOferta(slot, service, expiresAt);
    if (await port.avisar(organizationId, enrollment.contactId, text)) {
      return {
        ofertada: true,
        esperaId: enrollment.id,
        contatoId: enrollment.contactId,
        compromissoId: outcome.compromissoId,
        expiraEm: expiresAt,
        texto: text,
      };
    }
    await port.soltar(organizationId, outcome.compromissoId, "The slot notification didn't go out.");
    await port.situar(organizationId, enrollment.id, "waiting");
  }
  return { ofertada: false, motivo: "sem_candidato" };
}

export type ResultadoDaAceitacao =
  | { aceito: true; compromissoId: string }
  | {
      aceito: false;
      motivo: "sem_oferta" | "oferta_vencida" | "contato_indisponivel" | "vaga_perdida";
    };

export async function aceitarEncaixe(
  port: PortaDoEncaixe,
  entry: { organizationId: string; esperaId: string; agora: Date },
  confirm: (appointmentIdLocal: string) => Promise<boolean>,
): Promise<ResultadoDaAceitacao> {
  const offer = await port.oferta(entry.organizationId, entry.esperaId);
  if (!offer) return { aceito: false, motivo: "sem_oferta" };
  if (offer.expiraEm.getTime() <= entry.agora.getTime()) {
    return { aceito: false, motivo: "oferta_vencida" };
  }
  if (!offer.contatoDisponivel) return { aceito: false, motivo: "contato_indisponivel" };

  if (!(await confirm(offer.compromissoId))) {
    await port.situar(entry.organizationId, entry.esperaId, "waiting");
    return { aceito: false, motivo: "vaga_perdida" };
  }
  await port.situar(entry.organizationId, entry.esperaId, "booked");
  return { aceito: true, compromissoId: offer.compromissoId };
}

export interface ResultadoDaRecusa {
  solta: boolean;
  proximo: ResultadoDaOferta | null;
}

export async function recusarEncaixe(
  port: PortaDoEncaixe,
  entry: { organizationId: string; esperaId: string; definitivo: boolean; agora: Date },
): Promise<ResultadoDaRecusa> {
  const { organizationId, esperaId: waitId, definitivo: final } = entry;
  const offer = await port.oferta(organizationId, waitId);
  if (!offer) {
    if (final) await port.situar(organizationId, waitId, "cancelled");
    return { solta: false, proximo: null };
  }
  if (offer.compromissoStatus === "confirmed") {
    await port.situar(organizationId, waitId, "booked");
    return { solta: false, proximo: null };
  }

  await port.soltar(
    organizationId,
    offer.compromissoId,
    final
      ? "Slot declined: the person no longer wants to be on the list."
      : "Slot declined: the person couldn't make this time.",
  );
  const next = await oferecerVagaQueAbriu(port, {
    organizationId,
    appointmentId: offer.compromissoId,
    agora: entry.agora,
    fimDaVaga: offer.vagaFim,
  });
  await port.situar(organizationId, waitId, final ? "cancelled" : "waiting", offer.startsAt);
  return { solta: true, proximo: next };
}

export interface ResultadoDaVarredura {
  vencidas: number;
  reoferecidas: number;
}

export async function vencerOfertas(
  port: PortaDoEncaixe,
  entry: { organizationId: string; agora: Date },
): Promise<ResultadoDaVarredura> {
  const { organizationId, agora: now } = entry;
  const expired = await port.ofertasVencidas(organizationId, now);
  let reoffered = 0;
  for (const offer of expired) {
    if (offer.compromissoStatus === "confirmed") {
      await port.situar(organizationId, offer.esperaId, "booked");
      continue;
    }
    await port.soltar(organizationId, offer.compromissoId, "Slot offer expired without a reply.");
    const next = await oferecerVagaQueAbriu(port, {
      organizationId,
      appointmentId: offer.compromissoId,
      agora: now,
      fimDaVaga: offer.vagaFim,
    });
    if (next.ofertada) reoffered += 1;
    await port.situar(organizationId, offer.esperaId, "waiting", offer.startsAt);
  }
  return { vencidas: expired.length, reoferecidas: reoffered };
}
