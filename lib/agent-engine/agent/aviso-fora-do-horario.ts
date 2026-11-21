/** AVISO DE FORA DO HORÁRIO DE ATENDIMENTO — issue #1926. */
import type { Queryable } from '../queue/queue';
import { decidePacing } from '../pacing/engine';
import {
  inicioDoPeriodoFechado,
  msAteAJanelaAbrir,
  type JanelaDeAtendimento,
} from './janela-de-atendimento';

/** Marcador gravado em `messages.metadata` — é o que a consulta de dedupe lê. */
export const MARCA_DO_AVISO = 'aviso_fora_do_horario';

/** Teto do texto configurado: jsonb é livre, balão de 40KB não é. */
export const TAMANHO_MAXIMO_DO_TEXTO = 1000;

export interface ContatoDoAviso {
  isBlocked: boolean;
  forceHuman: boolean;
  isAnonymized: boolean;
  phoneNumber: string | null;
}

export type DecisaoDoAviso =
  | { enviar: true; texto: string }
  | { enviar: false; motivo: string };

/** A chave de hoje do texto do aviso (spec da tela: TriggerEditor). */
export const CHAVE_DO_TEXTO_DO_AVISO = 'notice';

/**
 * A chave OPCIONAL do texto de FERIADO NACIONAL (#3877, pedido 3). Mesma
 * família, mesmo teto, mesma leitura:
 */
export const CHAVE_DO_TEXTO_DO_FERIADO = 'notice_feriado';

/** Uma chave de texto de `trigger_config.filters.business_hours`. */
function lerTextoDoAviso(triggerConfig: unknown, chave: string): string | null {
  if (typeof triggerConfig !== 'object' || triggerConfig === null) return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (typeof filters !== 'object' || filters === null) return null;
  const bh = (filters as { business_hours?: unknown }).business_hours;
  if (typeof bh !== 'object' || bh === null) return null;
  const aviso = (bh as Record<string, unknown>)[chave];
  if (typeof aviso !== 'string') return null;
  const texto = aviso.trim();
  if (texto === '') return null;
  return texto.slice(0, TAMANHO_MAXIMO_DO_TEXTO);
}

/** O texto do aviso de fora do horário (`business_hours.notice`). */
export function lerTextoDoAvisoForaDoHorario(triggerConfig: unknown): string | null {
  return lerTextoDoAviso(triggerConfig, CHAVE_DO_TEXTO_DO_AVISO);
}

/** O texto do aviso de FERIADO NACIONAL (`business_hours.notice_feriado`). */
export function lerTextoDoAvisoDeFeriadoForaDoHorario(triggerConfig: unknown): string | null {
  return lerTextoDoAviso(triggerConfig, CHAVE_DO_TEXTO_DO_FERIADO);
}

/** Texto configurado que vale como aviso: string com conteúdo depois do trim. */
function temTexto(texto: string | null | undefined): texto is string {
  return typeof texto === 'string' && texto.trim() !== '';
}

/**
 * O texto que sai HOJE: o de feriado quando existe E hoje é feriado nacional,
 * senão o `notice` — sem reescrever, sem completar, sem inventar.
 */
export function textoDoAvisoHoje(input: {
  texto: string | null;
  textoDeFeriado?: string | null;
  ehFeriadoNacional?: boolean;
}): string | null {
  if (input.ehFeriadoNacional === true && temTexto(input.textoDeFeriado)) {
    return input.textoDeFeriado;
  }
  return input.texto;
}

/**
 * A identidade do aviso: MESMA chave dentro de um período fechado, chave nova
 * quando a janela abre e fecha de novo.
 */
export function chaveDoAviso(contactId: string, periodoInicio: Date): string {
  return `aviso-fora-do-horario:${contactId}:${periodoInicio.toISOString()}`;
}

