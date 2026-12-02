


export const PROVEDORES_DO_MOLDE = ["anthropic", "openai", "openrouter"] as const;


export interface FuncaoDoMolde {
  readonly purpose: string;
  readonly provider: string;
  readonly model_id: string;
  readonly base_url: string | null;
  readonly is_enabled: boolean;
}


export type LlmDoMolde = { readonly provider?: unknown; readonly default_model?: unknown } | null | undefined;


export interface EmpresaParaMolde {
  readonly id: string;
  readonly nome: string;

  readonly ativa: boolean;
}

export interface PadraoDoMolde {
  readonly provider: string;
  readonly default_model: string;
}

function templateProvider(provider: string): boolean {
  return (PROVEDORES_DO_MOLDE as readonly string[]).includes(provider);
}


export function funcaoCopiavel(f: FuncaoDoMolde): boolean {
  return (f.base_url ?? "").trim() === "" && templateProvider(f.provider);
}


export function padraoCopiavel(llm: LlmDoMolde): PadraoDoMolde | null {
  if (!llm || typeof llm.provider !== "string" || typeof llm.default_model !== "string") return null;
  if (llm.default_model.trim() === "" || !templateProvider(llm.provider)) return null;
  return { provider: llm.provider, default_model: llm.default_model };
}

export interface ResumoDoMolde {

  readonly funcoes: number;

  readonly deixadas: number;

  readonly modelos: readonly { readonly provider: string; readonly model_id: string; readonly funcoes: number }[];
  readonly padrao: PadraoDoMolde | null;
}


export function resumirMolde(functions: readonly FuncaoDoMolde[], llm: LlmDoMolde): ResumoDoMolde {
  const copiedItems = functions.filter(funcaoCopiavel);
  const byPair = new Map<string, { provider: string; model_id: string; funcoes: number }>();
  for (const f of copiedItems) {
    const key = `${f.provider}|${f.model_id}`;
    const current = byPair.get(key);
    if (current) current.funcoes += 1;
    else byPair.set(key, { provider: f.provider, model_id: f.model_id, funcoes: 1 });
  }
  return {
    funcoes: copiedItems.length,
    deixadas: functions.length - copiedItems.length,
    modelos: [...byPair.values()].sort(
      (a, b) => b.funcoes - a.funcoes || a.provider.localeCompare(b.provider) || a.model_id.localeCompare(b.model_id),
    ),
    padrao: padraoCopiavel(llm),
  };
}
