/** A SÉRIE TEMPORAL DE GANHOS (issue #3024, fatia 1) — a conta, sem banco. */
import { partesNoFuso } from "@/lib/agenda/fuso";


/** O recorte de tempo pedido pela tela: dia, semana ISO (segunda) ou mês. */
export type Granularidade = "dia" | "semana" | "mes";

/** A lista fechada — a rota valida por ela e a tela monta o seletor com ela. */
export const GRANULARIDADES: readonly Granularidade[] = ["dia", "semana", "mes"] as const;

/** Só o que a conta precisa do negócio ganho: quando ele fechou. */
export interface FechamentoDeGanho {
  /** O `crm_leads.closed_at` como a rota lê; `null` quando não veio. */
  closed_at: string | null;
}

/** A janela em ISO, semiaberta em `to` — a mesma das rotas irmãs de métricas. */
export interface Janela {
  from: string;
  to: string;
}

/** Um ponto da linha de tempo. */
export interface BaldeDeGanhos {
  /**
   * A chave do balde, estável e ordenável: `AAAA-MM-DD` para dia e para semana
   * (a SEGUNDA que abre a semana) e `AAAA-MM` para mês.
   */
  balde: string;
  /** Quantos negócios foram ganhos no balde — `0` quando não houve nenhum. */
  ganhos: number;
}

/**
 * Valida o que veio da query (`?granularidade=`), do tipo `unknown`, sem
 * confiar no `as`.
 */
export function granularidadeValida(valor: unknown): valor is Granularidade {
  return valor === "dia" || valor === "semana" || valor === "mes";
}

/**
 * A data de parede do instante no fuso, como meia-noite UTC daquele dia do
 * calendário local. Daqui em diante a conta é só de calendário:
 */
function diaDoCalendario(instante: Date, fuso: string): Date {
  const p = partesNoFuso(instante, fuso);
  return new Date(Date.UTC(p.ano, p.mes - 1, p.dia));
}

/** O dia de calendário que ABRE o balde a que `d` (já local) pertence. */
function truncar(d: Date, granularidade: Granularidade): Date {
  const ano = d.getUTCFullYear();
  const mes = d.getUTCMonth();
  const dia = d.getUTCDate();
  if (granularidade === "mes") return new Date(Date.UTC(ano, mes, 1));
  if (granularidade === "dia") return new Date(Date.UTC(ano, mes, dia));
  // Semana ISO: começa na segunda-feira (0 = segunda … 6 = domingo).
  const desdeSegunda = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(ano, mes, dia - desdeSegunda));
}

/** O balde seguinte — um dia, sete dias ou um mês depois, no calendário. */
function avancar(inicio: Date, granularidade: Granularidade): Date {
  const ano = inicio.getUTCFullYear();
  const mes = inicio.getUTCMonth();
  const dia = inicio.getUTCDate();
  if (granularidade === "mes") return new Date(Date.UTC(ano, mes + 1, 1));
  if (granularidade === "dia") return new Date(Date.UTC(ano, mes, dia + 1));
  return new Date(Date.UTC(ano, mes, dia + 7));
}

/** A chave textual de um balde — mês sem o dia, os outros com a data ISO. */
function chaveDoBalde(inicio: Date, granularidade: Granularidade): string {
  const iso = inicio.toISOString().slice(0, 10);
  return granularidade === "mes" ? iso.slice(0, 7) : iso;
}

/** A série: TODOS os baldes que a janela cobre, com a contagem de cada um. */
export function agregarGanhos(
  ganhos: readonly FechamentoDeGanho[] | null | undefined,
  janela: Janela,
  granularidade: string,
  fuso: string,
): BaldeDeGanhos[] {
  if (!granularidadeValida(granularidade)) {
    throw new Error(`Invalid granularity: ${String(granularidade)}`);
  }

  const inicio = new Date(janela.from);
  const fim = new Date(janela.to);
  if (!Number.isFinite(inicio.getTime()) || !Number.isFinite(fim.getTime())) return [];
  if (inicio.getTime() >= fim.getTime()) return [];

  // Os baldes da janela, na ordem do tempo, e o índice de cada chave para o
  // segundo passo não varrer a lista de novo.
  const baldes: BaldeDeGanhos[] = [];
  const indicePorChave = new Map<string, number>();
  // O último balde é o do último instante DENTRO da janela (`to` é aberto).
  let cursor = truncar(diaDoCalendario(inicio, fuso), granularidade);
  const ultimo = truncar(diaDoCalendario(new Date(fim.getTime() - 1), fuso), granularidade);
  while (cursor.getTime() <= ultimo.getTime()) {
    const chave = chaveDoBalde(cursor, granularidade);
    indicePorChave.set(chave, baldes.length);
    baldes.push({ balde: chave, ganhos: 0 });
    cursor = avancar(cursor, granularidade);
  }

  for (const ganho of ganhos ?? []) {
    if (!ganho || typeof ganho.closed_at !== "string") continue;
    const quando = new Date(ganho.closed_at);
    const instante = quando.getTime();
    if (!Number.isFinite(instante)) continue;
    if (instante < inicio.getTime() || instante >= fim.getTime()) continue;
    const indice = indicePorChave.get(
      chaveDoBalde(truncar(diaDoCalendario(quando, fuso), granularidade), granularidade),
    );
    if (indice === undefined) continue;
    const balde = baldes[indice];
    if (balde) balde.ganhos += 1;
  }

  return baldes;
}

/** O total da janela: a SOMA dos baldes, e só. */
export function totalDeGanhos(baldes: readonly BaldeDeGanhos[]): number {
  return baldes.reduce((acc, b) => acc + b.ganhos, 0);
}