export interface PerguntaDeAviso {
  janela: JanelaDeAtendimento | null;
  agora: Date;
  /** `filters.business_hours.notice` — o texto de sempre. */
  texto: string | null;
  /**
   * `filters.business_hours.notice_feriado` (#3877) — opcional. Ausente ⇒ o
   * feriado usa `texto`, byte a byte.
   */
  textoDeFeriado?: string | null;
  /**
   * Hoje é feriado nacional NA ORGANIZAÇÃO (fuso + país)? É um FATO injetado,
   * nunca um relógio lido aqui:
   */
  ehFeriadoNacional?: boolean;
}

/**
 * As três condições que dispensam banco, rede e pacing — na ordem em que se
 * dispensam.
 */
export function preCheckDoAviso(input: PerguntaDeAviso): DecisaoDoAviso | null {
  // Sem janela declarada o turno nem entra neste ramo — mas a pergunta é do
  // aviso, então ela responde: sem janela não há "fora dela".
  if (input.janela === null) return { enviar: false, motivo: 'sem_janela' };
  // Dentro da janela não há aviso: a IA vai responder agora — SALVO no feriado
  // nacional, em que o dia inteiro está fechado mesmo que a janela semanal …
  if (msAteAJanelaAbrir(input.janela, input.agora) === null && input.ehFeriadoNacional !== true)
    return { enviar: false, motivo: 'dentro_da_janela' };
  // Sem texto configurado não há o que dizer, e inventar é proibido. Ter SÓ o
  // texto de feriado é configuração suficiente: fora do feriado ele não sai.
  if (!temTexto(input.texto) && !temTexto(input.textoDeFeriado))
    return { enviar: false, motivo: 'sem_configuracao' };
  return null;
}

export interface DecisaoCompleta extends PerguntaDeAviso {
  contato: ContatoDoAviso | null;
  ehNumeroInterno: boolean;
  jaAvisado: boolean;
}

/**
 * A REGRA completa, pura: recebe os fatos (relógio, janela, texto, contato,
 * dedupe) e diz enviar/não enviar com o motivo em pt-br.
 */
export function decideAvisoForaDoHorario(input: DecisaoCompleta): DecisaoDoAviso {
  const preco = preCheckDoAviso(input);
  if (preco) return preco;

  const { contato } = input;
  if (contato === null) return { enviar: false, motivo: 'contato_inexistente' };
  // Opt-out/força-humano: irrevogável, primeira linha (regra dura nº 2).
  if (contato.isBlocked || contato.forceHuman)
    return { enviar: false, motivo: 'opt_out' };
  // LGPD: titular anonimizado não recebe mensagem nenhuma.
  if (contato.isAnonymized) return { enviar: false, motivo: 'titular_anonimizado' };
  // Número da própria organização: laço robô-com-robô (mesma régua do aviso de
  // caso, `destinoEhDaPropriaOrganizacao`).
  if (input.ehNumeroInterno) return { enviar: false, motivo: 'numero_interno' };
  // UMA vez por contato por período fechado.
  if (input.jaAvisado) return { enviar: false, motivo: 'ja_avisado_no_periodo' };

  // O texto de HOJE: o de feriado quando existe e hoje é feriado, senão o
  // `notice`. Só o `notice_feriado` configurado não vaza em dia útil.
  const texto = textoDoAvisoHoje(input);
  if (texto === null) return { enviar: false, motivo: 'sem_configuracao' };
  return { enviar: true, texto };
}

