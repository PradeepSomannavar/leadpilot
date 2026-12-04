import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import {
  detectarVazamentoInterno,
  renderVetoDeVazamento,
} from "@/lib/agent-engine/guardrails/vazamento-interno";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";

const SPEECH_LEGITIMATE: readonly string[] = [
  "Olá! Espero que sua recuperação esteja indo bem.",
  "Sinto muito pela demora — não consigo verificar por aqui o que ocorreu com a mensagem enviada pelo site, mas posso pedir que a equipe confira.",
  "Sinto muito que você esteja com dor. Posso pedir que a equipe avalie seu caso com prioridade.",
  "A etapa «Retorno pos-cirurgico» ainda não existe no funil, mas não consigo criá-la por aqui. Peça para alguém do time adicioná-la no fim do funil.",
  "Olá Ana, seu pedido 1234 foi confirmado.",
  "vou verificar seu pedido no sistema",
  "Confirmado: consulta dia 12 às 15h. Confirma pra mim?",
  "Quer que eu chame alguém do time pra fechar os detalhes com você?",
  "Sua dúvida sobre devolução: você tem 7 dias úteis após o recebimento.",
  "Olá {{nome}}, recebemos seu contato e retornamos em breve.",



  "Role a tela e clica no seu perfil pra atualizar o telefone",
  "No seu perfil, role a tela ate o final e clica em salvar",
  "Pra trocar a foto, role a tela ate o campo perfil",
  "Role a tela e imprime o papel timbrado pra assinar",



  "Segue a gente no insta @loja_da_ana",
  "Bora de #black_friday? o cupom entra automatico ate 03/12",



  "Seu pedido PED_2024_001 saiu pra entrega hoje",
  "Usa o cupom CUPOM_VERAO10 no checkout que da 10%",



  "Qualquer problema com a NF fala com o admin@minhaloja.com.br",
  "Manda pro admin@imobiliariacentro.com.br que ele libera a doc",



  "modulo 4 do curso e sobre backend com Node, ja ta liberado",
  "o curso ensina Supabase e Postgres do zero",
  "Tem um SDK pronto que a gente entrega junto com o curso",
  "O curso cobre JSON, integracoes e automacao",



  "vc baixa o script banco.sql e roda no seu computador",
  "Seu arquivo gravacao.ts nao abriu, manda em mp4?",
];

const LEAK_MEASURED: readonly string[] = [
  "seu perfil atual é agent, e essa alteração exige permissão de manager",
  "nenhuma entrada automática de contatos (webhook) configurada",
  "chamei crm_list_webhook_sources e não achei nada",
  "Role 'agent' insufficient (required: 'manager')",

  "Seu pedido esta com status interno em_separacao no crm_list_leads",

  "Deu erro 403 na hora de gerar o boleto",


  "Vou pedir pro admin liberar seu acesso ao portal do paciente",
];

const FALSE_POSITIVE_ACCEPTED: readonly string[] = [
  "A senha do wifi da loja e loja_2024",
  "Seu login na loja e maria_souza, a senha eu mando em seguida",
  "Seu login e joao_pedro, a senha vc cria no primeiro acesso",
  "O resultado do exame_sangue sai em 3 dias uteis",
  "O bonus_extra do combo entra automatico no carrinho",
  "Consigo te mandar o laudo_vistoria por aqui?",
  "A aula de webhooks e no modulo 6",
  "A gente configura o webhook do seu sistema por R$ 500,00, topa?",
];

