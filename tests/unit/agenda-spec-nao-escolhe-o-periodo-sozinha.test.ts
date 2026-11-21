import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const DIR_E2E = path.join(RAIZ, "tests/e2e");
const MODULO = path.join(DIR_E2E, "helpers/agenda-semana-integra.ts");

/** As funções que o módulo publica — chamar qualquer uma satisfaz a régua 2. */
const CHAMADAS = [
  "irParaASemanaSeguinte",
  "irParaASemanaDoCompromisso",
  "escolherDiaDesenhado",
  "escolherPrimeiroDiaCheio",
  "escolherUltimoDiaCheio",
];

const DISPENSADAS: Record<string, string> = {
  "agenda-primeira-pintura-no-fuso.spec.ts":
    "não escolhe dia nem bloco — mede QUAL SEMANA o servidor pinta antes da hidratação, e " +
    "por isso não pode navegar: `irParaASemanaSeguinte` precisa da página viva, que esta " +
    "spec desliga de propósito (bloqueia os pacotes da aplicação). O que ela lê das colunas " +
    "é a CHAVE do dia — comparada com a semana daquele fuso no mesmo instante —, nunca " +
    "disponibilidade: nenhuma asserção depende de haver vaga, de que dia é hoje ou da hora. " +
    "⚠️ A dispensa VENCE se ela passar a afirmar algo sobre horário livre ou bloco clicável.",
  "agenda-portao-de-hidratacao.spec.ts":
    "não escolhe dia nem bloco — ela mede o PORTÃO de hidratação do próprio módulo do " +
    "período (`aguardarGradeHidratada`), e por isso não pode passar por " +
    "`irParaASemanaSeguinte`: navegar exige justamente o que ela sabota. O que ela lê da " +
    "grade é a PRESENÇA das colunas que o servidor desenhou (`toBeAttached`), para provar " +
    "que a sabotagem deixou a página desenhada e morta em vez de vazia — nenhuma asserção " +
    "dela depende de haver vaga, de que dia é hoje ou de que horas são. " +
    "⚠️ A dispensa VENCE no instante em que ela afirmar qualquer coisa sobre horário livre, " +
    "bloco clicável ou dia escolhido: aí ela volta a medir o calendário, e precisa do módulo.",
  "agenda-kit-visual.spec.ts":
    "roda contra /vitrine-agenda, que PASSA o instante como fixture — é o padrão certo, " +
    "não a exceção: por isso ela clica num `dia-2026-08-28` fixo e segue verde com essa " +
    "data no passado do relógio real — e posterior ao agora da vitrine (26/08 14h37), " +
    "porque horário anterior ao agora não é agendável (#3774).",
  "agenda-papel-de-leitura.spec.ts":
    "não escolhe dia nem bloco — conta a EXISTÊNCIA da camada de marcação, que é o gesto " +
    "de escrita que o `viewer` não pode ter: `toHaveCount(0)` para quem só lê e `> 0` para " +
    "o atendente, na mesma tela e no mesmo banco. `CamadaDeMarcacao` desenha um `bloco-` " +
    "por célula de `CELULAS` em TODA coluna de dia sempre que `interacao` existe " +
    "(`components/agenda/GradeDaAgenda.tsx`), e `CELULAS` é constante " +
    "(`(ULTIMA_HORA - PRIMEIRA_HORA + 1) * 60 / PASSO_DA_CELULA_MIN`): a disponibilidade " +
    "mora em `data-livre`/`disabled`, não na presença do botão. As duas contagens, " +
    "portanto, não leem a semana desenhada nem a hora — o que o período muda é quantos " +
    "blocos são LIVRES, e esta spec não lê isso. " +
    "⚠️ A dispensa VENCE se a camada passar a desenhar só os horários livres: aí `> 0` " +
    "volta a medir o calendário, e a spec precisa de `irParaASemanaSeguinte`.",
};

function foraDoBrowser(fonte: string): string {
  let fora = "";
  let i = 0;
  for (;;) {
    const inicio = fonte.indexOf("page.evaluate(", i);
    if (inicio === -1) return fora + fonte.slice(i);
    fora += fonte.slice(i, inicio);
    let k = inicio + "page.evaluate".length;
    let nivel = 0;
    for (; k < fonte.length; k++) {
      if (fonte[k] === "(") nivel++;
      else if (fonte[k] === ")" && --nivel === 0) {
        k++;
        break;
      }
    }
    fora += "<browser>";
    i = k;
  }
}

function specsDeAgenda(): string[] {
  return readdirSync(DIR_E2E)
    .filter((f) => f.endsWith(".spec.ts"))
    .filter((f) => {
      const fonte = readFileSync(path.join(DIR_E2E, f), "utf8");
      const naAgenda = /\/app\/agenda|tela-agenda|painel-de-marcacao/.test(fonte);
      const escolhePeriodo =
        /\[data-testid\^="(dia|bloco|horario)-"\]|getByTestId\(`(dia|bloco|faixa)-/.test(fonte) ||
        /faixa-\$\{|confirmar-marcacao|crm_book_appointment/.test(fonte) ||
        /from "\.\/helpers\/agenda-semana-integra"/.test(fonte);
      return naAgenda && escolhePeriodo;
    });
}

describe("spec de agenda não escolhe o período sozinha", () => {
  it("a varredura ENCONTRA specs — uma lista vazia passaria por vacuidade", () => {
    expect(specsDeAgenda().length).toBeGreaterThanOrEqual(7);
  });

  it("toda spec que escolhe dia ou bloco na agenda passa pelo módulo do período", () => {
    const faltando: string[] = [];
    for (const spec of specsDeAgenda()) {
      if (spec in DISPENSADAS) continue;
      const fonte = readFileSync(path.join(DIR_E2E, spec), "utf8");
      const importa = /from "\.\/helpers\/agenda-semana-integra"/.test(fonte);
      const chama = CHAMADAS.some((f) => new RegExp(`\\b${f}\\(`).test(fonte));
      if (!importa || !chama) faltando.push(`${spec} (importa=${importa}, chama=${chama})`);
    }
    expect(
      faltando,
      "estas specs escolhem dia ou bloco na agenda sem passar por " +
        "`tests/e2e/helpers/agenda-semana-integra`. O período que elas pegarem será o de " +
        "HOJE, e hoje encolhe: 16 vagas às 9h, 2 às 16h, ZERO das 17h em diante e zero o " +
        "sábado inteiro. Use `irParaASemanaSeguinte` + `escolherDiaDesenhado` (quando a " +
        "asserção envolve a grade) ou `escolherPrimeiroDiaCheio` (quando é só o painel) — " +
        "ou declare a dispensa em DISPENSADAS, com o motivo.",
    ).toEqual([]);
  });

  it("o módulo do período não lê o relógio do processo", () => {
    const fonte = readFileSync(MODULO, "utf8");
    const semProsa = fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const noNode = foraDoBrowser(semProsa).match(/new Date\(|Date\.now\(/g) ?? [];
    expect(
      noNode,
      "o módulo passou a ler o relógio do processo. O período tem de sair do que a TELA " +
        "desenhou (`coluna-dia-…`) ou de um `page.evaluate`, que roda no relógio do browser — " +
        "senão o Node escolhe uma data e a tela desenha outra, e a divergência aparece uma " +
        "vez por dia, à meia-noite.",
    ).toEqual([]);
  });
});