export interface PortasDoAviso {
  /** Flags do contato lidas DIRETO da fonte (`contacts`), nunca de cache. */
  leContato(organizationId: string, contactId: string): Promise<ContatoDoAviso | null>;
  /** O telefone do contato é um número de conexão ATIVA desta organização? */
  ehNumeroInterno(organizationId: string, phoneNumber: string): Promise<boolean>;
  /** Já existe a linha com esta chave de aviso para ESTE contato? */
  jaAvisado(organizationId: string, contactId: string, chave: string): Promise<boolean>;
  /**
   * Hoje é feriado nacional NA ORGANIZAÇÃO? (#3877) Fuso e país vêm de
   * `organizations`, e a régua é `lerFeriadoDoTurno` — a mesma do prompt.
   */
  ehFeriadoNacionalHoje?(organizationId: string, agora: Date): Promise<boolean>;
  pacing: {
    decide(
      organizationId: string,
      channelSessionId: string,
      agora: Date,
    ): Promise<{ liberado: boolean; motivo?: string }>;
    /** Conta o aviso no `pacing_ledger` — gastou uma mensagem do número. */
    registraEnvio(organizationId: string, channelSessionId: string, quando: Date): Promise<void>;
  };
  envia(entrada: {
    organizationId: string;
    conversationId: string;
    chave: string;
    body: string;
  }): Promise<void>;
}

export interface EntradaDoAviso {
  organizationId: string;
  conversationId: string;
  contactId: string;
  channelSessionId: string;
  texto: string | null;
  /** `notice_feriado` — opcional; ausente = aviso de hoje, byte a byte. */
  textoDeFeriado?: string | null;
  janela: JanelaDeAtendimento | null;
  agora: Date;
  /**
   * O fato do dia JÁ decidido por quem chama. O turno passa quando a opção
   * "não atender em feriado nacional" está ligada:
   */
  ehFeriadoNacional?: boolean;
}

/**
 * O FATO do dia, lido pela porta (#3877). `false` quando não há porta, quando a
 * leitura falha ou quando o país não é o Brasil — falha ABERTA:
 */
async function perguntaSeHojeEhFeriado(
  deps: PortasDoAviso,
  entrada: EntradaDoAviso,
): Promise<boolean> {
  if (!deps.ehFeriadoNacionalHoje) return false;
  try {
    return (await deps.ehFeriadoNacionalHoje(entrada.organizationId, entrada.agora)) === true;
  } catch {
    return false;
  }
}

/**
 * Orquestra: fato do dia → regra barata → fatos do banco → regra completa →
 * pacing → envio → contabilidade.
 */
export async function enviaAvisoForaDoHorario(
  deps: PortasDoAviso,
  entrada: EntradaDoAviso,
): Promise<DecisaoDoAviso> {
  // 1. Sem NENHUM dos dois textos não há aviso: as perguntas baratas respondem
  // sem nenhuma ida ao banco.
  if (!temTexto(entrada.texto) && !temTexto(entrada.textoDeFeriado)) {
    const semTexto = preCheckDoAviso({ ...entrada, ehFeriadoNacional: false });
    if (semTexto) return semTexto;
  }

  // 2. HOJE É FERIADO NACIONAL? (#3877) Uma leitura de configuração (país +
  // fuso), só quando existe aviso configurado.
  const ehFeriadoNacional =
    entrada.ehFeriadoNacional ?? (await perguntaSeHojeEhFeriado(deps, entrada));

  // 3. As perguntas baratas, agora com o fato do dia.
  const preco = preCheckDoAviso({ ...entrada, ehFeriadoNacional });
  if (preco) return preco;

  // 4. O PERÍODO FECHADO vigente: sem régua não dá para prometer "só uma vez".
  const janela = entrada.janela as JanelaDeAtendimento;
  const periodoInicio = inicioDoPeriodoFechado(janela, entrada.agora);
  if (periodoInicio === null) return { enviar: false, motivo: 'sem_periodo' };
  const chave = chaveDoAviso(entrada.contactId, periodoInicio);

  // 5. Os fatos do banco, na ordem do mais barato ao mais caro.
  const contato = await deps.leContato(entrada.organizationId, entrada.contactId);
  const ehNumeroInterno =
    contato?.phoneNumber != null && contato.phoneNumber !== ''
      ? await deps.ehNumeroInterno(entrada.organizationId, contato.phoneNumber)
      : false;
  const jaAvisado = await deps.jaAvisado(entrada.organizationId, entrada.contactId, chave);

  // 6. A regra completa.
  const decisao = decideAvisoForaDoHorario({
    janela,
    agora: entrada.agora,
    texto: entrada.texto,
    textoDeFeriado: entrada.textoDeFeriado ?? null,
    ehFeriadoNacional,
    contato,
    ehNumeroInterno,
    jaAvisado,
  });
  if (!decisao.enviar) return decisao;

  // 7. Pacing — resposta (não disparo), com warm-up, cap diário e throttle.
  const pacing = await deps.pacing.decide(
    entrada.organizationId,
    entrada.channelSessionId,
    entrada.agora,
  );
  if (!pacing.liberado)
    return { enviar: false, motivo: `pacing:${pacing.motivo ?? 'vetado'}` };

  // 8. O envio. Quem falhar aqui NÃO grava dedupe: o próximo contato do mesmo
  // período tenta de novo (e, se a linha já tiver sido inserida, o dedupe …
  await deps.envia({
    organizationId: entrada.organizationId,
    conversationId: entrada.conversationId,
    chave,
    body: decisao.texto,
  });

  // 9. Depois do envio, em seu PRÓPRIA try/catch: derrubar aqui reprocessaria o
  //    aviso e o contato receberia duas vezes.
  try {
    await deps.pacing.registraEnvio(
      entrada.organizationId,
      entrada.channelSessionId,
      entrada.agora,
    );
  } catch {
    // O envio já aconteceu; a perda é a contabilidade, não a mensagem.
  }

  return decisao;
}

