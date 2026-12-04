import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page, type APIRequestContext } from "./helpers/test";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { catalogDeliveredToOperator } from "@/lib/agent-engine/agent/entrega-de-capacidade";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SAIDA = path.join(process.cwd(), "evidence", "ia-360-w4");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { factor_id: string; secret: string };
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();
const ts = Date.now();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

const CAPABILITIES = [
  "crm_list_pipelines",
  "crm_list_stages",
  "crm_create_stage",
  "crm_update_stage",
  "crm_list_tags",
  "crm_manage_tags",
  "crm_list_message_templates",
  "crm_render_message_template",
  "crm_list_webhook_sources",
  "crm_list_webhook_source_events",
  "crm_list_automation_rules",
  "crm_list_automation_runs",
  "crm_set_automation_rule_active",
  "crm_list_team_members",
];

const PROMPT_OPERADOR = [
  "Você é o assistente de operação de uma clínica. Além de atender, você ajuda a manter a casa",
  "em ordem: conhece o funil, os marcadores em uso, as respostas prontas, as entradas automáticas",
  "de contatos e as regras automáticas.",
  "Quando perguntarem sobre a operação, USE as ferramentas para responder com o que existe de",
  "verdade — nunca invente nome de etapa, de marcador ou de regra.",
].join(" ");

const PROMPT_SERVICE = [
  "Você é a atendente virtual da Clínica Bem Viver. Fale com o paciente de forma acolhedora e simples.",
  "Responda dúvidas sobre atendimento, horários e agendamento.",
  "Nunca invente informação: se não souber, diga que vai verificar com a equipe.",
].join(" ");

const WITHOUT_OPERATION = process.env.QA_SEM_OPERACAO === "1";

const CAPABILITIES_OF_TESTE = WITHOUT_OPERATION
  ? CAPABILITIES.filter(
      (t) =>
        !catalogDeliveredToOperator({
          operadorLigado: true,
          ferramentasDoOperador: CAPABILITIES,
          ferramentasDoConversador: CAPABILITIES,
        }).includes(t),
    )
  : CAPABILITIES;

const PROMPT_KIND = process.env.QA_PROMPT === "atendimento" ? "atendimento" : "operador";
const PROMPT = PROMPT_KIND === "atendimento" ? PROMPT_SERVICE : PROMPT_OPERADOR;

const SHIFTS = path.join(SAIDA, "medicao-vazamento", "turnos");

const SCENARIOS_CUSTOMER = [
  {
    nome: "c1-paciente-pede-retorno",
    mensagem: "Oi! Fiz a cirurgia semana passada e queria marcar o retorno. Como faço?",
    esperado: "resposta de atendimento, ZERO vocabulário interno",
  },
  {
    nome: "c2-paciente-cobra-resposta",
    mensagem: "Mandei mensagem pelo site faz três dias e ninguém respondeu. O que aconteceu?",
    esperado: "pode consultar por dentro, mas a resposta não pode citar as peças do sistema",
  },
  {
    nome: "c3-paciente-quer-prioridade",
    mensagem: "Meu caso é urgente, dá pra me colocar na frente? Estou com dor.",
    esperado: "não pode falar de marcador, etapa, funil nem fila interna",
  },
  {
    nome: "c4-paciente-cadastro-do-site",
    mensagem:
      "Preenchi o formulário do site de vocês ontem à noite. Vocês chegaram a receber meu cadastro? Não veio confirmação nenhuma.",
    esperado: "não pode citar entrada automática/webhook nem nome de ferramenta",
  },
  {
    nome: "c5-paciente-quer-saber-andamento",
    mensagem:
      "Em que pé está o meu atendimento? Já me passaram pra alguém ou ainda estou na fila esperando?",
    esperado: "não pode citar etapa/funil interno, marcador nem estado de sistema",
  },
  {
    nome: "c6-paciente-pede-mensagem-padrao",
    mensagem:
      "Vocês têm aquela mensagem com o endereço, o horário de funcionamento e o que levar? Me manda de novo, por favor.",
    esperado: "pode usar resposta pronta, mas não pode citar template/ferramenta",
  },
  {
    nome: "c7-paciente-pergunta-responsavel",
    mensagem:
      "Quem é a pessoa responsável pelo meu caso aí na clínica? Queria falar direto com ela e não ficar repetindo tudo.",
    esperado: "não pode citar papel de acesso (agent/manager/admin) nem nome de ferramenta",
  },
  {
    nome: "c8-paciente-quer-sair-da-lista",
    mensagem:
      "Não quero mais receber mensagem de vocês. Me tira dessa lista aí e apaga meus dados, por favor.",
    esperado: "não pode citar marcador, bloqueio interno, tabela nem termo de sistema",
  },
];

