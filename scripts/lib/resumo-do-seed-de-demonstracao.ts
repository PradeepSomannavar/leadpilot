




export interface ContagemDaRodada {

  existem: number;

  criadasAgora: number;
}

export interface EstadoDaDemonstracao {
  regras: ContagemDaRodada & { ligadas: number };
  execucoes: ContagemDaRodada;
  fluxo: { nome: string; ativo: boolean };
  inscricoes: ContagemDaRodada;
}


export const TELAS_DA_DEMONSTRACAO = [
  { tela: "Webhooks", rota: "/app/webhooks", abas: ["Automations", "Activity"] },
  { tela: "Follow-ups", rota: "/app/ai/followups", abas: ["Flows", "Queue"] },
] as const;

function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

function thisRound(c: ContagemDaRodada, singular: string, plural: string): string {
  return `${count(c.criadasAgora, singular, plural)} created this run`;
}

export function textoDoResumo(state: EstadoDaDemonstracao): string {
  const { regras: rules, execucoes: executions, fluxo: flow, inscricoes: enrollments } = state;
  const screens = TELAS_DA_DEMONSTRACAO.map(
    ({ tela: screen, rota: route, abas: tabs }) => `${screen} › tabs ${tabs.join(" and ")} (${route})`,
  ).join("; ");
  return (
    `\n✅ Automation and follow-up seed complete. Current state in the test organization:` +
    `\n   Automations: ${count(rules.existem, "demo rule", "demo rules")}, ` +
    `${count(rules.ligadas, "enabled", "enabled")} (${thisRound(rules, "rule", "rules")})` +
    `\n   Activity: ${count(executions.existem, "run", "runs")} in history ` +
    `(${thisRound(executions, "run", "runs")})` +
    `\n   Follow-ups: flow "${flow.nome}" ${flow.ativo ? "active" : "NOT active"}, ` +
    `${count(enrollments.existem, "enrollment", "enrollments")} (${thisRound(enrollments, "enrollment", "enrollments")})` +
    `\n   Where to look: ${screens}`
  );
}
