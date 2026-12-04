


export interface AtritoRaw {
  escopo: {
    demandas: number; de: string; ate: string;
    abandono_horas: number; repeticao_min: number; espera_horas: number;
    demandas_com_caso: number; demandas_abertas: number; denominador: string;
  };
  cliente: {
    turnos_p50: number | null;
    turnos_p90: number | null;
    insistencia_media: number | null;
    insistencia_max: number | null;
    pedidos_de_humano: number;
    descadastros: number;
    abandonos: number;
    conversas_com_fala_nossa: number;
    reperguntas: number;
    perguntas_com_resposta: number;
    esperas_caladas: number;
    esperas_medidas: number;
    espera_resposta_p90_s: number | null;

    repeticao_pos_passagem: number;
    passagens_medidas: number;
  };
  empresa: {
    intervencoes_por_demanda: number | null;
    espera_humana_p50_s: number | null;
    espera_humana_p90_s: number | null;
    retrabalho: number;
    vetos: number;
    execucoes_medidas: number;
    envios_por_ia: number;

    envios_por_automacao: number;
    envios_por_integracao: number;
    envios_humano_no_sistema: number;
    envios_humano_fora: number;
    demandas_sem_proximo_passo: number;
  };
  eficiencia: { ganhos: number; perdidos: number };
}

export type Unidade = "contagem" | "segundos" | "razao" | "media";

export interface Medida {
  chave: string;
  rotulo: string;
  valor: number | null;
  unidade: Unidade;

  nota?: string;
}

export interface Par {
  chave: string;
  titulo: string;

  eficiencia: Medida;
  /** O custo disso. Nunca vazio — o teste reprova. */
  danos: Medida[];
}


export const ABANDONO_HORAS_DEFAULT = 72;
const ABANDONMENT_HOURS_MIN = 1;
const ABANDONMENT_HOURS_MAX = 24 * 90;


export function lerAbandonoHoras(settings: unknown): number {
  const s = settings as { atrito?: { abandono_horas?: unknown } } | null | undefined;
  const rawLocal = s?.atrito?.abandono_horas;
  if (typeof rawLocal !== "number" && typeof rawLocal !== "string") return ABANDONO_HORAS_DEFAULT;
  const rawLocal1 = Number(rawLocal);
  if (!Number.isFinite(rawLocal1) || !Number.isInteger(rawLocal1)) return ABANDONO_HORAS_DEFAULT;
  if (rawLocal1 < ABANDONMENT_HOURS_MIN || rawLocal1 > ABANDONMENT_HOURS_MAX) return ABANDONO_HORAS_DEFAULT;
  return rawLocal1;
}


export function razao(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (denominator <= 0) return null;
  return numerator / denominator;
}


export function taxaDeAutomacao(e: AtritoRaw["empresa"]): number | null {
  return razao(e.envios_por_ia, e.envios_por_ia + e.envios_humano_no_sistema + e.envios_humano_fora);
}


export function taxaDeContorno(e: AtritoRaw["empresa"]): number | null {
  return razao(e.envios_humano_fora, e.envios_humano_no_sistema + e.envios_humano_fora);
}


export function taxaDeAbandono(c: AtritoRaw["cliente"]): number | null {
  return razao(c.abandonos, c.conversas_com_fala_nossa);
}


export function taxaDeRepergunta(c: AtritoRaw["cliente"]): number | null {
  return razao(c.reperguntas, c.perguntas_com_resposta);
}


export function taxaDeEsperaCalada(c: AtritoRaw["cliente"]): number | null {
  return razao(c.esperas_caladas, c.esperas_medidas);
}


export function vetosPorExecucao(e: AtritoRaw["empresa"]): number | null {
  return razao(e.vetos, e.execucoes_medidas);
}

const SCOPE_PARTIAL = "About cases closed in the period.";


