import type { McpToolDefinition } from "@/lib/mcp/types";
import { EPHEMERAL_TOKEN_TTL_SEC } from "@/lib/ai/runtime/prazo-do-token-mcp";


export const PRAZO_ESCRITA_NEGOCIO_MS = EPHEMERAL_TOKEN_TTL_SEC * 1000;

export class EscritaDoNegocioSemDesfechoError extends Error {
  constructor() {
    super("lead_write_outcome_unknown");
  }
}



const withoutOutcome = new Map<string, Set<Promise<void>>>();

function preservePending(key: string, end: Promise<void>) {
  const pendingIssues = withoutOutcome.get(key) ?? new Set<Promise<void>>();
  pendingIssues.add(end);
  withoutOutcome.set(key, pendingIssues);
  void end.then(() => {
    pendingIssues.delete(end);
    if (withoutOutcome.get(key) === pendingIssues && pendingIssues.size === 0) {
      withoutOutcome.delete(key);
    }
  });
}


export function chaveDaEscritaDoNegocio(
  organizationId: string,
  def: Pick<McpToolDefinition, "category" | "name">,
  args: Record<string, unknown>,
): string | null {
  if (def.category !== "write") return null;
  const leadId =
    typeof args.lead_id === "string"
      ? args.lead_id
      : def.name === "crm_manage_tags" &&
          args.target_kind === "lead" &&
          typeof args.target_id === "string"
        ? args.target_id
        : null;
  return leadId ? JSON.stringify([organizationId, leadId]) : null;
}


export function criarFilaDeEscritasDoNegocio() {
  type Queue = {
    fim: Promise<void>;
    bloqueada: boolean;
    recusa: Promise<never>;
    recusar: (error: Error) => void;
  };
  const pendingItems = new Map<string, Queue>();
  return async function executar<T>(key: string | null, operation: () => Promise<T>): Promise<T> {
    if (key === null) return operation();
    if (withoutOutcome.has(key)) throw new EscritaDoNegocioSemDesfechoError();
    let queue = pendingItems.get(key);
    if (!queue) {
      let refuse!: (error: Error) => void;
      const refusal = new Promise<never>((_, reject) => { refuse = reject; });
      queue = { fim: Promise.resolve(), bloqueada: false, recusa: refusal, recusar: refuse };
      pendingItems.set(key, queue);
    }
    const state = queue;
    if (state.bloqueada) throw new EscritaDoNegocioSemDesfechoError();
    const result = state.fim.then(() => {
      // A espera não é permissão para agir após o prazo ou uma pendência de outro turno.
      if (state.bloqueada || withoutOutcome.has(key)) {
        throw new EscritaDoNegocioSemDesfechoError();
      }
      return operation();
    });

    const end = result.then(
      () => undefined,
      () => undefined,
    );
    state.fim = end;

    void end.then(() => {
      if (state.fim === end && !state.bloqueada) pendingItems.delete(key);
    });
    const deadline = setTimeout(() => {
      state.bloqueada = true;
      preservePending(key, state.fim);
      state.recusar(new EscritaDoNegocioSemDesfechoError());
    }, PRAZO_ESCRITA_NEGOCIO_MS);
    try {
      return await Promise.race([result, state.recusa]);
    } finally {
      clearTimeout(deadline);
    }
  };
}
