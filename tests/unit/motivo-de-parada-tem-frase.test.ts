import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { knownTechnicalError } from "@/lib/automation/resultado-para-recibo";

import {
  requirePhrases,
  describeStopReasonOccurrence,
  readReasonMap,
  producerLiterals,
  scanStopReasons,
  type SourceDeclaration,
} from "./helpers/motivos-de-parada";

const ROOT = join(__dirname, "..", "..");
const SCREEN = "app/app/webhooks/_components/ActivityTab.tsx";
const ROOT_OF_FIXTURES = "tests/fixtures/catraca-do-motivo-de-parada";


const AREAS_THAT_EMITEM = ["lib/automation"];

const HOW_CONSERTAR =
  "Conserto: uma linha no mapa MOTIVO_DA_PARADA em " +
  `${SCREEN}, no formato motivo: "frase em português", e a mesma frase em ` +
  'lib/i18n/dicionario.ts como "frase em português": { es: "frase en español" }. ' +
  "Se o motivo não deveria chegar à tela (identificador de wire), tire-o do `detail.reason`. " +
  "Confira com: pnpm test:unit tests/unit/motivo-de-parada-tem-frase.test.ts";

const ORIGENS: SourceDeclaration[] = [
  {
    arquivo: "lib/automation/actions/send-ai-message.ts",
    expressao: "guarda.reason",
    porque:
      "o veredito do guarda-do-contato é devolvido como `reason` do resultado; os códigos possíveis são varridos no produtor declarado ao lado",
    produtor: { arquivo: "lib/automation/guarda-do-contato.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-whatsapp.ts",
    expressao: "guarda.reason",
    porque:
      "mesma guarda compartilhada da ação de IA: o código do bloqueio chega pelo `reason` do resultado, e o produtor é o mesmo arquivo",
    produtor: { arquivo: "lib/automation/guarda-do-contato.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-whatsapp.ts",
    expressao: "MOTIVO_DO_PULO",
    porque:
      "#3813 — a escolha `nao_enviar` (\"quando o contato tiver horário marcado\") devolve o pulo pelo `reason` do resultado; o código possível é um só e está escrito em `MOTIVO_DO_PULO`, no produtor declarado ao lado",
    produtor: { arquivo: "lib/calendar/escolha-no-envio.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-ai-message.ts",
    expressao: "MOTIVO_DO_PULO",
    porque:
      "a irmã de IA devolve o MESMO código de pulo por compromisso na agenda (#3813), pelo `reason` do resultado; a constante é uma e mora no produtor declarado ao lado",
    produtor: { arquivo: "lib/calendar/escolha-no-envio.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-whatsapp.ts",
    expressao: "classificada.motivo",
    porque:
      "a recusa da mídia que não é imagem nem PDF (#2734) chega à tela pelo `error` do resultado; o motivo é a frase de gente que o produtor escreve, e o produtor é varrido ao lado",
    produtor: { arquivo: "lib/messaging/media/midia-com-legenda.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-ai-message.ts",
    expressao: "acesso.motivo",
    porque:
      "o pré-go-live do canal devolve `motivo` quando o número não pode ser testado; os códigos possíveis vêm do produtor declarado ao lado",
    produtor: { arquivo: "lib/ai/elegibilidade/consulta-pre-go-live.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-ai-message.ts",
    expressao: "gerado.reason",
    porque:
      "o texto gerado pelo agente devolve `reason` quando não há versão publicada ou o modelo não devolveu texto; o resultado o usa nos dois canais (detalhe e erro)",
    produtor: { arquivo: "lib/agent-engine/agent/abordagem-de-formulario.ts" },
  },
  {
    arquivo: "lib/automation/actions/assign-owner.ts",
    expressao: "elegibilidade.motivo",
    porque:
      "#3804 — o vínculo de quem vai receber virou UMA régua (`conferirElegibilidade`), usada pelo modo fixo de sempre e por cada elo do destino dinâmico; os dois códigos que ela devolve (`user_not_in_org`, `invalid_owner`) estão escritos no tipo `Elegibilidade` deste mesmo arquivo, têm frase no mapa desde a #2041/#3514, e o produtor varrido ao lado é o próprio arquivo",
    produtor: { arquivo: "lib/automation/actions/assign-owner.ts" },
  },
  {
    arquivo: "lib/automation/actions/create-task.ts",
    expressao: "resultado.codigo",
    porque:
      "a recusa da tarefa (sem alvo, sem dono, título vazio, falha de gravação) chega à tela pelo `reason` do resultado; os códigos possíveis são quatro e estão escritos no tipo ResultadoDaTarefa",
    produtor: { arquivo: "lib/tarefas/criar-tarefa.ts" },
  },
  {
    arquivo: "lib/automation/actions/define-sector.ts",
    expressao: "resultado.motivo",
    porque:
      "#3881 — a recusa da régua do setor (conversa encerrada, setor de outra organização, setor escolhido por uma pessoa) chega à tela pelo `error` do resultado; os códigos possíveis estão escritos no tipo RecusaDoSetor, em lib/customer-service/setor-da-conversa.ts, e a frase que o operador lê é a do mapa MOTIVO_DA_PARADA — o detalhe da recusa não leva `explicacao`, que venceria a tradução",
    produtor: { arquivo: "lib/customer-service/setor-da-conversa.ts" },
  },
  {
    arquivo: "lib/automation/actions/apply-task-plan.ts",
    expressao: "resultado.codigo",
    porque:
      "a recusa do PLANO de tarefas (#1752 — plano inexistente, sem alvo, sem dono, título vazio, falha de gravação) chega à tela pelo `reason` do resultado; os códigos possíveis estão escritos no tipo CodigoDaAplicacao",
    produtor: { arquivo: "lib/tarefas/plano.ts" },
  },
  {
    arquivo: "lib/automation/actions/ai-decide.ts",
    expressao: "decisao.motivo",
    porque:
      "a resposta da IA que não virou escolha (JSON vazio, sem JSON, escolha ausente ou fora do conjunto) chega aos dois canais pelo `reason` da decisão; os códigos possíveis são escritos no tipo MotivoDaDecisao, no produtor declarado ao lado",
    produtor: { arquivo: "lib/automation/decider.ts" },
  },
  {
    arquivo: "lib/automation/actions/notify-team.ts",
    expressao: "motivo",
    porque:
      "o resumo vazio devolve o motivo por `resumoVazio(motivo)`, e ele chega à tela como `reason` do resultado; os códigos possíveis são os literais do próprio arquivo, varridos no produtor declarado ao lado",
    produtor: { arquivo: "lib/automation/actions/notify-team.ts" },
  },
  {
    arquivo: "lib/automation/actions/notify-team.ts",
    expressao: "bloqueio",
    porque:
      "o bloqueio vem de `motivoDeBloqueioDoCanal(canal)` (arquivado, pausado, desligado, sem provedor, sem texto livre) e é devolvido como `reason` do resultado",
    produtor: { arquivo: "lib/automation/actions/notify-team.ts" },
  },
  {
    arquivo: "lib/automation/actions/send-email.ts",
    expressao: "para.motivo",
    porque:
      "o veredito do destinatário (sem contato, bloqueado, opt-out, sem e-mail, responsável sem e-mail) chega à tela pelo `reason` do resultado; os códigos possíveis são escritos nos retornos de `resolverDestinatario`, no próprio produtor",
    produtor: { arquivo: "lib/automation/actions/send-email.ts" },
  },
];

describe("the phrase map and the code that emits the reasons cannot diverge", () => {
  const map = readReasonMap(ROOT, SCREEN);
  const scan = scanStopReasons({ raizDoProjeto: ROOT, raizes: AREAS_THAT_EMITEM });
  const billing = requirePhrases(scan, map, ORIGENS, ROOT);

  const reasonsMap = [...map.keys()];

  it("scanning truly sees — the green below is not emptiness", () => {
    expect(scan.arquivosVarridos, "nenhum arquivo varrido: o caminho das ações mudou?").toBeGreaterThan(
      10,
    );
    expect(
      scan.resultados,
      "nenhum resultado de ação encontrado: a regra deixou de casar com o produto",
    ).toBeGreaterThan(30);
    expect(map.size, "o mapa MOTIVO_DA_PARADA saiu da tela").toBeGreaterThan(5);

    expect(
      scan.literais.map((o) => o.motivo),
      "a ação assign_owner deixou de emitir membro_indeterminado",
    ).toContain("membro_indeterminado");
  });

  it("no reason issued by the actions reaches the screen without phrase on the map", () => {
    const withoutPhrase = describeStopReasonOccurrence(billing.faltando);
    expect(
      billing.faltando.length,
      `${billing.faltando.length} motivo(s) sem frase: quem opera lê o CÓDIGO cru na aba Atividade.\n` +
        `${withoutPhrase}\n${HOW_CONSERTAR}`,
    ).toBe(0);
  });

  it("no dynamic origin of reason without declaration in ORIGINS", () => {
    const withoutDeclaration = billing.dinamicasSemDeclaracao.map(
      (d) => `${d.arquivo}:${d.linha} → ${d.expressao} (canal ${d.canal})`,
    );
    expect(
      withoutDeclaration,
      `${withoutDeclaration.length} motivo(s) que a guarda não sabe cobrar: declare a origem em ORIGENS, ` +
        `neste arquivo, com o \`porque\` escrito e o produtor varrido.\n  ${withoutDeclaration.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every reason with a phrase survives the receipt (it is in CODIGOS_DAS_ACOES)", () => {
    const emitidos = [
      ...scan.literais,
      ...ORIGENS.flatMap((o) => (o.produtor ? producerLiterals(ROOT, o.produtor.arquivo) : [])),
    ];
    const deleted = emitidos.filter((o) => map.has(o.motivo) && !knownTechnicalError(o.motivo));
    expect(
      deleted.length,
      `${deleted.length} motivo(s) com frase que o recibo troca por internal_error:\n` +
        `${describeStopReasonOccurrence(deleted)}\nConserto: acrescente o código a CODIGOS_DAS_ACOES em ` +
        "lib/automation/resultado-para-recibo.ts.",
    ).toBe(0);
  });

  it("declaration that the code no longer uses is red — the list only shrinks", () => {
    expect(billing.declaracoesQuebradas).toEqual([]);
  });

  it("no phrase in the map is empty (present key is not enough)", () => {
    const empty = reasonsMap.filter((reason) => (map.get(reason) ?? "").trim().length < 10);
    expect(
      empty,
      `frase vazia ou curta demais para ${empty.length} motivo(s) do mapa: a tela mostraria nada.`,
    ).toEqual([]);
  });
});

describe("ratchet tooth: the fixture tests both sides", () => {
  const map = readReasonMap(ROOT, SCREEN);

  it("GREEN fixture passes: motif with phrase on the map and ending that brings the phrase itself", () => {
    const scan = scanStopReasons({
      raizDoProjeto: ROOT,
      raizes: [`${ROOT_OF_FIXTURES}/verde`],
    });
    expect(
      scan.arquivosVarridos,
      "a fixture verde não foi varrida: o caminho mudou?",
    ).toBe(1);
    expect(
      scan.resultados,
      "a fixture verde não produziu resultado de ação: a regra sob teste não foi exercitada",
    ).toBe(2);
    expect(requirePhrases(scan, map, [], ROOT).faltando).toEqual([]);
  });

  it("RED fixture fails new motif without phrase, with file:line", () => {
    const scan = scanStopReasons({
      raizDoProjeto: ROOT,
      raizes: [`${ROOT_OF_FIXTURES}/vermelha`],
    });
    const missing = requirePhrases(scan, map, [], ROOT).faltando;
    expect(missing.map((o) => o.motivo).sort()).toEqual([
      "motivo_novo_sem_frase",
      "outro_motivo_sem_frase",
    ]);
    for (const incident of missing) {
      expect(incident.arquivo).toBe(`${ROOT_OF_FIXTURES}/vermelha/acao.ts`);
      expect(incident.linha, "a linha do motivo tem de apontar para o arquivo da fixture").toBeGreaterThan(
        0,
      );
    }

    expect(HOW_CONSERTAR).toContain(SCREEN);
    expect(HOW_CONSERTAR).toContain("lib/i18n/dicionario.ts");
    expect(HOW_CONSERTAR).toContain("pnpm test:unit");
  });
});
