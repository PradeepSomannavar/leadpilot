import type { Queryable, JobRow } from '@/lib/agent-engine/queue/queue';
import type { ServiceBoundary } from '@/lib/atendimento/fronteira';
import type { McpContext } from '@/lib/mcp/types';

const PARTICLES = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
function normalizeLocal(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function nomeCorrespondeAMensagem(value: string, textOriginal: string): string | null {
  if (value.length > 100 || textOriginal.length > 160 ||
      /[\r\n\p{Cc}\p{Cf}]/u.test(value + textOriginal)) return null;
  const nameLocal = normalizeLocal(value);
  if (nameLocal.length < 4 || !/^[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*(?: [\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*)+$/u.test(nameLocal)) return null;
  const parts = nameLocal.split(' ');
  if (parts.length > 8 || parts.filter((p) => !PARTICLES.has(p.toLocaleLowerCase('pt-BR')) && p.length > 1).length < 2) return null;
  const original = normalizeLocal(textOriginal);
  const presentation = /^(?:meu nome(?: completo)? [ée]|(?:eu )?me chamo|pode me chamar de)\s+(.+?)[.!]?$/iu.exec(original);
  const provided = presentation?.[1]?.trim() ?? original.replace(/[.!]$/u, '');
  return provided.toLocaleLowerCase('pt-BR') === nameLocal.toLocaleLowerCase('pt-BR') ? nameLocal : null;
}

export interface NomeDoTurnoIds {
  organizationId: string;
  contactId: string;
  conversationId: string;
  messageId: string;
  serviceRevision: number;
}

export function origemConfiavelDoNome(
  ctx: Pick<McpContext, 'organizationId' | 'contatoDoTurno' | 'sourceJobId'>,
  contactIdOfTool: string,
  job: JobRow | null,
  boundary: ServiceBoundary | null,
): NomeDoTurnoIds | null {
  if (!job || job.kind !== 'inbound_turn' || job.id !== ctx.sourceJobId || !boundary ||
      !ctx.contatoDoTurno || contactIdOfTool !== ctx.contatoDoTurno ||
      job.organization_id !== ctx.organizationId || job.contact_id !== ctx.contatoDoTurno ||
      boundary.organization_id !== ctx.organizationId || boundary.contact_id !== ctx.contatoDoTurno ||
      !Number.isSafeInteger(boundary.service_revision) || boundary.service_revision < 1 ||
      job.payload.conversation_id !== boundary.conversation_id ||
      typeof job.payload.inbound_message_id !== 'string' || !job.payload.inbound_message_id) return null;
  const captured = job.payload.service_boundary as Partial<ServiceBoundary> | null | undefined;
  if (!captured || typeof captured !== 'object' ||
      captured.organization_id !== boundary.organization_id ||
      captured.contact_id !== boundary.contact_id ||
      captured.conversation_id !== boundary.conversation_id ||
      captured.service_revision !== boundary.service_revision ||
      captured.demanda_id !== boundary.demanda_id ||
      captured.demanda_revision !== boundary.demanda_revision) return null;
  return { organizationId: ctx.organizationId, contactId: ctx.contatoDoTurno,
    conversationId: boundary.conversation_id, messageId: job.payload.inbound_message_id,
    serviceRevision: boundary.service_revision };
}

export type ResultadoNomeInformado =
  | { aplicado: true; nome: string }
  | { aplicado: false; textoOriginal?: string };

const READ = `select m.body, c.name
 from messages m
 join conversations cv on cv.id=m.conversation_id and cv.organization_id=m.organization_id
 join contacts c on c.id=cv.contact_id and c.organization_id=cv.organization_id
 join organizations o on o.id=c.organization_id
 where m.organization_id=$1 and c.id=$2 and cv.id=$3 and m.id=$4
   and m.direction='inbound' and m.type='text' and m.service_revision=$5 and cv.service_revision=$5
   and not cv.is_group and cv.assigned_to_user_id is null
   and (cv.bot_silenced_until is null or cv.bot_silenced_until<=now())
   and cv.status not in ('closed','archived','resolved')
   and not c.is_anonymized and not c.is_personal and not c.is_blocked and not c.force_human
   and c.is_merged_into is null
   and o.settings->'crm'->'nome_informado_no_atendimento'='true'::jsonb`;

const SAVE = `with aplicado as (
 update contacts c set name=$6, updated_at=now()
 from conversations cv, messages m, organizations o
 where c.organization_id=$1 and c.id=$2 and cv.id=$3 and m.id=$4
   and cv.organization_id=c.organization_id and cv.contact_id=c.id
   and m.organization_id=c.organization_id and m.conversation_id=cv.id and o.id=c.organization_id
   and m.direction='inbound' and m.type='text' and m.body=$7
   and m.service_revision=$5 and cv.service_revision=$5 and not cv.is_group
   and cv.assigned_to_user_id is null and (cv.bot_silenced_until is null or cv.bot_silenced_until<=now())
   and cv.status not in ('closed','archived','resolved')
   and not c.is_anonymized and not c.is_personal and not c.is_blocked and not c.force_human
   and c.is_merged_into is null and nullif(btrim(c.name),'') is null
   and o.settings->'crm'->'nome_informado_no_atendimento'='true'::jsonb
 returning c.id, c.name
), registro as (
 insert into api_audit_log (organization_id, action, resource_type, resource_id, bypassed_rls, metadata)
 select $1, 'contact.field_auto_applied', 'contact', id, true,
   jsonb_build_object('campo','name','origem','mensagem_do_titular','message_id',$4::text,'conversation_id',$3::text)
 from aplicado returning id
) select id, name from aplicado`;

export async function registrarNomeInformado(
  db: Queryable,
  ids: NomeDoTurnoIds,
  valueSelectedByTool: string,
  beforeOfSave: () => Promise<void>,
): Promise<ResultadoNomeInformado> {
  const parameters = [ids.organizationId, ids.contactId, ids.conversationId, ids.messageId, ids.serviceRevision];
  const { rows } = await db.query<{ body: string; name: string | null }>(READ, parameters);
  const source = rows[0];
  if (!source || typeof source.body !== 'string') return { aplicado: false };
  const proposal = { aplicado: false as const, textoOriginal: source.body };
  const nameLocal2 = nomeCorrespondeAMensagem(valueSelectedByTool, source.body);
  if (!nameLocal2 || source.name?.trim()) return proposal;
  await beforeOfSave();
  const stored = await db.query<{ id: string; name: string }>(SAVE, [...parameters, nameLocal2, source.body]);
  return stored.rows[0] ? { aplicado: true, nome: stored.rows[0].name } : proposal;
}