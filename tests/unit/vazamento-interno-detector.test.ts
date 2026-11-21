import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import {
  detectarVazamentoInterno,
  renderVetoDeVazamento,
} from "@/lib/agent-engine/guardrails/vazamento-interno";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";

const FALA_LEGITIMA: readonly string[] = [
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

  // `role` = imperativo de *rolar*, e o contexto que o habilitava trazia `perfil`/`papel`
  // — duas palavras portuguesas comuníssimas. Quatro mensagens, três nichos.
  "Role a tela e clica no seu perfil pra atualizar o telefone",
  "No seu perfil, role a tela ate o final e clica em salvar",
  "Pra trocar a foto, role a tela ate o campo perfil",
  "Role a tela e imprime o papel timbrado pra assinar",

  // MENÇÃO e HASHTAG: o descascamento de pontuação tirava o `@`/`#` antes da proteção de
  // endereço rodar. O @ do Instagram do cliente virava "identificador de sistema".
  "Segue a gente no insta @loja_da_ana",
  "Bora de #black_friday? o cupom entra automatico ate 03/12",

  // CÓDIGO DE NEGÓCIO em MAIÚSCULAS. Identificador técnico desta base é lowercase; código
  // que o cliente digita é gritado. A caixa era apagada antes da varredura.
  "Seu pedido PED_2024_001 saiu pra entrega hoje",
  "Usa o cupom CUPOM_VERAO10 no checkout que da 10%",

  // `admin` casando DENTRO do e-mail — as regras de texto rodam sobre o corpo inteiro, sem
  // a proteção por token que o snake_case tem.
  "Qualquer problema com a NF fala com o admin@minhaloja.com.br",
  "Manda pro admin@imobiliariacentro.com.br que ele libera a doc",

  // Quem VENDE tecnologia diz isso ao cliente dele. Mesma razão pela qual `api` nunca
  // entrou na lista de arquitetura.
  "modulo 4 do curso e sobre backend com Node, ja ta liberado",
  "o curso ensina Supabase e Postgres do zero",
  "Tem um SDK pronto que a gente entrega junto com o curso",
  "O curso cobre JSON, integracoes e automacao",

  // `.ts` é container de vídeo e `.sql` é material de curso. Sem caminho e sem erro por
  // perto, a extensão sozinha não prova origem interna.
  "vc baixa o script banco.sql e roda no seu computador",
  "Seu arquivo gravacao.ts nao abriu, manda em mp4?",
];

const VAZAMENTO_MEDIDO: readonly string[] = [
  "seu perfil atual é agent, e essa alteração exige permissão de manager",
  "nenhuma entrada automática de contatos (webhook) configurada",
  "chamei crm_list_webhook_sources e não achei nada",
  "Role 'agent' insufficient (required: 'manager')",
  // controle da regra (A): slug interno + nome de tool, ambos minúsculos, na mesma frase.
  "Seu pedido esta com status interno em_separacao no crm_list_leads",
  // controle do 403: `erro` continua habilitando o código de status.
  "Deu erro 403 na hora de gerar o boleto",
  // controle do `admin`: solto continua sendo papel de acesso. A saída em português —
  // "o administrador da conta pode liberar isso pra você" — está em FALA_LEGITIMA e passa.
  "Vou pedir pro admin liberar seu acesso ao portal do paciente",
];

const FALSO_POSITIVO_ACEITO: readonly string[] = [
  "A senha do wifi da loja e loja_2024",
  "Seu login na loja e maria_souza, a senha eu mando em seguida",
  "Seu login e joao_pedro, a senha vc cria no primeiro acesso",
  "O resultado do exame_sangue sai em 3 dias uteis",
  "O bonus_extra do combo entra automatico no carrinho",
  "Consigo te mandar o laudo_vistoria por aqui?",
  "A aula de webhooks e no modulo 6",
  "A gente configura o webhook do seu sistema por R$ 500,00, topa?",
];