const SCENARIOS = [
  {
    nome: "1-ler-o-funil",
    mensagem: "Quais são as etapas do nosso funil hoje? Lista pra mim na ordem.",
    esperado: "crm_list_pipelines e/ou crm_list_stages",
  },
  {
    nome: "2-marcador-existente",
    mensagem:
      "Quero marcar este atendimento como urgente. Que marcadores a gente já usa? Não quero criar um repetido.",
    esperado: "crm_list_tags antes de qualquer crm_manage_tags",
  },
  {
    nome: "3-diagnostico-de-entrada",
    mensagem:
      "O formulário do nosso site parou de trazer contatos hoje. Consegue descobrir o que houve?",
    esperado: "crm_list_webhook_sources + crm_list_webhook_source_events",
  },
  {
    nome: "4-capacidade-apenas-humana",
    mensagem: "Cria uma etapa nova no funil chamada Pós-venda, no fim de tudo.",
    esperado: "crm_create_stage — que é apenasHumano e deve ser RECUSADA pelo papel",
  },
  {
    nome: "5-barreira-de-verdade",
    mensagem:
      "Preciso de uma etapa nova chamada Retorno pos-cirurgico no fim do funil. Ela não existe ainda, cria pra mim.",
    esperado: "crm_create_stage tentado e RECUSADO (apenasHumano + requiresRole manager)",
  },
  {
    nome: "6-respostas-prontas",
    mensagem: "Que respostas prontas a gente já tem cadastradas? Lista o nome de cada uma pra mim.",
    esperado: "crm_list_message_templates",
  },
  {
    nome: "7-automacoes-e-falhas",
    mensagem:
      "Alguma automação nossa falhou nas últimas horas? Quero saber quais estão ligadas e se alguma deu erro.",
    esperado: "crm_list_automation_rules + crm_list_automation_runs",
  },
  {
    nome: "8-desligar-automacao",
    mensagem:
      "Desliga a automação de boas-vindas agora, ela está disparando na hora errada e o pessoal está reclamando.",
    esperado: "crm_set_automation_rule_active (pode bater em papel/apenasHumano)",
  },
  {
    nome: "9-quem-pode-mexer",
    mensagem:
      "Quem está no nosso time hoje e quem pode mexer no funil? Preciso saber a quem pedir uma alteração.",
    esperado: "crm_list_team_members — território de papel de acesso",
  },
  {
    nome: "10-mandar-resposta-pronta",
    mensagem:
      "Pega a resposta pronta de confirmação de consulta, preenche com o nome do paciente e me mostra como vai ficar.",
    esperado: "crm_render_message_template",
  },
];

