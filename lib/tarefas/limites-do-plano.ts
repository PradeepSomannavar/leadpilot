/**
 * Os tetos do PLANO DE TAREFAS, num lugar só: o `planoSchema` de
 * `lib/tarefas/plano.ts` recusa por eles e a tela Tarefas › Planos os usa como …
 */
export const LIMITES_DO_PLANO = {
  nome: 120,
  descricao: 300,
  tituloDoPasso: 200,
  descricaoDoPasso: 1000,
  venceEmDias: 365,
  passos: 30,
  planos: 50,
} as const;
