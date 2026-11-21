/** O MATERIAL DA EMPRESA VAI JUNTO — e só quando pode (#4129). */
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

/** Quantos materiais a descrição da ferramenta lista. Acima disso, o prompt paga. */
export const MAXIMO_DE_MATERIAIS_NA_DESCRICAO = 20;

/** Teto do texto de `quando_enviar` na descrição: frase, não parágrafo. */
const MAXIMO_DO_QUANDO_ENVIAR = 140;

/** Material que pode ser OFERECIDO ao modelo nesta conversa. */
export interface MaterialOferecivel {
  id: string;
  nome: string;
  /** A frase da empresa: quando este material deve ser enviado. */
  quandoEnviar: string;
  mime: string;
  type: TipoDeMaterial;
}

/** O anexo como o caminho de envio o consome (`SendMessageInput.media`). */
export interface AnexoDeMaterial {
  /** caminho em `whatsapp-media`, já na pasta da conversa */
  storagePath: string;
  mime: string;
  type: TipoDeMaterial;
  /** O nome que o cliente vê no documento (`nomeDoMaterialParaOCliente`). */
  filename?: string;
}

export type MaterialPreparado =
  | {
      ok: true;
      anexo: AnexoDeMaterial;
      material: { id: string; nome: string };
      /** Legenda que a empresa deixou pronta — o modelo pode usá-la como `body`. */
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

/** Os materiais que ESTE agente pode enviar NESTA conversa. */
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

  const ofereciveis: MaterialOferecivel[] = [];
  for (const linha of rows) {
    // O `where` já filtra; repetir aqui é de propósito — a lista é o que o
    // modelo LÊ, e uma linha inativa que escapasse da query viraria oferta.
    if (!linha.ativo) continue;
    // Caminho que não é desta organização nunca é oferecido: a cópia é service
    // role e não teria RLS para barrar o arquivo alheio.
    if (!materialPertenceAOrganizacao(linha.storage_path, input.tenantId)) continue;
    const tipo = tipoDeMaterial(linha.storage_path, linha.mime);
    if (!tipo.ok) continue;
    if (!materialCompativelComCanal(tipo.type, tipo.mime, input.canal)) continue;
    ofereciveis.push({
      id: linha.id,
      nome: linha.nome,
      quandoEnviar: (linha.quando_enviar ?? '').trim(),
      mime: tipo.mime,
      type: tipo.type,
    });
  }
  return ofereciveis.slice(0, MAXIMO_DE_MATERIAIS_NA_DESCRICAO);
}

/** Uma linha só, sem quebra nem excesso: o texto entra na descrição da tool. */
function emLinha(texto: string, limite: number): string {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  return limpo.length > limite ? `${limpo.slice(0, limite - 1)}…` : limpo;
}

/** O bloco que a descrição de `send_message` ganha no turno. */
export function descreverMateriais(materiais: readonly MaterialOferecivel[]): string {
  if (materiais.length === 0) {
    return (
      `

Company materials available to send in this conversation: NONE. Don't use \`material_id\` — there's no material registered for this agent on this channel.`
    );
  }
  const linhas = materiais.map((m) => {
    const nome = emLinha(m.nome, 80);
    const quando = emLinha(m.quandoEnviar, MAXIMO_DO_QUANDO_ENVIAR);
    return quando === '' ? `- ${m.id} — ${nome}` : `- ${m.id} — ${nome} — when to send: ${quando}`;
  });
  return (
    `

Company materials you CAN send in this conversation (use the id in \`material_id\`; the material goes as a DOCUMENT and the \`body\` text becomes its caption):
${linhas.join('\n')}`
  );
}

/**
 * O canal desta conversa (`conversations.channel`), ou `null` quando não há
 * conversa (o Testar de agente roda sem contato).
 */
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

/** Quantas vezes o mesmo material já saiu nesta conversa, e quando foi a última. */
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
  const linha = rows[0];
  // Duas formas na entrada (`Date` do driver `pg`, string do PostgREST), uma na
  // saída:
  const ultimoIso = instanteDoBanco(linha?.ultimo ?? null);
  return {
    nasUltimas24h: Number(linha?.nas_ultimas_24h ?? 0),
    ultimo: ultimoIso === null ? null : new Date(ultimoIso),
  };
}

/** Acha o material, aplica os freios e deixa o arquivo pronto na pasta da conversa. */
export async function prepararMaterialDaEmpresa(
  db: Queryable,
  copiar: CopiarMaterial,
  input: {
    tenantId: string;
    /**
     * O agente que envia — e a lista dele é o freio. `null` só para a chamada
     * por TOKEN/MCP (`crm_send_material`), que é da ORGANIZAÇÃO:
     */
    agentId: string | null;
    conversationId: string;
    materialId: string;
    canal?: string | null;
    /** `true` só quando o cliente pediu o material nesta conversa. */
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

  const tipo = tipoDeMaterial(material.storage_path, material.mime);
  if (!tipo.ok) {
    return { ok: false, code: 'material_tipo_recusado', message: tipo.motivo };
  }
  if (!materialCompativelComCanal(tipo.type, tipo.mime, input.canal)) {
    return {
      ok: false,
      code: 'material_incompativel_com_canal',
      message: motivoIncompativelComCanal(String(input.canal)),
    };
  }

  const tamanho = Number(material.tamanho);
  if (!Number.isFinite(tamanho) || tamanho <= 0) {
    return {
      ok: false,
      code: 'material_tamanho_invalido',
      message:
        "this material's file is empty or has no recorded size — it isn't sent. Tell the team; reply without promising the material.",
    };
  }
  if (tamanho > TAMANHO_MAXIMO_DO_MATERIAL) {
    return {
      ok: false,
      code: 'material_grande_demais',
      message:
        `this material's file is ${tamanhoLegivel(tamanho)}, above the limit of ${tamanhoLegivel(TAMANHO_MAXIMO_DO_MATERIAL)} — it isn't sent. Tell the team; reply without promising the material.`,
    };
  }

  // 3 envios do MESMO material por conversa em 24 h é o teto contra laço (o
  // modelo insistindo na mesma ferramenta). Pedido do cliente reenvia;
  const historico = await historicoDoMaterial(db, {
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    materialId: material.id,
  });
  if (historico.nasUltimas24h >= 3) {
    return {
      ok: false,
      code: 'material_limite_do_dia',
      message:
        `material ${JSON.stringify(material.nome)} has already been sent ${historico.nasUltimas24h} times in this conversation in the last 24 hours — the limit is 3. DON'T send it again; if the customer asks again, reply in text and say the file is already above in the conversation.`,
    };
  }
  if (historico.ultimo !== null && input.clientePediu !== true) {
    return {
      ok: false,
      code: 'material_ja_enviado',
      message:
        `material ${JSON.stringify(material.nome)} was already sent in this conversation in the last 7 days and the customer did NOT ask again — it was NOT resent. Don't promise another sending; if the customer explicitly asks, call again with \`cliente_pediu: true\`.`,
    };
  }

  // Nome determinístico: reenviar o mesmo material, ou replay de um job que caiu
  // depois da cópia, reaproveita o arquivo.
  const destino = destinoDoMaterialNoConversa(
    input.tenantId,
    input.conversationId,
    material.storage_path,
  );
  if (!(await copiar(material.storage_path, destino))) {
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
      storagePath: destino,
      mime: tipo.mime,
      type: tipo.type,
      ...(filename ? { filename } : {}),
    },
    material: { id: material.id, nome: material.nome },
    legenda: (material.legenda ?? '').trim(),
  };
}
