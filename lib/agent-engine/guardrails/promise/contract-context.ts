
import { scrubMessage } from '@/lib/sentry/scrub';
import type { CustomerServiceContext } from '../../agent/customer-service-context';
import { projectCustomerServiceContext } from './projection-customer-service';

export interface FactualBundle {
  candidate: string;
  serviceContext?: CustomerServiceContext;
}

export function reviewFactualBundle(p: FactualBundle): Record<string, unknown> {
  const packageValue: Record<string, unknown> = {
    mensagem: p.candidate,
    ...(p.serviceContext ? { contexto_atendimento: projectCustomerServiceContext(p.serviceContext) } : {}),
  };
  if (JSON.stringify({ ...packageValue, mensagem: undefined }).length > 64000) {
    packageValue.contexto_atendimento = { versao: 1, cobertura: 'excluded_by_limit', perfil: [], decisoes: [], operacoes: [], continuidade: [] };
    packageValue.limite_contexto = true;
  }
  return JSON.parse(scrubMessage(JSON.stringify(packageValue))) as Record<string, unknown>;
}
