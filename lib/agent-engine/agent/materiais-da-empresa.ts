
import type { Queryable } from '../queue/queue';
import {
  destinoDoMaterialNoConversa,
  materialCompativelComCanal,
  materialPertenceAOrganizacao,
  motivoIncompativelComCanal,
  nomeDoMaterialParaOCliente,
  tamanhoLegivel,
  TAMANHO_MAXIMO_DO_MATERIAL,
  tipoDeMaterial,
  type TipoDeMaterial,
} from '@/lib/materiais/materiais';
import type { CopiarMaterial } from '@/lib/materiais/copiar-no-storage';
import { instanteDoBanco } from '@/lib/tempo/agora';


export const MAXIMO_DE_MATERIAIS_NA_DESCRICAO = 20;


const MAXIMUM_OF_WHEN_SEND = 140;


export interface MaterialOferecivel {
  id: string;
  nome: string;

  quandoEnviar: string;
  mime: string;
  type: TipoDeMaterial;
}


export interface AnexoDeMaterial {

  storagePath: string;
  mime: string;
  type: TipoDeMaterial;

  filename?: string;
}

export type MaterialPreparado =
  | {
      ok: true;
      anexo: AnexoDeMaterial;
      material: { id: string; nome: string };

      legenda: string;
    }
  | { ok: false; code: string; message: string };

interface LinhaDoMaterial {
  id: string;
  nome: string;
  legenda: string | null;
  mime: string;
  storage_path: string;
  tamanho: string | number;
  ativo: boolean;
}


export async function listarMateriaisDoAgente(
  db: Queryable,
  input: { tenantId: string; agentId: string; canal?: string | null },
): Promise<MaterialOferecivel[]> {
  const { rows } = await db.query<{
    id: string;
    nome: string;
    quando_enviar: string | null;
    mime: string;
    storage_path: string;
    ativo: boolean;
  }>(
    `select m.id, m.nome, m.quando_enviar, m.mime, m.storage_path, m.ativo
       from crm_materiais m
       join crm_materiais_do_agente x
         on x.material_id = m.id and x.organization_id = m.organization_id
      where m.organization_id = $1 and x.agent_id = $2 and m.ativo
      order by m.nome`,
    [input.tenantId, input.agentId],
  );

  const offerable: MaterialOferecivel[] = [];
  for (const row of rows) {


    if (!row.ativo) continue;
    // Caminho que não é desta organização nunca é oferecido: a cópia é service
    // role e não teria RLS para barrar o arquivo alheio.
    if (!materialPertenceAOrganizacao(row.storage_path, input.tenantId)) continue;
    const typeLocal = tipoDeMaterial(row.storage_path, row.mime);
    if (!typeLocal.ok) continue;
    if (!materialCompativelComCanal(typeLocal.type, typeLocal.mime, input.canal)) continue;
    offerable.push({
      id: row.id,
      nome: row.nome,
      quandoEnviar: (row.quando_enviar ?? '').trim(),
      mime: typeLocal.mime,
      type: typeLocal.type,
    });
  }
  return offerable.slice(0, MAXIMO_DE_MATERIAIS_NA_DESCRICAO);
}


function inRow(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}


export function descreverMateriais(materials: readonly MaterialOferecivel[]): string {
  if (materials.length === 0) {
    return (
      `

Company materials available to send in this conversation: NONE. Don't use \`material_id\` — there's no material registered for this agent on this channel.`
    );
  }
  const rowsLocal = materials.map((m) => {
    const name = inRow(m.nome, 80);
    const when = inRow(m.quandoEnviar, MAXIMUM_OF_WHEN_SEND);
    return when === '' ? `- ${m.id} — ${name}` : `- ${m.id} — ${name} — when to send: ${when}`;
  });
  return (
    `

Company materials you CAN send in this conversation (use the id in \`material_id\`; the material goes as a DOCUMENT and the \`body\` text becomes its caption):
${rowsLocal.join('\n')}`
  );
}


export async function canalDaConversa(
  db: Queryable,
  input: { tenantId: string; conversationId: string },
): Promise<string | null> {
  if (input.conversationId === '') return null;
  const { rows } = await db.query<{ channel: string | null }>(
    'select channel from conversations where id = $1 and organization_id = $2',
    [input.conversationId, input.tenantId],
  );
  return rows[0]?.channel ?? null;
}


export async function historicoDoMaterial(
  db: Queryable,
  input: { tenantId: string; conversationId: string; materialId: string },
): Promise<{ nasUltimas24h: number; ultimo: Date | null }> {
  const { rows } = await db.query<{ nas_ultimas_24h: string | number; ultimo: Date | string | null }>(
    `select count(*) filter (
              where coalesce(sent_at, created_at) >= now() - interval '24 hours'
            ) as nas_ultimas_24h,
            max(coalesce(sent_at, created_at)) as ultimo
       from messages
      where organization_id = $1
        and conversation_id = $2
        and direction = 'outbound'
        and coalesce(metadata->>'material_id', '') = $3
        and coalesce(sent_at, created_at) >= now() - interval '7 days'`,
    [input.tenantId, input.conversationId, input.materialId],
  );
  const rowLocal = rows[0];


  const lastIso = instanteDoBanco(rowLocal?.ultimo ?? null);
  return {
    nasUltimas24h: Number(rowLocal?.nas_ultimas_24h ?? 0),
    ultimo: lastIso === null ? null : new Date(lastIso),
  };
}


