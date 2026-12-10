import { z } from "zod";

const oneStrategy = (a: Record<string, unknown>) =>
  ["testid", "role", "rotulo", "placeholder", "texto", "css"].filter((k) => a[k] !== undefined).length === 1;
const MSG_STRATEGY = "o alvo precisa de exatamente UMA estratégia (testid, role, rotulo, placeholder, texto ou css)";

const SimpleTarget = z
  .object({
    testid: z.string().optional(),
    role: z.string().optional(),
    nome: z.string().optional(),
    rotulo: z.string().optional(),
    placeholder: z.string().optional(),
    texto: z.string().optional(),
    css: z.string().optional(),
    exato: z.boolean().optional(),
    literal: z.boolean().optional(),
    regex: z.boolean().optional(),
    n: z.number().int().min(0).optional(),
  })
  .strict();

export const Target = SimpleTarget.extend({
  dentro: SimpleTarget.refine(oneStrategy, { message: MSG_STRATEGY }).optional(),
})
  .strict()
  .refine(oneStrategy, { message: MSG_STRATEGY });
export type Target = z.infer<typeof Target>;

export const Action = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("click"), alvo: Target }).strict(),
  z.object({ acao: z.literal("hover"), alvo: Target }).strict(),
  z.object({ acao: z.literal("fill"), alvo: Target, valor: z.string() }).strict(),
  z.object({ acao: z.literal("press"), tecla: z.string(), alvo: Target.optional() }).strict(),
  z.object({ acao: z.literal("esperar"), ms: z.number().int().positive().max(10_000) }).strict(),
  z.object({ acao: z.literal("selecionar"), alvo: Target, opcao: z.string() }).strict(),
  z.object({ acao: z.literal("rolar"), alvo: Target }).strict(),
  z.object({ acao: z.literal("aguardar"), alvo: Target }).strict(),
]);
export type Action = z.infer<typeof Action>;

export const Highlight = z
  .object({
    alvo: Target,
    rotulo: z.string().min(1),
    tipo: z.enum(["caixa", "seta", "numero"]),
  })
  .strict();

export const Step = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    titulo: z.string().min(1),
    texto: z.string().min(1),
    dica: z.string().optional(),
    rota: z.string().startsWith("/").optional(),
    antes: z.array(Action).default([]),
    destaques: z.array(Highlight).default([]),
    clicar: Target.optional(),
  })
  .strict();
export type Step = z.infer<typeof Step>;

export const Lesson = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    titulo: z.string().min(1),
    objetivo: z.string().min(1),
    papel: z.enum(["admin", "manager", "agent"]),
    busca: z.array(z.string()).default([]),
    passos: z.array(Step).min(1),
  })
  .strict()
  .refine((l) => l.passos[0]?.rota !== undefined, { message: "o primeiro passo de uma lição precisa de rota" })
  .refine((l) => new Set(l.passos.map((p) => p.id)).size === l.passos.length, { message: "ids de passo repetidos" });
export type Lesson = z.infer<typeof Lesson>;

export const Module = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    titulo: z.string().min(1),
    tela: z.string().regex(/^\/(app|admin)\//),
    resumo: z.string().min(1),
    licoes: z.array(Lesson).min(1),
  })
  .strict()
  .refine((m) => new Set(m.licoes.map((l) => l.id)).size === m.licoes.length, { message: "ids de lição repetidos" });
export type Module = z.infer<typeof Module>;

