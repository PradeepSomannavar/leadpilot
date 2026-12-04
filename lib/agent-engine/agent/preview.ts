import { comercialExigeHumano } from '@/lib/escalacao/assunto-comercial';
/** Preview is an execution policy of the real turn, never a simulated queue job. */
import type pg from 'pg';
import { hasOpenCaseForContact, openHumanCaseInputSchema } from './human-cases';
import type { ToolSet } from '../edge/llm/run-model-call';
import type { LeadContext, LeadContextResult } from '../edge/crm/get-lead-context';
import type { PublishedAgentConfig } from './agent-config';
import type { LeadCheckpointRow } from './inbound-turn';
import type { FerramentaNoTraco } from './traco-do-turno';
import { ferramentasDeAgendaDoAgente, temFerramentaDeAgenda } from './inbound-turn';
import {
  BEFORE_SEND_GATES,
  evaluateBeforeSend,
  factualClaimGate,
  type Gate,
  type GateContext,
  type GateTraceEntry,
  loadChannelProvider,
  pacingGate,
} from '../guardrails/before-send';
import type { ConferenciaDeFato } from '../guardrails/factual-claim';
import { loadChannelKnobs, loadPacingState } from '../pacing/store';
import { PACING_DEFAULTS } from '../pacing/defaults';
import { SPINNING_DEFAULTS } from '../spinning/defaults';
import { loadRecentCopies, loadSpinningKnobs } from '../spinning/store';
import { loadPromiseTable } from '../guardrails/promise/table';
import { camadaLigada, lerCamadasDaOrg } from '../guardrails/camadas-da-org';
import { loadDisclosureTemplate, countPriorAcceptedSends } from '../guardrails/disclosure/template';
import { DEFAULT_CHANNEL_PROVIDER } from '@/lib/channels/capabilities';
import { getToolByName } from '@/lib/mcp/tools';
import { ehLeituraRemota } from '@/lib/mcp/servidor-externo/leitura-remota';
import type { Logger } from '../obs/logger';
import type { Citation } from '@/lib/ai/citations/types';
import type { FotosPreparadas, MidiaPreparada } from './fotos-do-produto';
import type { AnexoDeMaterial, MaterialPreparado } from './materiais-da-empresa';
import { formatoDeImagemPorUrl } from './imagem-por-url';
import { countPayloadTokens } from '@/lib/ai/estimativa-de-tokens';
import { renderNotesIndexBlock } from './lead-notes';

export interface TurnPreview {
  kind: 'sandbox' | 'assisted';
  organizationId: string;
  runId: string;
  agent: PublishedAgentConfig;
  context: Extract<LeadContextResult, { ok: true }>;
  previous?: LeadCheckpointRow | null;

  notes?: Array<{ id: string; headline: string; body: string }>;
  feedback?: string;
  /** Null means a scenario, never a synthetic identifier passed to SQL. */
  contactId: string | null;
  channelId: string | null;

  tags?: string[];
  gateContext?: GateContext;
  result: PreviewResult;
}

export interface MaterialPreparadoNoTeste {
  materialId: string;

  nome: string | null;
  anexo: AnexoDeMaterial | null;
  falha?: { code: string; message: string };
}

export interface PreviewResult {
  checkpoint?: unknown;
  candidates: Array<{ body: string; citations: Citation[]; trace: GateTraceEntry[] }>;
  proposals: Array<{ tool: string; arguments: unknown }>;

  ferramentas?: FerramentaNoTraco[];
  impediments: Array<{ code: string; message: string }>;

  warnings: Array<{ code: string; message: string }>;
  restrictions: string[];

  midia: MidiaPreparada[];

  materiais: MaterialPreparadoNoTeste[];
}

// ponytail: teto fixo, ~16x o maior caso medido (872 caracteres); vira knob se algum dono pedir
export const PREVIEW_NOTES_INLINE_MAX_TOKENS = 4_000;

export function blocoDeNotasDaPrevia(
  notes: NonNullable<TurnPreview['notes']>,
  indexBudget: number,
): { bloco: string; inline: boolean } {
  const inline = notes.map((n) => n.headline + ': ' + n.body).join('\n');
  if (countPayloadTokens(inline) <= PREVIEW_NOTES_INLINE_MAX_TOKENS) return { bloco: inline, inline: true };
  return { bloco: renderNotesIndexBlock(notes, indexBudget), inline: false };
}