describe("detectarVazamentoInterno — calibração contra fala legítima", () => {
  it.each(FALA_LEGITIMA)("NÃO barra (vai ao cliente hoje): %s", (body) => {
    const r = detectarVazamentoInterno(body);
    // A mensagem de erro carrega o termo culpado — sem ela, uma regressão aqui vira
    // "expected true to be false" e alguém gasta meia hora procurando qual palavra.
    expect(r.termos.join(" | ")).toBe("");
    expect(r.achou).toBe(false);
  });

  it("vocabulário de NEGÓCIO nunca barra — nome de etapa é dado do tenant, não do sistema", () => {
    const negocio = [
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
    for (const body of negocio) {
      expect({ body, termos: detectarVazamentoInterno(body).termos }).toEqual({ body, termos: [] });
    }
  });

  it("e-mail e link do cliente não são identificador de sistema", () => {
    // O underscore aqui é do endereço. Barrar um e-mail que o lead PEDIU é o
    // falso-positivo mais caro do conjunto.
    expect(detectarVazamentoInterno("me escreve em contato_vendas@empresa.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("o cupom está em https://loja.com.br/promo_verao").termos).toEqual([]);
  });
});

describe("sondas de mecanismo — pares mínimos por correção", () => {
  it("menção/hashtag vs. endereço: o mesmo nome dos dois lados", () => {
    // A incoerência que denunciou o bug: `@loja_da_ana` barrava e `instagram.com/loja_da_ana`
    // — o MESMO nome — passava. O `@` sumia no descascamento antes da proteção rodar.
    expect(detectarVazamentoInterno("@loja_da_ana").termos).toEqual([]);
    expect(detectarVazamentoInterno("instagram.com/loja_da_ana").termos).toEqual([]);
    expect(detectarVazamentoInterno("#black_friday").termos).toEqual([]);
    // A menção com pontuação em volta é o caso que o teste do token BRUTO segura sozinho:
    // aqui o token não COMEÇA com `@`, e o descascamento faria o `@` sumir de novo.
    expect(detectarVazamentoInterno("Segue a gente no insta (@loja_da_ana)").termos).toEqual([]);
  });

  it("admin: colado a e-mail passa, solto continua barrando", () => {
    expect(detectarVazamentoInterno("admin@loja.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("contato_vendas@loja.com.br").termos).toEqual([]);
    expect(detectarVazamentoInterno("fala com o admin").termos).toContain("admin");
    // "administrador" nunca casou, e continua sendo a saída em português que o veto pede.
    expect(detectarVazamentoInterno("fala com o administrador da conta").termos).toEqual([]);
  });

  it("role: o verbo rolar passa mesmo perto de 'perfil'/'papel'", () => {
    expect(detectarVazamentoInterno("Role a tela").termos).toEqual([]);
    expect(detectarVazamentoInterno("Role a tela ate o seu perfil").termos).toEqual([]);
    expect(detectarVazamentoInterno("Role a tela e pega o papel").termos).toEqual([]);
    // o que segura a ponta: os três vazamentos medidos trazem manager/insufficient/required.
    expect(detectarVazamentoInterno("a role exigida e manager").termos).toContain("role");
    expect(detectarVazamentoInterno("role insufficient").termos).toContain("role");
  });

  it("agent CONTINUA usando perfil/papel — o corte do contexto foi só do 'role'", () => {
    // Sabotagem óbvia seria cortar `perfil` dos dois de uma vez. Este é o vazamento
    // medido nº 1: sem `perfil` no contexto do `agent`, nenhuma outra regra o pega.
    expect(detectarVazamentoInterno("seu perfil atual e agent").termos).toContain("agent");
  });

  it("CAIXA: código de negócio é MAIÚSCULO, identificador técnico é minúsculo", () => {
    expect(detectarVazamentoInterno("Seu pedido PED_2024_001 saiu").termos).toEqual([]);
    expect(detectarVazamentoInterno("Usa o cupom CUPOM_VERAO10").termos).toEqual([]);
    // o mesmo formato, minúsculo, continua sendo pego — é o que separa os dois mundos.
    expect(detectarVazamentoInterno("status em_separacao").termos).toEqual(["em_separacao"]);
    expect(detectarVazamentoInterno("chamei crm_list_leads").termos).toEqual(["crm_list_leads"]);
  });

  it("nenhum nome de tool tem maiúscula — a premissa da regra da CAIXA, verificada", () => {
    const comMaiuscula = [
      ...TOOL_CATALOG.map((t) => t.name),
      ...Object.keys(AGENT_TOOL_DEFS),
    ].filter((n) => n !== n.toLowerCase());
    expect(comMaiuscula).toEqual([]);
  });

  it("403: contexto de erro barra, 'código' e preço passam", () => {
    expect(detectarVazamentoInterno("Seu codigo e 403").termos).toEqual([]);
    expect(detectarVazamentoInterno("R$ 403,00").termos).toEqual([]);
    expect(detectarVazamentoInterno("recebi erro 403 ao tentar").termos).toContain("403");
    expect(detectarVazamentoInterno("status 403 forbidden").termos).toContain("403");
  });

  it("arquivo de código: precisa de caminho ou de erro por perto", () => {
    expect(detectarVazamentoInterno("Seu arquivo gravacao.ts nao abriu").termos).toEqual([]);
    expect(detectarVazamentoInterno("baixa o script banco.sql").termos).toEqual([]);
    expect(detectarVazamentoInterno("falhou em lib/guardrails/before-send.ts").achou).toBe(true);
    expect(detectarVazamentoInterno("deu erro em gravacao.ts").achou).toBe(true);
  });

  it("as palavras de arquitetura que saíram — copy de quem VENDE tecnologia", () => {
    for (const body of [
      "o curso e sobre backend com Node",
      "o curso ensina Supabase e Postgres do zero",
      "tem um SDK pronto junto com o curso",
      "o curso cobre JSON e integracoes",
    ]) {
      expect({ body, termos: detectarVazamentoInterno(body).termos }).toEqual({ body, termos: [] });
    }
    // as que FICARAM, e por quê: `webhook` tem vazamento medido; as demais não têm
    // tradução de negócio nenhuma em pt-BR.
    expect(detectarVazamentoInterno("o webhook nao esta configurado").termos).toContain("webhook");
    expect(detectarVazamentoInterno("o payload veio vazio").termos).toContain("payload");
  });
});

describe("falso-positivo ACEITO — congelado, não escondido", () => {
  it.each(FALSO_POSITIVO_ACEITO)("ainda barra (resíduo documentado): %s", (body) => {
    // Se um destes PASSAR, ótimo — mas mova a frase para FALA_LEGITIMA e escreva por quê.
    // Um resíduo que some sem alguém decidir é uma regra que morreu sem ninguém notar.
    expect(detectarVazamentoInterno(body).achou).toBe(true);
  });
});

describe("detectarVazamentoInterno — os vazamentos medidos", () => {
  it.each(VAZAMENTO_MEDIDO)("BARRA (medido com LLM real): %s", (body) => {
    expect(detectarVazamentoInterno(body).achou).toBe(true);
  });

  it("nomeia o termo culpado — o veto precisa dele para ensinar", () => {
    expect(detectarVazamentoInterno("nenhuma entrada automática de contatos (webhook) configurada").termos)
      .toEqual(["webhook"]);
    expect(detectarVazamentoInterno("chamei crm_list_webhook_sources e não achei nada").termos)
      .toEqual(["crm_list_webhook_sources"]);
  });

  it("'agent' sozinho não basta — mas 'perfil ... agent' sim", () => {
    // A ressalva documentada: `\bagent\b` está a uma letra de "agente", a palavra mais
    // comum do domínio. Fora de contexto de papel ela cala mensagem legítima.
    expect(detectarVazamentoInterno("o nome do plano é agent").achou).toBe(false);
    expect(detectarVazamentoInterno("seu perfil atual e agent").termos).toContain("agent");
  });

  it("403 só em contexto de status — preço com 403 passa", () => {
    expect(detectarVazamentoInterno("o total ficou R$ 403,00").achou).toBe(false);
    expect(detectarVazamentoInterno("recebi erro 403 ao tentar").termos).toContain("403");
  });

  it("erro cru e nome de arquivo de código", () => {
    expect(detectarVazamentoInterno("Error: duplicate key value viola a unicidade").achou).toBe(true);
    expect(detectarVazamentoInterno("falhou em lib/guardrails/before-send.ts").achou).toBe(true);
    expect(detectarVazamentoInterno("null value in column organization_id").achou).toBe(true);
  });

  it("tabela.coluna vaza — o ponto do meio não é e-mail nem arquivo", () => {
    expect(detectarVazamentoInterno("não achei crm_leads.organization_id").termos)
      .toEqual(["crm_leads", "organization_id"]);
  });

  it("'role' precisa do contexto de papel — o verbo rolar não é vazamento", () => {
    expect(detectarVazamentoInterno("role a pagina ate o fim").achou).toBe(false);
    expect(detectarVazamentoInterno("Role 'agent'").termos).toContain("role");
    expect(detectarVazamentoInterno("a role exigida e manager").termos).toContain("role");
  });

  it("é robusto a caixa e acento (normaliza antes de casar)", () => {
    expect(detectarVazamentoInterno("ROLE INSUFFICIENT").achou).toBe(true);
    expect(detectarVazamentoInterno("o WEBHOOK não está configurado").achou).toBe(true);
  });

  it("no-op em string vazia", () => {
    expect(detectarVazamentoInterno("")).toEqual({ achou: false, termos: [], categorias: [] });
  });
});

describe("toda tool declarada é detectável — a regra (B) sem lista copiada", () => {
  it.each(TOOL_CATALOG.map((t) => t.name))("catálogo MCP: %s", (name) => {
    expect(detectarVazamentoInterno(`usei ${name} para isso`).termos).toContain(name);
  });

  it.each(Object.keys(AGENT_TOOL_DEFS))("tool nativa do agente: %s", (name) => {
    expect(detectarVazamentoInterno(`usei ${name} para isso`).termos).toContain(name);
  });

  it("nenhuma tool é palavra única — banir palavra solta é o erro que a regra central proíbe", () => {
    const semUnderscore = [
      ...TOOL_CATALOG.map((t) => t.name),
      ...Object.keys(AGENT_TOOL_DEFS),
    ].filter((n) => !n.includes("_"));
    expect(semUnderscore).toEqual([]);
  });
});

describe("renderVetoDeVazamento — o veto ensina a SAÍDA, não só o problema", () => {
  it("nomeia o termo detectado", () => {
    expect(renderVetoDeVazamento(["webhook"])).toContain('"webhook"');
  });

  it("quando o termo é uma tool, oferece o rótulo em português do catálogo", () => {
    const texto = renderVetoDeVazamento(["crm_list_webhook_sources"]);
    expect(texto).toContain("crm_list_webhook_sources");
    expect(texto.toLowerCase()).toContain("entradas automáticas");
  });

  it("manda REESCREVER — um veto que só nega faz o modelo tentar de novo igual", () => {
    const texto = renderVetoDeVazamento(["webhook"]);
    expect(texto).toMatch(/REWRITE the SAME message swapping the technical term for its EFFECT on their life:/);
    expect(texto).toMatch(/say what you could or couldn't do, in plain language, or simply leave out the internal detail\./);
  });

  it("NÃO empurra para 'a equipe verifica' — isso cairia no casePromiseGate", () => {
    // Veto que empurra o modelo para o veto seguinte não ensina, só adia o silêncio.
    expect(renderVetoDeVazamento(["webhook"])).not.toMatch(/equipe|time vai|acionar/i);
  });
});