// Portas de produção — import DINÂMICO de propósito (ver cabeçalho).

type LogDoAviso = { warn(mensagem: string, meta?: unknown): void };

/** As portas reais sobre o `pg.Pool` da sessão e o client do app. */
export function portasDeProducao(
  db: Queryable,
  supabase: unknown,
  log?: LogDoAviso,
): PortasDoAviso {
  return {
    async leContato(organizationId, contactId) {
      const sql = (colunas: string) =>
        `select ${colunas} from contacts where organization_id = $1 and id = $2`;
      let rows: Array<Record<string, unknown>>;
      try {
        const res = await db.query<Record<string, unknown>>(
          sql('is_blocked, force_human, is_anonymized, phone_number'),
          [organizationId, contactId],
        );
        rows = res.rows;
      } catch {
        // Clone sem uma das colunas novas: falha ABERTA, mas não em mordaça —
        // sem coluna, a leitura é a mais conservadora (não bloqueado) só para …
        const res = await db.query<Record<string, unknown>>(
          sql('is_blocked, false as force_human, false as is_anonymized, phone_number'),
          [organizationId, contactId],
        );
        rows = res.rows;
      }
      const row = rows[0];
      if (!row) return null;
      return {
        isBlocked: Boolean(row.is_blocked),
        forceHuman: Boolean(row.force_human),
        isAnonymized: Boolean(row.is_anonymized),
        phoneNumber: typeof row.phone_number === 'string' ? row.phone_number : null,
      };
    },

    async ehNumeroInterno(organizationId, phoneNumber) {
      const { phoneLookupVariants } = await import('@/lib/channels/phone-variants');
      const variantes = phoneLookupVariants(phoneNumber)
        .map((v) => v.replace(/\D/g, ''))
        .filter((v) => v !== '');
      if (variantes.length === 0) return false;
      // Só conexão ATIVA: arquivada não envia nem recebe, então não fecha laço.
      const { rows } = await db.query<{ phone_number: string | null }>(
        `select phone_number from channel_sessions
          where organization_id = $1 and archived_at is null and phone_number is not null`,
        [organizationId],
      );
      return rows.some(
        (linha) =>
          linha.phone_number !== null &&
          variantes.includes(linha.phone_number.replace(/\D/g, '')),
      );
    },

    /**
     * Fuso + país da organização, e a régua única do feriado
     * (`lerFeriadoDoTurno` → `isHolidayBR`).
     */
    async ehFeriadoNacionalHoje(organizationId, agora) {
      try {
        const [{ fusoDaOrganizacao }, { lerFeriadoDoTurno }] = await Promise.all([
          import('./fuso-da-org'),
          import('./feriado-nacional'),
        ]);
        const fuso = await fusoDaOrganizacao(db, organizationId);
        const feriado = await lerFeriadoDoTurno(db, organizationId, agora, fuso);
        return feriado?.hoje === true;
      } catch (err) {
        log?.warn('[aviso-fora-do-horario] feriado nacional indisponível — aviso segue pela janela semanal', {
          organization_id: organizationId,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        });
        return false;
      }
    },

    async jaAvisado(organizationId, contactId, chave) {
      const { rows } = await db.query<{ id: string }>(
        `select id from messages
          where organization_id = $1 and contact_id = $2
            and metadata->>'idempotency_key' = $3
          limit 1`,
        [organizationId, contactId, chave],
      );
      return rows.length > 0;
    },

    pacing: {
      async decide(organizationId, channelSessionId, agora) {
        try {
          const [{ loadChannelKnobs, loadPacingState }, { capabilitiesOf }] =
            await Promise.all([
              import('../pacing/store'),
              import('@/lib/channels/capabilities'),
            ]);
          const cfg = await loadChannelKnobs(db, organizationId, channelSessionId);
          const { rows: sessao } = await db.query<{ provider: string | null }>(
            'select provider from channel_sessions where organization_id = $1 and id = $2',
            [organizationId, channelSessionId],
          );
          // Provider fora da matriz → `capabilitiesOf` lança → catch abaixo,
          // fechado: o conservador é contar com risco de banimento.
          const provider = sessao[0]?.provider ?? null;
          const banRisk = provider
            ? capabilitiesOf(provider as never).banRisk
            : true;
          const state = await loadPacingState(db, organizationId, channelSessionId, {
            now: agora,
            timezone: cfg.knobs.timezone,
            numberActivatedAt: cfg.numberActivatedAt,
          });
          const dailyLimit = await db.query<{ daily_message_limit: number | null }>(
            'select daily_message_limit from channel_sessions where organization_id = $1 and id = $2',
            [organizationId, channelSessionId],
          );
          const decision = decidePacing({
            now: agora,
            knobs: cfg.knobs,
            state,
            crmDailyLimit: dailyLimit.rows[0]?.daily_message_limit ?? null,
            banRisk,
            // RESPOSTA: é o contato que escreveu primeiro. O aviso não é
            // disparo ativo, e a janela `resposta*` é a que protege a resposta.
            resposta: true,
          });
          return decision.allow
            ? { liberado: true }
            : { liberado: false, motivo: decision.code };
        } catch (err) {
          // Sem ritmo conhecido não há envio: o anti-ban vale mais que o aviso.
          log?.warn('[aviso-fora-do-horario] pacing indisponível — aviso não enviado', {
            organization_id: organizationId,
            error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
          });
          return { liberado: false, motivo: 'pacing_indisponivel' };
        }
      },

      async registraEnvio(organizationId, channelSessionId, quando) {
        const { recordSend } = await import('../pacing/store');
        // RESPOSTA, como a decisão acima: não gasta o teto de prospecção do dia.
        await recordSend(db, organizationId, channelSessionId, quando, { resposta: true });
      },
    },

    async envia({ organizationId, conversationId, chave, body }) {
      const { sendMessageHandler } = await import('@/app/api/v1/messages/_handler');
      await sendMessageHandler(
        supabase as never,
        {
          organization_id: organizationId,
          // Autoria AUTOMAÇÃO (não IA): ninguém escreveu este texto, uma regra
          // da organização mandou — é o vocabulário de `messages.sent_via`.
          actor: { type: 'webhook_source', id: 'agent-engine' },
          requestId: chave,
        },
        {
          conversation_id: conversationId,
          type: 'text',
          body,
          metadata: {
            idempotency_key: chave,
            [MARCA_DO_AVISO]: true,
          },
        },
      );
    },
  };
}
