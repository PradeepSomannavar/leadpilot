import { currentExecutionBoundary, currentExecutionJob } from '@/lib/atendimento/fronteira-server';
import { claimOfJob } from '@/lib/agent-engine/queue/claim';

import type { Tool } from 'ai';

import { carregarServidorMcpExternoDoTurno } from '@/lib/mcp/servidor-externo/carregar';
import { carregarServidoresDoAgenteNoTurno } from '@/lib/mcp/servidor-externo/do-agente/carregar';
import { pickToolsFromMcp, type RuntimeHandoffSignal } from '@/lib/ai/runtime/tools';
import { mintEphemeralToken, revokeEphemeralToken } from '@/lib/ai/runtime/mcp_token';
import {
  COBERTA_PELA_NATIVA,
  IDS_DO_HARNESS,
  motivoDoHarness,
} from '@/lib/mcp/tools/ferramentas-do-harness';
import type { McpAuthResult } from '@/lib/mcp/auth';
import type { McpContext } from '@/lib/mcp/types';
import { modulosLigados } from '@/lib/instalacao/modulos';
import { capacidadesDaOrganizacao } from '@/lib/organizacao/capacidades';
import { filtrarToolsComCallbackDesabilitado } from '@/lib/followup/callback-policy';

import type { Logger } from '../../obs/logger';
import type { CrmEdgeConfig } from './mcp-client';
import type { PublishedAgentConfig } from '../../agent/agent-config';
import type { EfeitoDasEscrituras } from '@/lib/ai/runtime/efeito-das-escritas';


export const BLOCKED_TOOL_IDS: ReadonlySet<string> = IDS_DO_HARNESS;

export interface McpTurnTools {
  tools: Record<string, Tool>;

  toolIds: string[];

  cobertasPelaNativa: string[];

  cleanup: () => Promise<void>;

  leiturasRemotas: ReadonlySet<string>;
}


export function idsDoCatalogoQueContamParaAProjecao(
  mcp: Pick<McpTurnTools, 'toolIds' | 'cobertasPelaNativa'>,
): string[] {
  return [...mcp.toolIds, ...mcp.cobertasPelaNativa];
}