export function lerNotaDaPrevia(
  notes: NonNullable<TurnPreview['notes']>,
  inline: boolean,

  args: unknown,
):
  | { ok: true; notes: Array<{ headline: string; body: string }> }
  | { ok: true; note_id: string; body: string }
  | { ok: false; error: { code: 'note_not_found'; message: string } } {
  if (inline) return { ok: true, notes: notes.map(({ headline, body }) => ({ headline, body })) };
  const noteId = args && typeof args === 'object' && 'note_id' in args ? args.note_id : undefined;
  const id = typeof noteId === 'string' ? noteId.trim() : '';
  const note = notes.find((n) => n.id === id);
  return note
    ? { ok: true, note_id: note.id, body: note.body }
    : {
        ok: false,
        error: {
          code: 'note_not_found',
          message: 'there\'s no note with that id in this lead\'s memory — check the id in the memory index.',
        },
      };
}

export function newPreviewResult(): PreviewResult {
  return {
    candidates: [],
    proposals: [],
    impediments: [],
    warnings: [],
    midia: [],
    materiais: [],
    restrictions: [
      'preview_no_client_effects',
      'writes_require_separate_authorization',
      'send_revalidates_live_state',
    ],
  };
}

export async function previewGateContext(
  db: pg.Pool,
  p: TurnPreview,
  log: Logger,
  now: Date,
): Promise<GateContext> {
  if (p.gateContext) return { ...p.gateContext, now };
  const org = p.organizationId,
    channel = p.channelId;
  const cfg = channel
    ? await loadChannelKnobs(db, org, channel, log)
    : { knobs: PACING_DEFAULTS, numberActivatedAt: null };
  const spinning = channel ? await loadSpinningKnobs(db, org, channel, log) : SPINNING_DEFAULTS;
  const promise = await loadPromiseTable(db, org),
    disclosure = await loadDisclosureTemplate(db, org);
  const first = p.contactId ? (await countPriorAcceptedSends(db, org, p.contactId)) === 0 : true;
  let lastInbound: Date | null = null;
  if (p.contactId && channel) {
    const { rows } = await db.query<{ last_inbound_at: Date | null }>(
      'select last_inbound_at from conversations where organization_id=$1 and id=$2 and contact_id=$3 and channel_session_id=$4',
      [org, p.context.context.conversation_id, p.contactId, channel],
    );
    lastInbound = rows[0]?.last_inbound_at ?? null;
  } else {
    const last = p.context.context.messages.filter((m) => m.direction === 'inbound').at(-1);
    lastInbound = last ? new Date(last.sent_at) : null;
    p.result.restrictions.push('contact_state_is_scenario');
  }
  return {
    now,
    body: '',
    optedOut: p.context.context.contact.is_blocked,
    provider: channel ? await loadChannelProvider(db, org, channel) : DEFAULT_CHANNEL_PROVIDER,
    messagingWindow: { lastInboundAt: lastInbound },
    pacing: {
      knobs: cfg.knobs,


      resposta: true,
      state: channel
        ? await loadPacingState(db, org, channel, {
            now,
            timezone: cfg.knobs.timezone,
            numberActivatedAt: cfg.numberActivatedAt,
          })
        : { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: {
      knobs: spinning,
      window: channel ? await loadRecentCopies(db, org, channel, spinning.windowSize) : [],
    },
    promise: { table: promise?.table ?? null },
    semanticPromise: null,
    disclosure: { template: disclosure?.body ?? null, isFirstOutbound: first, mode: 'inject' },
    lgpd: { ...p.context.lgpd, isFirstOutbound: first },
    casesEnabled: p.agent.casesEnabled,
    hasOpenCase:
      p.contactId && p.agent.casesEnabled
        ? await hasOpenCaseForContact(db, org, p.context.context.conversation_id!)
        : false,
    openedCaseThisTurn: false,
    humanPromiseExtraTargets: p.agent.handoffKeywords,


    agenda: {
      active: temFerramentaDeAgenda(p.agent.toolIds),
      ferramentas: ferramentasDeAgendaDoAgente(p.agent.toolIds),
      toolCalledThisTurn: false,
    },
    internalVocabularyEnforced: true,

    clinicalClaimEnforced: camadaLigada((await lerCamadasDaOrg(db, org)).afirmacao_clinica, false),
    commercialRestrictionEnforced: await comercialExigeHumano(db, org),
  };
}
export const SCENARIO_READS = new Set([
  'crm_list_pipelines',
  'crm_list_stages',
  'crm_list_event_types',
  'crm_find_free_slots',
  'crm_describe_external_data',
  'crm_query_external_data',

  'crm_search_products',
  'crm_search_knowledge',
]);

function gatesOfSandbox(notices: Array<{ code: string; message: string }>): readonly Gate[] {
  return BEFORE_SEND_GATES.map((gate) =>
    gate.name !== pacingGate.name && gate.name !== factualClaimGate.name
      ? gate
      : {
          name: gate.name,
          evaluate: (ctx: GateContext) => {
            const verdict = gate.evaluate(ctx);
            if (verdict.pass) return verdict;
            notices.push({
              code: verdict.code,
              message:
                `In production this reply wouldn't go out now (${verdict.reason}). The test shows the reply anyway; no message was sent.`,
            });
            return { pass: true, skipped: 'sandbox_send_embargo' as const };
          },
        },
  );
}

async function prepareMediaInDryRun(
  prepare: ((codeLocal: string) => Promise<FotosPreparadas>) | undefined,
  codeLocal2: string,
): Promise<MidiaPreparada> {
  const withoutProduct = (falha: { code: string; message: string }): MidiaPreparada => ({
    codigo: codeLocal2,
    produtoResolvido: false,
    fotosCadastradas: 0,
    fotosPreparadas: 0,
    anexos: [],
    falha,
  });
  if (!prepare)
    return withoutProduct({
      code: 'midia_nao_preparada',
      message:
        "This reply's media wasn't prepared in the test — there's no way to say the photos would go out in the real sending. Fix the preparation and run the test again.",
    });
  const preparadas = await prepare(codeLocal2);
  if (!preparadas.ok) return withoutProduct({ code: preparadas.code, message: preparadas.message });
  const registro: MidiaPreparada = {
    codigo: codeLocal2,
    produtoResolvido: true,
    fotosCadastradas: preparadas.tinha,
    fotosPreparadas: preparadas.fotos.length,
    anexos: [...preparadas.fotos],
  };
  const missing = preparadas.tinha - preparadas.fotos.length;
  if (missing > 0)
    registro.falha = {
      code: 'midia_nao_preparada',
      message:
        `${missing} photo(s) of product ${JSON.stringify(codeLocal2)} couldn't be prepared in the test. In production the text would go out without them; here the test fails on purpose, so the problem doesn't only show up in real conversations.`,
    };
  return registro;
}
/** Unknown tools fail closed. A write proposal never calls its original execute. */
export function applyPreviewPolicy(
  tools: ToolSet,
  p: TurnPreview,
  ctx: GateContext,
  citations: () => Citation[],
  semanticClassifier?: (body: string) => Promise<NonNullable<GateContext['semanticPromise']>>,
  liveContext?: () => Partial<GateContext>,
  /**
   * #2490 — a `prepararFotosDoProduto` do caminho de produção, injetada pelo
   * turno que tem banco e Storage. Sem ela o `produto_codigo` NÃO passa:
   */
  prepareMedia?: (codeLocal3: string) => Promise<FotosPreparadas>,

  conferirAfirmacoes?: (candidata: string) => Promise<ConferenciaDeFato>,

  imageSeenInTurn?: (url: string) => boolean,

  prepareMaterial?: (materialId: string) => Promise<MaterialPreparado>,
): ToolSet {

  let caseHumanSimulatedThisTurn = false;
  return Object.fromEntries(
    Object.entries(tools).map(([name, definition]) => {
      const nativeRead = [
        'get_lead_context',
        'get_lead_note',
        'search_knowledge',


        'ler_documento',
        'read_skill_reference',
      ].includes(name);
      const catalog = getToolByName(name);
      if (
        nativeRead ||
        (catalog?.category === 'read' && (p.contactId !== null || SCENARIO_READS.has(name))) ||


        (!catalog && ehLeituraRemota(definition))
      )
        return [name, definition];
      return [
        name,
        {
          ...definition,
          execute: async (args: unknown) => {
            if (name === 'send_message') {
              const body =
                args && typeof args === 'object' && 'body' in args && typeof args.body === 'string'
                  ? args.body
                  : '';


              const requestedPhotoOfCatalog =
                args &&
                typeof args === 'object' &&
                'produto_codigo' in args &&
                typeof args.produto_codigo === 'string' &&
                args.produto_codigo.trim() !== '';
              const requestedImageByUrl =
                args && typeof args === 'object' && 'imagem_url' in args && typeof args.imagem_url === 'string'
                  ? args.imagem_url.trim() !== ''
                  : false;
              if (requestedPhotoOfCatalog && requestedImageByUrl) {
                const message =
                  'Use imagem_url OR produto_codigo, not both in the same message. Send it again with only one of them.';
                p.result.impediments.push({ code: 'imagem_e_produto_juntos', message });
                return { ok: false, error: { code: 'imagem_e_produto_juntos', message } };
              }

              const productCode =
                args && typeof args === 'object' && 'produto_codigo' in args
                  ? typeof args.produto_codigo === 'string'
                    ? args.produto_codigo
                    : undefined
                  : undefined;
              if (productCode !== undefined && productCode.trim() !== '') {
                const media = await prepareMediaInDryRun(prepareMedia, productCode);
                p.result.midia.push(media);


                if (media.falha) {
                  p.result.impediments.push({ code: media.falha.code, message: media.falha.message });
                  return {
                    ok: false,
                    error: { code: media.falha.code, message: media.falha.message },
                  };
                }


                if (media.fotosCadastradas === 0 && !p.result.warnings.some((w) => w.code === 'midia_sem_fotos'))
                  p.result.warnings.push({
                    code: 'midia_sem_fotos',
                    message:
                      `Product ${JSON.stringify(media.codigo)} has no photos saved: no image would be sent in the real sending — only the text.`,
                  });
              }
              const materialId =
                args && typeof args === 'object' && 'material_id' in args
                  ? typeof args.material_id === 'string'
                    ? args.material_id
                    : undefined
                  : undefined;
              if (
                materialId !== undefined &&
                materialId.trim() !== '' &&
                productCode !== undefined &&
                productCode.trim() !== ''
              ) {


                const falha = {
                  code: 'material_e_produto_juntos',
                  message:
                    'Choose ONE attachment: `material_id` (company document) OR `produto_codigo` (catalog photos).',
                };
                p.result.impediments.push(falha);
                return { ok: false, error: falha };
              }
              if (materialId !== undefined && materialId.trim() !== '') {

                const prepared = prepareMaterial
                  ? await prepareMaterial(materialId.trim())
                  : ({
                      ok: false as const,
                      code: 'material_nao_preparado',
                      message:
                        "This reply's media wasn't prepared in the test — there's no way to say the material would go out in the real sending. Fix the preparation and run the test again.",
                    } as const);
                if (!prepared.ok) {
                  p.result.materiais.push({
                    materialId: materialId.trim(),
                    nome: null,
                    anexo: null,
                    falha: { code: prepared.code, message: prepared.message },
                  });
                  p.result.impediments.push({ code: prepared.code, message: prepared.message });
                  return { ok: false, error: { code: prepared.code, message: prepared.message } };
                }
                p.result.materiais.push({
                  materialId: materialId.trim(),
                  nome: prepared.material.nome,
                  anexo: prepared.anexo,
                });
              }
              // Foto por URL (Spec 25 R4): na prévia NADA é buscado nem enviado, e a guarda de
              // rede (C6) não roda aqui — só o formato e a procedência são conferidos, sem rede. …
              const imageUrl =
                args && typeof args === 'object' && 'imagem_url' in args && typeof args.imagem_url === 'string'
                  ? args.imagem_url.trim()
                  : '';
              let imagePredicted: string | undefined;
              if (imageUrl !== '') {
                const format = formatoDeImagemPorUrl(imageUrl);
                if (format.ok && imageSeenInTurn && !imageSeenInTurn(imageUrl)) {
                  imagePredicted = 'refused: url_fora_dos_resultados';
                  p.result.warnings.push({
                    code: 'imagem_recusada',
                    message:
                      'This reply\'s image would be refused (url_fora_dos_resultados): the text would go out without a photo.',
                  });
                } else if (format.ok) {
                  imagePredicted = 'formato_aceito';
                } else {
                  imagePredicted = `recusada_pelo_formato: ${format.motivo}`;
                  p.result.warnings.push({
                    code: 'imagem_recusada',
                    message:
                      `This reply's image would be refused (${format.motivo}): the text would go out without a photo.`,
                  });
                }
              }
              const noticesLocal: Array<{ code: string; message: string }> = [];


              const [semanticPromise, factualClaim] = await Promise.all([
                semanticClassifier ? semanticClassifier(body) : Promise.resolve(null),
                conferirAfirmacoes ? conferirAfirmacoes(body) : Promise.resolve(null),
              ]);
              const result = evaluateBeforeSend(
                {
                  ...ctx,
                  ...liveContext?.(),

                  // `send_message`:
                  ...(caseHumanSimulatedThisTurn ? { openedCaseThisTurn: true } : {}),
                  body,
                  semanticPromise,
                  factualClaim,
                },
                p.kind === 'sandbox' ? gatesOfSandbox(noticesLocal) : BEFORE_SEND_GATES,
              );
              if (result.veto) {
                p.result.impediments.push({ code: result.veto.code, message: result.veto.message });
                if (result.veto.code === 'commercial_requires_human' &&
                    !p.result.proposals.some((x) => x.tool === 'crm_request_human_handoff')) {
                  p.result.proposals.push({ tool: 'crm_request_human_handoff', arguments: {
                    reason: 'Amounts and negotiation: human-only support.',
                  } });
                }
                return {
                  ok: false,
                  error: { code: result.veto.code, message: result.veto.message },
                };
              }

              for (const notice of noticesLocal)
                if (!p.result.warnings.some((w) => w.code === notice.code))
                  p.result.warnings.push(notice);
              p.result.candidates.push({
                body: result.body,
                citations: citations(),
                trace: result.trace,
              });
              return {
                ok: true,
                status: p.kind === 'sandbox' ? 'simulated' : 'awaiting_approval',
                message: 'Reply proposed. No message sent. End the turn.',

                ...(imagePredicted !== undefined ? { foto_enviada: false, foto_prevista: imagePredicted } : {}),
              };
            }
            if (catalog?.category === 'read')
              return {
                ok: false,
                error: {
                  code: 'scenario_contact_unavailable',
                  message: 'This lookup needs a real, authorized contact.',
                },
              };
            if (
              catalog ||
              [
                'send_template',
                'update_lead_state',
                'save_lead_note',
                'request_human_handoff',
                'schedule_followup',
                'open_human_case',
                'provide_case_update',
              ].includes(name)
            ) {

              // (`openHumanCaseInputSchema`, `.strict()`):
              if (name === 'open_human_case' && openHumanCaseInputSchema.safeParse(args).success)
                caseHumanSimulatedThisTurn = true;
              p.result.proposals.push({ tool: name, arguments: args });
              return {
                ok: true,
                status: 'proposal_only',
                message:
                  'Proposal recorded. The operation wasn\'t executed and requires separate authorization.',
              };
            }
            p.result.impediments.push({ code: 'unknown_preview_tool', message: name });
            return {
              ok: false,
              error: {
                code: 'unknown_preview_tool',
                message: 'Tool not authorized in the test.',
              },
            };
          },
        },
      ];
    }),
  ) as ToolSet;
}
export function scenarioContext(
  messages: LeadContext['messages'],
  contact?: { name?: string; phone?: string },
): Extract<LeadContextResult, { ok: true }> {
  return {
    ok: true,
    context: {
      lead_id: '',
      contact: {
        name: contact?.name ?? 'Test',
        phone: contact?.phone ?? null,
        email: null,
        tags: [],
        is_blocked: false,
      },
      conversation_id: null,
      last_human_decision: null,
      messages,
    },
    tokenCount: 0,
    lgpd: {
      isAnonymized: false,
      isProspecting: false,
      legalBasis: { basis: null, consentGranted: false, legalBasisRef: null, dataOrigin: null },
    },
  };
}