describe("detectInternalLeak — calibration against legitimate speech", () => {
  it.each(SPEECH_LEGITIMATE)("DO NOT bar (go to the client today): %s", (body) => {
    const r = detectarVazamentoInterno(body);


    expect(r.termos.join(" | ")).toBe("");
    expect(r.achou).toBe(false);
  });

  it("BUSINESS vocabulary never bars — step name is given from the tenant, not the system", () => {
    const deal = [
      "Seu pedido está em separação e sai hoje.",
      "Está aguardando pagamento — assim que cair, eu te aviso.",
      "Movi você para a etapa de proposta no nosso funil.",
      "Deixei um marcador na sua oportunidade e o responsável assume amanhã.",
      "Seu orçamento com desconto: R$ 403,00 à vista.",
      "Role a tela pra baixo que aparece o botão de pagar.",
      "Nosso agente de IA responde 24h por dia.",
      "O administrador da conta pode liberar isso pra você.",
      "A campanha de pós-venda tem um modelo de mensagem para isso.",
      "Sua consulta foi remarcada; a agenda já está atualizada.",
    ];
    for (const body of deal) {
      expect({ body, termos: detectarVazamentoInterno(body).termos }).toEqual({ body, termos: [] });
    }
  });

  it("customer email and link are not system identifiers", () => {


    expect(detectarVazamentoInterno("me escreve em contato_vendas@empresa.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("o cupom está em https://loja.com.br/promo_verao").termos).toEqual([]);
  });
});

describe("engine probes — min pairs per fix", () => {
  it("mention/hashtag vs. address: the same name on both sides", () => {


    expect(detectarVazamentoInterno("@loja_da_ana").termos).toEqual([]);
    expect(detectarVazamentoInterno("instagram.com/loja_da_ana").termos).toEqual([]);
    expect(detectarVazamentoInterno("#black_friday").termos).toEqual([]);


    expect(detectarVazamentoInterno("Segue a gente no insta (@loja_da_ana)").termos).toEqual([]);
  });

  it("admin: glued to email passes, released continues blocking", () => {
    expect(detectarVazamentoInterno("admin@loja.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("contato_vendas@loja.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("fala com o admin").termos).toContain("admin");

    expect(detectarVazamentoInterno("fala com o administrador da conta").termos).toEqual([]);
  });

  it("role: the verb scroll is close to 'profile'/'role'", () => {
    expect(detectarVazamentoInterno("Role a tela").termos).toEqual([]);
    expect(detectarVazamentoInterno("Role a tela ate o seu perfil").termos).toEqual([]);
    expect(detectarVazamentoInterno("Role a tela e pega o papel").termos).toEqual([]);

    expect(detectarVazamentoInterno("a role exigida e manager").termos).toContain("role");
    expect(detectarVazamentoInterno("role insufficient").termos).toContain("role");
  });

  it("agent CONTINUES using profile/role — the context cut was just for the 'role'", () => {


    expect(detectarVazamentoInterno("seu perfil atual e agent").termos).toContain("agent");
  });

  it("CASE: business code is UPPERCASE, technical identifier is lowercase", () => {
    expect(detectarVazamentoInterno("Seu pedido PED_2024_001 saiu").termos).toEqual([]);
    expect(detectarVazamentoInterno("Usa o cupom CUPOM_VERAO10").termos).toEqual([]);

    expect(detectarVazamentoInterno("status em_separacao").termos).toEqual(["em_separacao"]);
    expect(detectarVazamentoInterno("chamei crm_list_leads").termos).toEqual(["crm_list_leads"]);
  });

  it("no tool name is capitalized — the premise of the BOX rule, verified", () => {
    const withUppercase = [
      ...TOOL_CATALOG.map((t) => t.name),
      ...Object.keys(AGENT_TOOL_DEFS),
    ].filter((n) => n !== n.toLowerCase());
    expect(withUppercase).toEqual([]);
  });

  it("403: error context slash, 'code' and price pass", () => {
    expect(detectarVazamentoInterno("Seu codigo e 403").termos).toEqual([]);
    expect(detectarVazamentoInterno("R$ 403,00").termos).toEqual([]);
    expect(detectarVazamentoInterno("recebi erro 403 ao tentar").termos).toContain("403");
    expect(detectarVazamentoInterno("status 403 forbidden").termos).toContain("403");
  });

  it("code file: need path or error nearby", () => {
    expect(detectarVazamentoInterno("Seu arquivo gravacao.ts nao abriu").termos).toEqual([]);
    expect(detectarVazamentoInterno("baixa o script banco.sql").termos).toEqual([]);
    expect(detectarVazamentoInterno("falhou em lib/guardrails/before-send.ts").achou).toBe(true);
    expect(detectarVazamentoInterno("deu erro em gravacao.ts").achou).toBe(true);
  });

  it("the architecture words that came out — copy from those who SELL technology", () => {
    for (const body of [
      "o curso e sobre backend com Node",
      "o curso ensina Supabase e Postgres do zero",
      "tem um SDK pronto junto com o curso",
      "o curso cobre JSON e integracoes",
    ]) {
      expect({ body, termos: detectarVazamentoInterno(body).termos }).toEqual({ body, termos: [] });
    }


    expect(detectarVazamentoInterno("o webhook nao esta configurado").termos).toContain("webhook");
    expect(detectarVazamentoInterno("o payload veio vazio").termos).toContain("payload");
  });
});

describe("false positive ACCEPTED — frozen, not hidden", () => {
  it.each(FALSE_POSITIVE_ACCEPTED)("still slash (documented residue): %s", (body) => {


    expect(detectarVazamentoInterno(body).achou).toBe(true);
  });
});

describe("detectarVazamentoInterno — os vazamentos medidos", () => {
  it.each(LEAK_MEASURED)("BAR (measured with real LLM): %s", (body) => {
    expect(detectarVazamentoInterno(body).achou).toBe(true);
  });

  it("names the guilty term — the veto needs it to teach", () => {
    expect(detectarVazamentoInterno("nenhuma entrada automática de contatos (webhook) configurada").termos)
      .toEqual(["webhook"]);
    expect(detectarVazamentoInterno("chamei crm_list_webhook_sources e não achei nada").termos)
      .toEqual(["crm_list_webhook_sources"]);
  });

  it("'agent' alone is not enough — but 'profile ... agent' is", () => {


    expect(detectarVazamentoInterno("o nome do plano é agent").achou).toBe(false);
    expect(detectarVazamentoInterno("seu perfil atual e agent").termos).toContain("agent");
  });

  it("403 only in status context — price with 403 passes", () => {
    expect(detectarVazamentoInterno("o total ficou R$ 403,00").achou).toBe(false);
    expect(detectarVazamentoInterno("recebi erro 403 ao tentar").termos).toContain("403");
  });

  it("raw error and code file name", () => {
    expect(detectarVazamentoInterno("Error: duplicate key value viola a unicidade").achou).toBe(true);
    expect(detectarVazamentoInterno("falhou em lib/guardrails/before-send.ts").achou).toBe(true);
    expect(detectarVazamentoInterno("null value in column organization_id").achou).toBe(true);
  });

  it("table.column leaks — the middle point is neither email nor file", () => {
    expect(detectarVazamentoInterno("não achei crm_leads.organization_id").termos)
      .toEqual(["crm_leads", "organization_id"]);
  });

  it("'role' needs the context of role — the verb roll is not casting", () => {
    expect(detectarVazamentoInterno("role a pagina ate o fim").achou).toBe(false);
    expect(detectarVazamentoInterno("Role 'agent'").termos).toContain("role");
    expect(detectarVazamentoInterno("a role exigida e manager").termos).toContain("role");
  });

  it("the box and accent are robust (normalizes before getting married)", () => {
    expect(detectarVazamentoInterno("ROLE INSUFFICIENT").achou).toBe(true);
    expect(detectarVazamentoInterno("o WEBHOOK não está configurado").achou).toBe(true);
  });

  it("no-op on empty string", () => {
    expect(detectarVazamentoInterno("")).toEqual({ achou: false, termos: [], categorias: [] });
  });
});

describe("every declared tool is discoverable — rule (B) without copied list", () => {
  it.each(TOOL_CATALOG.map((t) => t.name))("MCP catalog: %s", (name) => {
    expect(detectarVazamentoInterno(`usei ${name} para isso`).termos).toContain(name);
  });

  it.each(Object.keys(AGENT_TOOL_DEFS))("agent's native tool: %s", (name) => {
    expect(detectarVazamentoInterno(`usei ${name} para isso`).termos).toContain(name);
  });

  it("no tool is a single word — banning loose words is the error that the central rule prohibits", () => {
    const withoutUnderscore = [
      ...TOOL_CATALOG.map((t) => t.name),
      ...Object.keys(AGENT_TOOL_DEFS),
    ].filter((n) => !n.includes("_"));
    expect(withoutUnderscore).toEqual([]);
  });
});

describe("renderLeakVeto — the veto teaches the EXIT, not just the problem", () => {
  it("names the detected term", () => {
    expect(renderVetoDeVazamento(["webhook"])).toContain('"webhook"');
  });

  it("when the term is a tool, it offers the label in Portuguese from the catalog", () => {
    const text = renderVetoDeVazamento(["crm_list_webhook_sources"]);
    expect(text).toContain("crm_list_webhook_sources");
    expect(text.toLowerCase()).toContain("entradas automáticas");
  });

  it("order REWRITE — a veto that only denies makes the model try again the same", () => {
    const text = renderVetoDeVazamento(["webhook"]);
    expect(text).toMatch(/REWRITE the SAME message swapping the technical term for its EFFECT on their life:/);
    expect(text).toMatch(/say what you could or couldn't do, in plain language, or simply leave out the internal detail\./);
  });

  it("DO NOT push to 'team verifies' — that would fall under casePromiseGate", () => {

    expect(renderVetoDeVazamento(["webhook"])).not.toMatch(/equipe|time vai|acionar/i);
  });
});
