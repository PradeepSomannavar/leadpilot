import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const RULE = "a0d00000-0000-4000-8000-000000000001";
const EXECUTION = "a0d10000-0000-4000-8000-000000000001";
export const RULE_NAME = "Separar o novo paciente por especialidade";

const tagLocal = (tag: string) => ({ type: "add_tag", config: { tags: [tag] } });

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(await db.from("automation_rules").delete().eq("organization_id", org).eq("id", RULE), "limpar regra");

  const created = timeAgo(15 * 24 * 60);
  assertNoError(
    await db.from("automation_rules").insert({
      id: RULE,
      organization_id: org,
      name: RULE_NAME,
      trigger_event: "lead.created",
      trigger_config: {},
      conditions: [],
      is_active: true,
      actions: [
        tagLocal("novo-paciente"),
        {
          type: "ai_decide",
          config: {
            custo_de_token: true,
            instrucao:
              "Leia o que o novo paciente escreveu e escolha a especialidade que ele procura. Na dúvida entre duas, escolha Nutrição.",
            opcoes: [
              { id: "nutricao", rotulo: "Nutrição", acao: tagLocal("nutricao") },
              { id: "fisioterapia", rotulo: "Fisioterapia", acao: tagLocal("fisioterapia") },
              { id: "odontologia", rotulo: "Odontologia", acao: tagLocal("odontologia") },
            ],
          },
        },
      ],
      run_count: 1,
      last_run_at: timeAgo(3 * 60),
      created_at: created,
      created_by_user_id: person.helena,
      last_change_actor_kind: "user",
      last_change_at: created,
    }),
    "regra com o passo A IA decide",
  );

  assertNoError(
    await db.from("automation_rule_runs").insert({
      id: EXECUTION,
      organization_id: org,
      rule_id: RULE,
      event_id: null,
      status: "partial",
      created_at: timeAgo(3 * 60),
      actions_result: [
        { type: "add_tag", status: "success", detail: {} },
        { type: "ai_decide", status: "skipped", detail: { reason: "ai_decide_desligado_na_empresa" } },
      ],
    }),
    "execução com o passo pulado",
  );
}