export const LESSON_FILE_OF_MODULE: Readonly<Record<string, string>> = {
  "admin-cadastro": "admin-registration",
  "admin-cobranca": "admin-billing",
  "admin-configuracao": "admin-settings",
  "admin-destinos-internos": "admin-internal-destinations",
  "admin-extensoes": "admin-extensions",
  "admin-marca": "admin-branding",
  "admin-modulos": "admin-modules",
  "admin-sistema": "admin-system",
  "agenda": "calendar",
  "agentes": "agents",
  "alertas-da-ia": "ai-alerts",
  "app-no-celular": "app-in-mobile",
  "atividades": "activities",
  "atualizacao": "update",
  "automacoes": "automations",
  "aviso-de-agendamento": "appointment-notice",
  "aviso-no-whatsapp": "notice-in-whatsapp",
  "campanhas": "campaigns",
  "casos": "cases",
  "chamadas": "calls",
  "comandas": "service-orders",
  "conexoes": "connections",
  "conhecimento": "knowledge",
  "contatos": "contacts",
  "conversoes": "conversions",
  "credenciais": "credentials",
  "dados-externos": "external-data",
  "desempenho": "performance",
  "distribuicao-de-atendimento": "customer-service-distribution",
  "empresas": "companies",
  "equipe": "team",
  "etapas-do-funil": "pipeline-stages",
  "execucoes": "runs",
  "extensoes": "extensions",
  "financeiro": "finance",
  "fluxos-de-atendimento": "customer-service-flows",
  "funis": "pipelines",
  "importacoes": "imports",
  "marca": "branding",
  "memoria": "memory",
  "meta-ads-conexao": "meta-ads-connection",
  "meta-de-vendas": "sales-meta",
  "modelos-de-proposta": "proposal-templates",
  "notificacoes": "notifications",
  "organizacao": "organization",
  "perfil": "profile",
  "pessoas": "people",
  "plano-e-cobranca": "plan-and-billing",
  "planos-de-tarefa": "task-plans",
  "produtos": "products",
  "propostas": "proposals",
  "propostas-da-ia": "ai-proposals",
  "propostas-do-crm": "crm-proposals",
  "prospeccao": "prospecting",
  "provedores": "providers",
  "recursos-opcionais": "optional-features",
  "respostas-rapidas": "replies-quick",
  "roteadores": "routers",
  "seguranca": "security",
  "servidor-mcp-externo": "server-external-mcp",
  "tarefas": "tasks",
  "tipos-de-agendamento": "appointment-types",
  "uso-e-orcamento": "usage-and-budget",
};
export const MODULE_OF_LESSON_FILE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LESSON_FILE_OF_MODULE).map(([id, file]) => [file, id]),
);

export const SEED_FILE_OF_MODULE: Readonly<Record<string, string>> = {
  "admin-cadastro": "admin-registration",
  "admin-cobranca": "admin-billing",
  "admin-extensoes": "admin-extensions",
  "admin-modulos": "admin-modules",
  "agenda": "calendar",
  "alertas-da-ia": "ai-alerts",
  "atividades": "activities",
  "atualizacao": "update",
  "automacoes": "automations",
  "aviso-de-agendamento": "appointment-notice",
  "aviso-no-whatsapp": "notice-in-whatsapp",
  "campanhas": "campaigns",
  "casos": "cases",
  "chamadas": "calls",
  "comandas": "service-orders",
  "conexoes": "connections",
  "conhecimento": "knowledge",
  "contatos": "contacts",
  "conversoes": "conversions",
  "credenciais": "credentials",
  "dados-externos": "external-data",
  "desempenho": "performance",
  "distribuicao-de-atendimento": "customer-service-distribution",
  "empresas": "companies",
  "equipe": "team",
  "etapas-do-funil": "pipeline-stages",
  "execucoes": "runs",
  "extensoes": "extensions",
  "financeiro": "finance",
  "fluxos-de-atendimento": "customer-service-flows",
  "funis": "pipelines",
  "importacoes": "imports",
  "memoria": "memory",
  "meta-ads-conexao": "meta-ads-connection",
  "meta-de-vendas": "sales-meta",
  "modelos-de-proposta": "proposal-templates",
  "notificacoes": "notifications",
  "organizacao": "organization",
  "pessoas": "people",
  "plano-e-cobranca": "plan-and-billing",
  "planos-de-tarefa": "task-plans",
  "produtos": "products",
  "propostas": "proposals",
  "propostas-da-ia": "ai-proposals",
  "propostas-do-crm": "crm-proposals",
  "prospeccao": "prospecting",
  "recursos-opcionais": "optional-features",
  "respostas-rapidas": "replies-quick",
  "roteadores": "routers",
  "tarefas": "tasks",
  "tipos-de-agendamento": "appointment-types",
  "uso-e-orcamento": "usage-and-budget",
};
export const MODULE_OF_SEED_FILE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SEED_FILE_OF_MODULE).map(([id, file]) => [file, id]),
);

export const stepKey = (module: string, lesson: string, step: string) => `${module}--${lesson}--${step}`;
