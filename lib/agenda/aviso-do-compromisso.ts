/**
 * O CORPO do aviso de compromisso — o que quem recebe por webhook precisa ler
 * sem fazer uma segunda consulta (#1612).
 */

/** O recorte da linha do compromisso que o corpo carrega. */
export interface RecorteDoCompromisso {
  starts_at?: unknown;
  ends_at?: unknown;
  status?: unknown;
  location_kind?: unknown;
  event_type_id?: unknown;
}

/** O tipo de atendimento, lido de `calendar_event_types`. `null` quando sumiu. */
export interface TipoDoAtendimento {
  slug?: unknown;
  name?: unknown;
}

export interface EntradaDoAviso {
  appointmentId: string;
  contactId: string | null;
  transicao: string;
  /** O fuso da JORNADA — já saía no payload, continua saindo. */
  fuso: string;
  /**
   * O nome que os emissores sempre tiveram em mãos. Vira o fallback de
   * `tipo.nome` quando a linha do tipo não pôde ser lida:
   */
  nomeDoTipo: string;
  compromisso?: RecorteDoCompromisso | null;
  tipo?: TipoDoAtendimento | null;
  leadIds?: string[];
  /**
   * QUEM fez esta mudança, no vocabulário de `created_by_kind` (`user`, `ai`,
   * `system`, `contact`) mais `google`, para a mudança que chegou pela …
   */
  autor?: string | null;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Uma string que é DATA vira como o banco devolveu — sem reformatar. */
const dataISO = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * O corpo do evento — sempre com as MESMAS chaves, mesmo quando a leitura da
 * linha falhou.
 */
export function payloadDoAviso(entrada: EntradaDoAviso): Record<string, unknown> {
  const compromisso = entrada.compromisso ?? null;
  const tipo = entrada.tipo ?? null;

  const leadIds = (entrada.leadIds ?? []).filter((id, i, a) => a.indexOf(id) === i);

  return {
    // ── o que já saía — contrato congelado, não se mexe ──
    appointment_id: entrada.appointmentId,
    contact_id: entrada.contactId,
    event_type_name: entrada.nomeDoTipo,
    time_zone: entrada.fuso,
    transicao: entrada.transicao,
    // ── o que faltava (#1612) ──
    inicio: dataISO(compromisso?.starts_at),
    fim: dataISO(compromisso?.ends_at),
    // `situacao` é a COLUNA, `transicao` é o CAMINHO: um compromisso remarcado
    // transiciona para `rescheduled` e continua `confirmed` na linha.
    situacao: texto(compromisso?.status),
    tipo: {
      slug: texto(tipo?.slug),
      // O nome do TIPO é o que a condição da regra já usa; o fallback é o que
      // o emissor tinha em mãos — nunca `null` quando o nome era conhecido.
      nome: texto(tipo?.name) ?? entrada.nomeDoTipo,
    },
    // Só o TIPO do local: a descrição e o link não moram no event_log (ver o
    // cabeçalho) — o `call_webhook` os acrescenta da linha atual.
    local: { tipo: texto(compromisso?.location_kind) },
    lead_ids: leadIds,
    autor: texto(entrada.autor),
  };
}