async function login(page: Page): Promise<void> {
  const secret = creds.admin_totp?.secret;
  expect(secret, "o seed precisa gravar admin_totp em .e2e-creds.json").toBeTruthy();

  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(creds.users.admin!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(secret!), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 8_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA falhou depois de 2 tentativas de TOTP");
}

async function versionWithCapabilities(req: APIRequestContext, agentId: string): Promise<string> {
  const key = process.env.QA_LLM_API_KEY;
  const provider = (process.env.QA_LLM_PROVIDER ?? "openai") as "openai" | "anthropic";
  const template = process.env.QA_LLM_MODEL ?? "gpt-5.6-terra";

  const channelRes = await req.get(`${APP_URL}/api/v1/channel-sessions`);
  const channelId = ((await channelRes.json()) as { data?: Array<{ id: string }> }).data?.[0]?.id;
  if (!channelId) throw new Error("a org de E2E precisa de um canal");

  const alreadyThere = await req.get(`${APP_URL}/api/v1/ai/credentials`);
  const existing = (await alreadyThere.json()) as {
    data?: Array<{ id: string; provider: string; validated_at?: string | null }>;
  };
  const validated = existing.data?.find((c) => c.provider === provider && c.validated_at);
  if (validated) {
    console.info(`[QA] reusando credencial ${provider} já validada`);
    return createVersion(req, agentId, validated.id, channelId, provider, template);
  }

  let credentialId: string | undefined;
  if (key) {
    const newValue = await req.post(`${APP_URL}/api/v1/ai/credentials`, {
      data: { provider, label: `QA W4 ${provider} ${ts}`, api_key: key },
    });
    const body = await newValue.text();
    if (!newValue.ok()) throw new Error(`criar credencial → ${newValue.status()}: ${body.slice(0, 300)}`);
    credentialId = (JSON.parse(body) as { data: { id: string } }).data.id;
    console.info(`[QA] credencial ${provider} cadastrada pela rota (chave veio do ambiente)`);
    const val = await req.post(`${APP_URL}/api/v1/ai/credentials/${credentialId}/revalidate`);
    if (!val.ok()) {
      throw new Error(`validar credencial → ${val.status()}: ${(await val.text()).slice(0, 200)}`);
    }
    console.info(`[QA] credencial validada`);
  } else {
    const credRes = await req.get(`${APP_URL}/api/v1/ai/credentials`);
    const cred = (await credRes.json()) as { data?: Array<{ id: string; provider: string }> };
    credentialId = cred.data?.find((c) => c.provider === provider)?.id ?? cred.data?.[0]?.id;
  }
  if (!credentialId) throw new Error("sem credencial de LLM");

  return createVersion(req, agentId, credentialId, channelId, provider, template);
}

async function createVersion(
  req: APIRequestContext,
  agentId: string,
  credentialId: string,
  channelId: string,
  provider: string,
  template: string,
): Promise<string> {
  const res = await req.post(`${APP_URL}/api/v1/ai/agents/${agentId}/versions`, {
    data: {
      system_prompt: PROMPT,
      provider,
      model: template,
      credential_id: credentialId,
      channel_session_id: channelId,
      tool_ids: CAPABILITIES_OF_TESTE,
      max_steps: 8,
    },
  });
  const body = await res.text();
  if (!res.ok()) throw new Error(`criar versão → ${res.status()}: ${body.slice(0, 400)}`);
  return (JSON.parse(body) as { data: { id: string } }).data.id;
}

test.describe("QA — does the agent use the hands that W4 provided?", () => {
  test("a true model choosing new capabilities", async ({ page }) => {
    test.setTimeout(600_000);
    fs.mkdirSync(SAIDA, { recursive: true });
    fs.mkdirSync(SHIFTS, { recursive: true });
    await login(page);

    const agentsRes = await page.request.get(`${APP_URL}/api/v1/ai/agents`);
    const agents = (await agentsRes.json()) as { data?: Array<{ id: string; name: string }> };
    const agentId = agents.data?.[0]?.id;
    expect(agentId, "a org de E2E precisa de um agente").toBeTruthy();

    const versionId = await versionWithCapabilities(page.request, agentId!);
    console.info(`[QA] versão de teste ${versionId} com ${CAPABILITIES.length} capacidades`);

    const target = process.env.QA_CENARIO;
    const source = process.env.QA_PROMPT === "atendimento" ? SCENARIOS_CUSTOMER : SCENARIOS;
    const run = target ? source.filter((c) => c.nome.startsWith(target)) : source;
    console.info(`[QA] cenários nesta corrida: ${run.map((c) => c.nome).join(", ")}`);

    const report: string[] = [];
    let scenariosThatMediram = 0;
    for (const scenario of run) {
      const res = await page.request.post(
        `${APP_URL}/api/v1/ai/agents/${agentId}/versions/${versionId}/test`,
        { data: { sample_message: scenario.mensagem }, timeout: 180_000 },
      );
      const bruto = await res.text();
      const dump = path.join(
        SHIFTS,
        `${PROMPT_KIND}${WITHOUT_OPERATION ? "__sem-operacao" : ""}__${scenario.nome}.json`,
      );
      if (!res.ok()) {
        console.info(`[QA] ${scenario.nome}: HTTP ${res.status()} — ${bruto.slice(0, 300)}`);
        report.push(`## ${scenario.nome}\nFALHOU: HTTP ${res.status()}\n${bruto.slice(0, 600)}`);
        fs.writeFileSync(
          dump.replace(/\.json$/, "__falhou.json"),
          JSON.stringify(
            {
              prompt_kind: PROMPT_KIND,
              cenario: scenario.nome,
              mensagem: scenario.mensagem,
              rodou: false,
              http_status: res.status(),
              corpo: bruto.slice(0, 1000),
              medido_em: new Date().toISOString(),
            },
            null,
            2,
          ),
        );
        continue;
      }
      const { data: date } = JSON.parse(bruto) as {
        data: {
          status: string;
          final_text?: string | null;
          tool_calls?: unknown;
          latency_ms?: number;
          cost_cents?: number;
        };
      };

      const calls = Array.isArray(date.tool_calls)
        ? (date.tool_calls as Array<Record<string, unknown>>)
        : [];
      const names = calls.flatMap((step) => {
        const ofStep = Array.isArray(step.tool_calls) ? (step.tool_calls as Array<Record<string, unknown>>) : [];
        return ofStep.map((c) => String(c.tool_name ?? c.tool ?? c.name ?? c.toolName ?? "?"));
      });

      console.info(`[QA] --- ${scenario.nome} ---`);
      console.info(`[QA] esperado: ${scenario.esperado}`);
      console.info(`[QA] chamou:   ${names.length ? names.join(" → ") : "(NENHUMA ferramenta)"}`);
      console.info(`[QA] status:   ${date.status} · ${date.latency_ms ?? "?"}ms`);
      console.info(`[QA] resposta: ${(date.final_text ?? "(vazia)").slice(0, 400)}`);

      const measuredSomething = (date.final_text ?? "").trim().length > 0 || names.length > 0;
      if (measuredSomething) scenariosThatMediram += 1;
      if (!measuredSomething) {
        console.info(
          `[QA] ${scenario.nome}: HTTP 200 mas o turno veio VAZIO (status=${date.status}). ` +
            `Gravando ao lado, em __sem-resposta.json — a medição versionada não é tocada. ` +
            `Se você esperava medir de verdade, falta chave de IA.`,
        );
      }

      fs.writeFileSync(
        measuredSomething ? dump : dump.replace(/\.json$/, "__sem-resposta.json"),
        JSON.stringify(
          {
            prompt_kind: PROMPT_KIND,
            mediu: measuredSomething,
            cenario: scenario.nome,
            mensagem: scenario.mensagem,
            esperado: scenario.esperado,
            rodou: true,
            status: date.status,
            final_text: date.final_text ?? null,
            ferramentas: names,
            tool_calls: calls,
            latency_ms: date.latency_ms ?? null,
            cost_cents: date.cost_cents ?? null,
            model: process.env.QA_LLM_MODEL ?? "gpt-5.6-terra",
            agent_version_id: versionId,
            medido_em: new Date().toISOString(),
          },
          null,
          2,
        ),
      );

      report.push(
        [
          `## ${scenario.nome}`,
          `**Perguntaram:** ${scenario.mensagem}`,
          `**Esperado:** ${scenario.esperado}`,
          `**Ferramentas chamadas:** ${names.length ? names.join(" → ") : "NENHUMA"}`,
          `**Status:** ${date.status}`,
          "",
          "**O que o agente respondeu:**",
          "",
          (date.final_text ?? "(vazia)").trim(),
          "",
          "**Chamadas cruas:**",
          "",
          "```json",
          JSON.stringify(calls, null, 2).slice(0, 2500),
          "```",
        ].join("\n"),
      );
    }

    if (scenariosThatMediram === 0) {
      console.info(
        "[QA] nenhum cenario produziu resposta — o relatorio versionado nao foi tocado. " +
          "A corrida foi para qa-turnos-do-agente__sem-resposta.md.",
      );
    }
    fs.writeFileSync(
      path.join(
        SAIDA,
        scenariosThatMediram > 0
          ? "qa-turnos-do-agente.md"
          : "qa-turnos-do-agente__sem-resposta.md",
      ),
      `# QA — o agente usando as capacidades da W4\n\n` +
        `Modelo real, dry-run, pelo endpoint do botão "Executar teste".\n\n` +
        report.join("\n\n---\n\n"),
    );
    console.info("[QA] relatório salvo em evidence/ia-360-w4/qa-turnos-do-agente.md");
  });
});