export function montarPares(
  raw: AtritoRaw,
  t: (text: string) => string = (text) => text,
): Par[] {
  const { cliente: customer, empresa: company, eficiencia: efficiency, escopo: scope } = raw;

  return [
    {
      chave: "conversao",
      titulo: t("Conversion"),
      eficiencia: {
        chave: "ganhos",
        rotulo: t("Deals won"),
        valor: efficiency.ganhos,
        unidade: "contagem",
      },
      danos: [
        {
          chave: "turnos_p50",
          rotulo: t("Turns until outcome (median)"),
          valor: customer.turnos_p50,
          unidade: "media",
          nota: t(SCOPE_PARTIAL),
        },
        {
          chave: "insistencia_media",
          rotulo: t("Agent persistence (average follow-ups)"),
          valor: customer.insistencia_media,
          unidade: "media",
          nota: `${t("How many times the agent followed up with the client on its own. Measured over the")} ${scope.demandas_com_caso} ${t("cases that went through human support.")}`,
        },


        {
          chave: "insistencia_max",
          rotulo: t("Worst-case persistence"),
          valor: customer.insistencia_max,
          unidade: "contagem",
          nota: t("The client who received the most follow-ups. The average hides isolated spikes."),
        },
        {
          chave: "descadastros",
          rotulo: t("Unsubscribes in the period"),
          valor: customer.descadastros,
          unidade: "contagem",
          nota: t("Maximum friction: the person asked to leave."),
        },


        {
          chave: "taxa_de_abandono",
          rotulo: `${t("Conversations that died in silence (after")} ${scope.abandono_horas}h)`,
          valor: taxaDeAbandono(customer),
          unidade: "razao",
          nota: `${customer.abandonos} ${t("of")} ${customer.conversas_com_fala_nossa} ${t("conversations where we sent a message: the person didn't reply and no one closed it.")}`,
        },
      ],
    },
    {
      chave: "automacao",
      titulo: t("Automation"),
      eficiencia: {
        chave: "taxa_automacao",
        rotulo: t("Replies given by the agent"),
        valor: taxaDeAutomacao(company),
        unidade: "razao",
      },
      danos: [
        {
          chave: "pedidos_de_humano",
          rotulo: t("Handoffs to human"),
          valor: customer.pedidos_de_humano,
          unidade: "contagem",
          nota: t("Trust lost in automation."),
        },
        {
          chave: "taxa_de_contorno",
          rotulo: t("Human replies outside the system"),
          valor: taxaDeContorno(company),
          unidade: "razao",
          nota: t("The team replied from their phone, bypassing the tool."),
        },


        {
          chave: "repeticao_pos_passagem",
          rotulo: t("Clients who came back after the handoff"),
          valor: razao(customer.repeticao_pos_passagem, customer.passagens_medidas),
          unidade: "razao",


          nota: `${customer.repeticao_pos_passagem} ${t("of")} ${customer.passagens_medidas} ${t("handoffs where the client spoke again: they had to repeat what they'd already said.")} ${t("Threshold of 0.7 and a 24h window. Whoever's on `visibility_mode='own'` sees only their own conversations.")}`,
        },


        {
          chave: "taxa_de_repergunta",
          rotulo: t("Questions the person had to repeat"),
          valor: taxaDeRepergunta(customer),
          unidade: "razao",
          nota: `${t("Floor:")} ${customer.reperguntas} ${t("of")} ${customer.perguntas_com_resposta}. ${t("Only counts the near-literal repeated question — rephrased in other words, it escapes this metric.")}`,
        },
      ],
    },
    {
      chave: "custo_humano",
      titulo: t("Human cost"),
      eficiencia: {
        chave: "demandas",
        rotulo: t("Closed cases"),
        valor: scope.demandas,
        unidade: "contagem",
        nota: t(SCOPE_PARTIAL),
      },
      danos: [
        {
          chave: "intervencoes_por_demanda",
          rotulo: t("Human interventions per case"),
          valor: company.intervencoes_por_demanda,
          unidade: "media",
        },
        {
          chave: "espera_humana_p50_s",
          rotulo: t("Wait in the human queue (median)"),
          valor: company.espera_humana_p50_s,
          unidade: "segundos",
        },
        {
          chave: "espera_humana_p90_s",
          rotulo: t("Wait in the human queue (p90)"),
          valor: company.espera_humana_p90_s,
          unidade: "segundos",


          nota:
            company.espera_humana_p50_s !== null &&
            company.espera_humana_p50_s === company.espera_humana_p90_s
              ? t("Same as the median: there are too few measured waits in the period for the two to diverge.")
              : t("The p90 is the experience of those who wait longest — the median hides it."),
        },

        // vazamento que a doutrina inteira combate — e vazamento que ninguém vê …
        {
          chave: "demandas_sem_proximo_passo",
          rotulo: t("Open cases with no next step"),
          valor: company.demandas_sem_proximo_passo,
          unidade: "contagem",
          nota: `${t("Of")} ${scope.demandas_abertas} ${t("open right now. Each one is someone waiting with nothing scheduled to happen.")}`,
        },
        {
          chave: "retrabalho",
          rotulo: t("Cases that needed to be escalated"),
          valor: company.retrabalho,
          unidade: "contagem",
        },


        {
          chave: "taxa_de_espera_calada",
          rotulo: `${t("Waits with no response for more than")} ${scope.espera_horas}h`,
          valor: taxaDeEsperaCalada(customer),
          unidade: "razao",
          nota: `${customer.esperas_caladas} ${t("of")} ${customer.esperas_medidas} ${t("client messages. Those who know they'll wait, wait; those who don't, give up.")}`,
        },
      ],
    },
    {
      chave: "contencao",
      titulo: t("Containment"),
      eficiencia: {
        chave: "envios_por_ia",
        rotulo: t("Messages sent by the agent"),
        valor: company.envios_por_ia,
        unidade: "contagem",
      },
      danos: [
        {
          chave: "vetos_por_execucao",
          rotulo: t("Vetoes per execution"),
          valor: vetosPorExecucao(company),
          unidade: "media",
          nota: t("How much the system had to hold itself back before speaking."),
        },

        {
          chave: "envios_por_integracao",
          rotulo: t("Messages sent by integration"),
          valor: company.envios_por_integracao,
          unidade: "contagem",
          nota: t(
            "Sends made by an external system with a server token. Like automation, they don't count toward the agent's number — which is why it drops where there's an integration.",
          ),
        },
        {
          chave: "envios_por_automacao",
          rotulo: t("Messages sent by automation"),
          valor: company.envios_por_automacao,
          unidade: "contagem",
          nota: t(
            "Automation rule, fixed follow-up text, and calendar reminder: it went out on its own and nobody wrote it. It doesn't count toward the agent's number — which is why it drops where there's automation.",
          ),
        },
      ],
    },
  ];
}

/** Formatação para tela. `null` é "—" — nunca "0". */
export function formatarMedida(m: Medida): string {
  if (m.valor === null || !Number.isFinite(m.valor)) return "—";
  switch (m.unidade) {
    case "razao":
      return `${(m.valor * 100).toFixed(1)}%`;
    case "segundos":
      return formatarDuracao(m.valor);
    case "media":
      return m.valor.toFixed(1);
    case "contagem":
      return String(Math.round(m.valor));
  }
}

export function formatarDuracao(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  const restMin = min % 60;
  return restMin === 0 ? `${h}h` : `${h}h ${restMin}min`;
}
