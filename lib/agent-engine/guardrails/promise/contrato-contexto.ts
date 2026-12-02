
import { scrubMessage } from '@/lib/sentry/scrub';
import type { ContextoDoAtendimento } from '../../agent/contexto-do-atendimento';
import { projetarContextoDoAtendimento } from './projecao-atendimento';

export interface PacoteFactual {
  candidate: string;
  serviceContext?: ContextoDoAtendimento;
}

export function pacoteFactualDaRevisao(p: PacoteFactual): Record<string, unknown> {
  const packageValue: Record<string, unknown> = {
    mensagem: p.candidate,
    ...(p.serviceContext ? { contexto_atendimento: projetarContextoDoAtendimento(p.serviceContext) } : {}),
  };
  if (JSON.stringify({ ...packageValue, mensagem: undefined }).length > 64000) {
    packageValue.contexto_atendimento = { versao: 1, cobertura: 'excluded_by_limit', perfil: [], decisoes: [], operacoes: [], continuidade: [] };
    packageValue.limite_contexto = true;
  }
  return JSON.parse(scrubMessage(JSON.stringify(packageValue))) as Record<string, unknown>;
}