export async function prepararMaterialDaEmpresa(
  db: Queryable,
  copy: CopiarMaterial,
  input: {
    tenantId: string;

    agentId: string | null;
    conversationId: string;
    materialId: string;
    canal?: string | null;

    clientePediu?: boolean;
  },
): Promise<MaterialPreparado> {
  const { rows } = await db.query<LinhaDoMaterial>(
    `select m.id, m.nome, m.legenda, m.mime, m.storage_path, m.tamanho, m.ativo
       from crm_materiais m
      where m.id = $1 and m.organization_id = $2 and m.ativo
        and (
          $3::uuid is null
          or exists (
            select 1 from crm_materiais_do_agente x
             where x.material_id = m.id
               and x.organization_id = m.organization_id
               and x.agent_id = $3
          )
        )`,
    [input.materialId, input.tenantId, input.agentId],
  );
  const material = rows[0];
  if (!material) {
    return {
      ok: false,
      code: 'material_nao_encontrado',
      message:
        `there's no ACTIVE material with id ${JSON.stringify(input.materialId)} in this agent's list. Use one of the ids this tool's description lists — material from another agent, inactive or nonexistent, isn't sent. If there's no list, reply without material.`,
    };
  }

  // Defesa em profundidade: a linha é gravável pelo PostgREST e a cópia é por
  // service role. Caminho de outra organização nunca é copiado nem assinado.
  if (!materialPertenceAOrganizacao(material.storage_path, input.tenantId)) {
    return {
      ok: false,
      code: 'material_fora_da_organizacao',
      message:
        "this material's file isn't in this company's folder — it isn't sent. Tell the team; no text should promise the material.",
    };
  }

  const typeLocal2 = tipoDeMaterial(material.storage_path, material.mime);
  if (!typeLocal2.ok) {
    return { ok: false, code: 'material_tipo_recusado', message: typeLocal2.motivo };
  }
  if (!materialCompativelComCanal(typeLocal2.type, typeLocal2.mime, input.canal)) {
    return {
      ok: false,
      code: 'material_incompativel_com_canal',
      message: motivoIncompativelComCanal(String(input.canal)),
    };
  }

  const size = Number(material.tamanho);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      code: 'material_tamanho_invalido',
      message:
        "this material's file is empty or has no recorded size — it isn't sent. Tell the team; reply without promising the material.",
    };
  }
  if (size > TAMANHO_MAXIMO_DO_MATERIAL) {
    return {
      ok: false,
      code: 'material_grande_demais',
      message:
        `this material's file is ${tamanhoLegivel(size)}, above the limit of ${tamanhoLegivel(TAMANHO_MAXIMO_DO_MATERIAL)} — it isn't sent. Tell the team; reply without promising the material.`,
    };
  }



  const history = await historicoDoMaterial(db, {
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    materialId: material.id,
  });
  if (history.nasUltimas24h >= 3) {
    return {
      ok: false,
      code: 'material_limite_do_dia',
      message:
        `material ${JSON.stringify(material.nome)} has already been sent ${history.nasUltimas24h} times in this conversation in the last 24 hours — the limit is 3. DON'T send it again; if the customer asks again, reply in text and say the file is already above in the conversation.`,
    };
  }
  if (history.ultimo !== null && input.clientePediu !== true) {
    return {
      ok: false,
      code: 'material_ja_enviado',
      message:
        `material ${JSON.stringify(material.nome)} was already sent in this conversation in the last 7 days and the customer did NOT ask again — it was NOT resent. Don't promise another sending; if the customer explicitly asks, call again with \`cliente_pediu: true\`.`,
    };
  }



  const destination = destinoDoMaterialNoConversa(
    input.tenantId,
    input.conversationId,
    material.storage_path,
  );
  if (!(await copy(material.storage_path, destination))) {
    return {
      ok: false,
      code: 'material_nao_copiado',
      message:
        "couldn't prepare this material's file right now — it was NOT sent. Reply without promising to send the file and say the team will send it shortly.",
    };
  }

  const filename = nomeDoMaterialParaOCliente(material.nome, material.storage_path);
  return {
    ok: true,
    anexo: {
      storagePath: destination,
      mime: typeLocal2.mime,
      type: typeLocal2.type,
      ...(filename ? { filename } : {}),
    },
    material: { id: material.id, nome: material.nome },
    legenda: (material.legenda ?? '').trim(),
  };
}