export async function buildMcpTurnTools(
  cfg: CrmEdgeConfig,

  ids: {
    organizationId: string;
    jobId: string;
    contactId: string | null;

    conversationId?: string | null;
  },
  agentConfig: PublishedAgentConfig,
  log: Logger,
  options?: {
    readOnly: boolean;

    efeitos?: EfeitoDasEscrituras;

    nativasDoTurno?: readonly string[];

    remotasSoLeitura?: boolean;
  },
): Promise<McpTurnTools | null> {
  const callbackFiltered = filtrarToolsComCallbackDesabilitado(
    agentConfig.toolIds,
    agentConfig.followup,
  );
  const allowed = callbackFiltered.filter((id) => !BLOCKED_TOOL_IDS.has(id));
  const blocked = agentConfig.toolIds.filter((id) => BLOCKED_TOOL_IDS.has(id));
  if (blocked.length > 0) {

    log.warn('tools MCP bloqueadas no turno do engine (envio/handoff são do harness)', {
      blocked_tool_ids: blocked,
      motivos: blocked.map((id) => motivoDoHarness(id)),
    });
  }


  const nativeTools = new Set(options?.nativasDoTurno ?? []);
  const covered = allowed.filter((id) => {
    const c = COBERTA_PELA_NATIVA[id];
    return c !== undefined && nativeTools.has(c.nativa);
  });
  if (covered.length > 0) {
    log.info('capacidades do catálogo cobertas pela nativa — fora do turno', { cobertas: covered });
  }
  if (allowed.length === 0) {
    return null;
  }

  const ephemeral = await mintEphemeralToken({
    organizationId: ids.organizationId,
    runId: ids.jobId,
    readOnly: options?.readOnly,
    versionCreatedBy: agentConfig.versionCreatedBy ?? undefined,
    agentCreatedBy: agentConfig.agentCreatedBy ?? undefined,
  });

  const originJob = currentExecutionJob();
  const boundary = currentExecutionBoundary();
  const claim = originJob ? claimOfJob(originJob) : undefined;
  const ctx: McpContext = {
    sourceJobId: ids.jobId,
    ...(originJob?.id === ids.jobId && boundary && claim
      ? { meetingBooking: { sourceJobId: originJob.id, claim, boundary } }
      : {}),
    organizationId: ids.organizationId,
    role: 'ai_operator',


    actor: {
      type: 'ai_agent',
      id: agentConfig.agentId,
      agent_id: agentConfig.agentId,
      role: 'ai_operator',
      api_token_id: ephemeral.id,


      ...(agentConfig.operationMode === 'assisted' ? { operation_mode: 'assisted' as const } : {}),
    },
    apiTokenId: ephemeral.id,
    requestId: ids.jobId,
    supabase: cfg.supabase,
  };
  const auth: McpAuthResult = {
    organizationId: ids.organizationId,
    role: 'ai_operator',
    actor: ctx.actor,
    apiTokenId: ephemeral.id,
    scopes: options?.readOnly
      ? ['mcp:read', 'actor:ai_agent']
      : ['mcp:read', 'mcp:write', 'actor:ai_agent'],
  };

  const handoffSignal: RuntimeHandoffSignal = { triggered: false };


  const externalServer = await carregarServidorMcpExternoDoTurno(
    cfg.supabase,
    ids.organizationId,
    allowed,
    {
      ...(ids.contactId
        ? {
            contatoDoTurno: ids.contactId,
            ...(agentConfig.mcpExternoNoAtendimento === true
              ? {
                  noAtendimento: true,
                  ...(ids.conversationId ? { conversaDoTurno: ids.conversationId } : {}),
                }
              : {}),
          }
        : {}),
    },
  );


  const agentServers = await carregarServidoresDoAgenteNoTurno(
    cfg.supabase,
    ids.organizationId,
    agentConfig.agentId,
    allowed,
    {
      ...(ids.contactId ? { contatoDoTurno: ids.contactId } : {}),
      ...(ids.conversationId ? { conversaDoTurno: ids.conversationId } : {}),
      ...(agentConfig.mcpExternoNoAtendimento === true ? { noAtendimento: true } : {}),
    },
  );

  const remoteReads = new Set<string>();
  const tools = pickToolsFromMcp({
    supabase: cfg.supabase,
    ctx,
    auth,
    toolIds: allowed.filter((id) => !covered.includes(id)),
    handoffToolEnabled: false,
    proposalAiDraftEnabled: agentConfig.proposalAiDraftEnabled,
    handoffSignal,
    // "Em que negócios ele pode mexer" — o campo é OPCIONAL na interface, e
    // omiti-lo não é neutro: `escopo ?? []` e vazio significa NENHUM.
    pipelineIds: agentConfig.pipelineIds,
    modulosLigados: await modulosLigados(cfg.supabase),
    capacidadesLigadas: await capacidadesDaOrganizacao(cfg.supabase, ids.organizationId),
    ...(ids.contactId ? { contatoDoTurno: ids.contactId } : {}),
    ...(externalServer ? { servidorMcpExterno: externalServer } : {}),
    ...(agentServers.length > 0 ? { servidoresDoAgente: agentServers } : {}),
    ...(options?.efeitos ? { efeitos: options.efeitos } : {}),
    ...(options?.remotasSoLeitura ? { remotasSoLeitura: true } : {}),
    leiturasRemotas: remoteReads,
  });

  return {
    tools,
    toolIds: Object.keys(tools),
    leiturasRemotas: remoteReads,
    cobertasPelaNativa: covered,


    cleanup: async () => {
      try {
        await revokeEphemeralToken(ephemeral.id, ids.organizationId);
      } catch {
        // token expira sozinho; revogação é higiene, não invariante.
      }
    },
  };
}
