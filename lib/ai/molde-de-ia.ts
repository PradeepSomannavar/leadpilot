/** O MOLDE DE IA DAS EMPRESAS NOVAS — a regra do que se copia, num lugar só. */

/**
 * Os provedores que têm chave DA INSTALAÇÃO — os únicos em que uma função
 * copiada com credencial nula continua funcionando na empresa nova.
 */
export const PROVEDORES_DO_MOLDE = ["anthropic", "openai", "openrouter"] as const;

/** Uma linha de `ai_purpose_bindings` do molde, só com o que a regra lê. */
export interface FuncaoDoMolde {
  readonly purpose: string;
  readonly provider: string;
  readonly model_id: string;
  readonly base_url: string | null;
  readonly is_enabled: boolean;
}

/** O padrão da organização como vem de `settings.llm` — jsonb, então sem garantia de forma. */
export type LlmDoMolde = { readonly provider?: unknown; readonly default_model?: unknown } | null | undefined;

/** Uma empresa que pode servir de molde, como o seletor da tela a mostra. */
export interface EmpresaParaMolde {
  readonly id: string;
  readonly nome: string;
  /** `false` só para o molde em vigor que deixou de estar ativo — ele continua na lista para a tela dizer a verdade. */
  readonly ativa: boolean;
}

export interface PadraoDoMolde {
  readonly provider: string;
  readonly default_model: string;
}

function provedorDoMolde(provider: string): boolean {
  return (PROVEDORES_DO_MOLDE as readonly string[]).includes(provider);
}

/** A função vai para a empresa nova? Mesmo predicado do gatilho (`nullif(btrim(base_url), '') is null`). */
export function funcaoCopiavel(f: FuncaoDoMolde): boolean {
  return (f.base_url ?? "").trim() === "" && provedorDoMolde(f.provider);
}

/** O padrão que a empresa nova recebe do molde, ou `null` quando ela fica com o padrão do produto. */
export function padraoCopiavel(llm: LlmDoMolde): PadraoDoMolde | null {
  if (!llm || typeof llm.provider !== "string" || typeof llm.default_model !== "string") return null;
  if (llm.default_model.trim() === "" || !provedorDoMolde(llm.provider)) return null;
  return { provider: llm.provider, default_model: llm.default_model };
}

export interface ResumoDoMolde {
  /** Quantas funções a empresa nova recebe. */
  readonly funcoes: number;
  /** Quantas o molde tem e ficam de fora (endpoint próprio ou provedor sem chave da instalação). */
  readonly deixadas: number;
  /** Os pares provedor/modelo copiados, com quantas funções usam cada um — mais usados primeiro. */
  readonly modelos: readonly { readonly provider: string; readonly model_id: string; readonly funcoes: number }[];
  readonly padrao: PadraoDoMolde | null;
}

/** O que a tela mostra antes de salvar: o que a próxima empresa vai receber deste molde. */
export function resumirMolde(funcoes: readonly FuncaoDoMolde[], llm: LlmDoMolde): ResumoDoMolde {
  const copiadas = funcoes.filter(funcaoCopiavel);
  const porPar = new Map<string, { provider: string; model_id: string; funcoes: number }>();
  for (const f of copiadas) {
    const chave = `${f.provider}|${f.model_id}`;
    const atual = porPar.get(chave);
    if (atual) atual.funcoes += 1;
    else porPar.set(chave, { provider: f.provider, model_id: f.model_id, funcoes: 1 });
  }
  return {
    funcoes: copiadas.length,
    deixadas: funcoes.length - copiadas.length,
    modelos: [...porPar.values()].sort(
      (a, b) => b.funcoes - a.funcoes || a.provider.localeCompare(b.provider) || a.model_id.localeCompare(b.model_id),
    ),
    padrao: padraoCopiavel(llm),
  };
}
