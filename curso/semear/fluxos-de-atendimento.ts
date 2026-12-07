import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const flowId = (n: number) => `f1c00100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FLOWS = [1, 2].map(flowId);

type Question = {
  id: string;
  rotulo: string;
  key: string;
  pergunta: string;
  tipo: "text" | "date" | "select" | "cpf";
  obrigatoria?: false;
  opcoes?: string[];
  sugerido?: string;
};

function graph(triggers: string[], questions: Question[], end: Record<string, unknown>) {
  const nodes = [
    { id: "inicio", type: "trigger", label: demo("Start"), config: {} },
    ...questions.map((p) => ({
      id: p.id,
      type: "collect",
      label: demo(p.rotulo),
      config: {
        key: p.key,
        label: demo(p.pergunta),
        type: p.tipo,
        required: p.obrigatoria ?? true,
        permite_correcao: true,
        ...(p.opcoes ? { options: p.opcoes } : {}),
        ...(p.sugerido ? { question: demo(p.sugerido) } : {}),
      },
    })),
    { id: "fim", type: "end", label: demo("End"), config: end },
  ].map((inValue, i) => ({ ...inValue, position: { x: i * 280, y: 0 } }));
  return {
    nodes: nodes,
    edges: nodes.slice(1).map((inValue, i) => ({
      id: `e-${nodes[i]!.id}-${inValue.id}`,
      source: nodes[i]!.id,
      target: inValue.id,
      priority: 0,
      condition: { type: "always" },
    })),
    settings: { max_tentativas_pergunta: 3, gatilhos: triggers.map((g) => demo(g)), expira_em_horas: 48 },
  };
}

export async function clear(c: Context) {
  assertNoError(await c.db.from("followup_flow_pointers").delete().eq("organization_id", c.org).in("id", FLOWS), "limpar roteiros");
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { chave: "MODULO_FLUXOS_DE_ATENDIMENTO", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: person.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Fluxos de atendimento",
  );
  await clear(c);

  const SCRIPTS = [
    {
      n: 1,
      nome: "Primeira consulta · cadastro do paciente",
      publicar: true,
      atualizado: timeAgo(3 * 24 * 60),
      grafo: graph(
        ["primeira consulta", "primeira vez", "paciente novo"],
        [
          { id: "cpf", rotulo: "CPF", key: "cpf", pergunta: "Qual é o seu CPF?", tipo: "cpf" },
          { id: "nascimento", rotulo: "Date of birth", key: "data_nascimento", pergunta: "Qual é a sua data de nascimento?", tipo: "date" },
          {
            id: "convenio",
            rotulo: "Convênio",
            key: "convenio",
            pergunta: "Vai usar convênio ou particular?",
            tipo: "select",
            opcoes: [demo("Particular"), "Unimed", "Bradesco Saúde", "SulAmérica"],
          },
          {
            id: "motivo",
            rotulo: "Motivo da consulta",
            key: "motivo_consulta",
            pergunta: "O que está te incomodando?",
            tipo: "text",
            obrigatoria: false,
            sugerido: "Para eu já avisar o profissional: o que está te incomodando?",
          },
        ],
        {
          outcome: "converted",
          ao_finalizar: { tipo: "ia", prompt: demo("Agradeça e ofereça os horários livres desta semana para a primeira avaliação.") },
        },
      ),
    },
    {
      n: 2,
      nome: "Convênio · conferir a carteirinha",
      publicar: false,
      atualizado: timeAgo(5 * 60),
      grafo: graph(
        ["carteirinha", "guia do convênio"],
        [
          { id: "carteirinha", rotulo: "Número da carteirinha", key: "carteirinha", pergunta: "Qual é o número da sua carteirinha?", tipo: "text" },
          { id: "validade", rotulo: "Validade", key: "validade_carteirinha", pergunta: "Até quando a carteirinha vale?", tipo: "date" },
        ],
        { outcome: "converted", ao_finalizar: { tipo: "nada" } },
      ),
    },
  ];

  for (const r of SCRIPTS) {
    assertNoError(
      await db.from("followup_flow_pointers").insert({
        id: flowId(r.n), organization_id: org, name: demo(r.nome), surface: "atendimento",
        trigger_config: { kind: "manual" }, draft_graph: r.grafo,
      }),
      `roteiro ${r.nome}`,
    );
    if (r.publicar) {
      requireValue(
        await db.rpc("fn_publish_followup_flow_version", { p_org: org, p_pointer: flowId(r.n), p_graph: r.grafo, p_created_by: person.helena }),
        `publicar ${r.nome}`,
      );
    }
    assertNoError(await db.from("followup_flow_pointers").update({ updated_at: r.atualizado }).eq("id", flowId(r.n)), `data de ${r.nome}`);
  }
}
