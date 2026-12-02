import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { replace, urlDaTela: urlOfScreen, toastFalso: toastFalse } = vi.hoisted(() => ({
  replace: vi.fn(),
  urlDaTela: { query: "" },
  toastFalso: Object.assign(vi.fn(), { success: vi.fn() }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(urlOfScreen.query),
}));


vi.mock("sonner", () => ({ toast: toastFalse }));

import {
  AvisoDaConexaoGoogle,
  CODIGOS_CONHECIDOS,
} from "@/app/app/agenda/_components/AvisoDaConexaoGoogle";


beforeEach(() => {
  vi.clearAllMocks();
  urlOfScreen.query = "";
});
afterEach(cleanup);

function openCalendarWith(query: string) {
  urlOfScreen.query = query;
  return render(<AvisoDaConexaoGoogle />);
}

type Range = { texto: string; acao: string; ofereceReconectar: boolean };


function rangeOf(query: string): Range | null {
  const { unmount } = openCalendarWith(query);
  const element = screen.queryByTestId("aviso-conexao-google");
  const read: Range | null = element
    ? {
        texto: element.textContent ?? "",
        acao: element.getAttribute("data-acao") ?? "",
        ofereceReconectar: screen.queryByTestId("reconectar") !== null,
      }
    : null;
  unmount();
  return read;
}

function warnedByToast(): boolean {
  return toastFalse.mock.calls.length + toastFalse.success.mock.calls.length > 0;
}

describe("Google connection warning — probe sees", () => {
  it("a known code draws banner with real text", () => {
    openCalendarWith("erro=permissao_incompleta");
    const range = screen.getByTestId("aviso-conexao-google");
    expect(
      range.textContent ?? "",
      "a faixa existe mas sai vazia: a pessoa vê um retângulo colorido sem " +
        "frase e continua sem saber por que a agenda não conectou",
    ).toMatch(/permiss/i);
    expect((range.textContent ?? "").length).toBeGreaterThan(60);
    expect(
      screen.getByRole("alert"),
      "sem role=alert quem usa leitor de tela não é avisado do que falhou",
    ).toBeTruthy();
  });

  it("without any parameters: nothing on the screen, and the URL is not rewritten", () => {


    openCalendarWith("");
    expect(screen.queryByTestId("aviso-conexao-google")).toBeNull();
    expect(
      replace,
      "reescrever a URL de quem só abriu a Agenda joga uma navegação " +
        "no histórico a cada visita, sem nada para limpar",
    ).not.toHaveBeenCalled();
  });
});

describe("Google connection warning — every outcome speaks", () => {
  it("no known code passes silently", async () => {


    expect(
      CODIGOS_CONHECIDOS.length,
      "a lista de códigos veio vazia — a varredura perdeu o export e todo " +
        "caso abaixo passaria sem exercitar nada",
    ).toBeGreaterThan(5);

    for (const code of CODIGOS_CONHECIDOS) {
      vi.clearAllMocks();
      const { unmount } = openCalendarWith(`erro=${code}`);
      const hasRange = screen.queryByTestId("aviso-conexao-google") !== null;
      if (!hasRange) {
        await waitFor(
          () =>
            expect(
              warnedByToast(),
              `o desfecho «${code}» volta para a Agenda sem faixa e sem aviso ` +
                `passageiro: a pessoa vê a tela de sempre e conclui que o clique ` +
                `em conectar não fez nada`,
            ).toBe(true),
          { timeout: 5_000 },
        );
      }
      unmount();
    }
  });

  it("every track that STAYS on the screen tells you the next step", () => {
    const faixas = CODIGOS_CONHECIDOS.map((code) => [code, rangeOf(`erro=${code}`)] as const)
      .filter((pair): pair is readonly [string, Range] => pair[1] !== null);

    expect(
      faixas.length,
      "nenhum código desenhou faixa: ou o componente parou de desenhar, ou a " +
        "varredura deixou de encontrá-la — nos dois casos as asserções abaixo " +
        "não mediram nada",
    ).toBeGreaterThan(0);

    for (const [code, range] of faixas) {
      expect(
        range.acao,
        `«${code}» ocupa o topo da Agenda sem dizer o que fazer: quem lê ` +
          `fecha o aviso, não conecta a agenda, e o compromisso marcado aqui ` +
          `nunca chega ao Google`,
      ).not.toBe("nenhuma");
    }
  });
});

describe("Google connection warning — the phrase is for those who don't program", () => {
  const VOCABULARY_THAT_CULPA = [
    /\bvocê (errou|falhou|esqueceu|não deveria)/i,
    /\bculpa\b/i,
    /\binválid[oa]/i,
    /\bincorret[oa]/i,
    /\bnão autorizad/i,
  ];

  it("no track dumps machine identifier on screen", () => {
    const faixas = CODIGOS_CONHECIDOS.map((code) => [code, rangeOf(`erro=${code}`)] as const)
      .filter((pair): pair is readonly [string, Range] => pair[1] !== null);
    expect(faixas.length, "varredura vazia: nada foi inspecionado").toBeGreaterThan(0);

    for (const [code, range] of faixas) {
      expect(
        range.texto,
        `«${code}» mostra nome de variável ou o código cru para o dono da ` +
          `clínica: ele não tem como agir sobre isso e a frase vira prova de ` +
          `que o sistema quebrou, não de que alguém cuida dele`,
      ).not.toMatch(/[A-Za-z0-9]_[A-Za-z0-9]/);
    }
  });

  it("no track blame whoever is using it", () => {
    const faixas = CODIGOS_CONHECIDOS.map((code) => [code, rangeOf(`erro=${code}`)] as const)
      .filter((pair): pair is readonly [string, Range] => pair[1] !== null);
    expect(faixas.length, "varredura vazia: nada foi inspecionado").toBeGreaterThan(0);

    for (const [code, range] of faixas) {
      for (const acusacao of VOCABULARY_THAT_CULPA) {
        expect(
          range.texto,
          `«${code}» acusa quem apenas clicou num botão; quem instalou o ` +
            `sistema é que precisa agir, e a pessoa passa a evitar o recurso`,
        ).not.toMatch(acusacao);
      }
    }
  });
});

describe("Google connection warning — each outcome in its own format", () => {
  it("success comes out at a temporary warning, not in a lane that needs to be closed", async () => {
    openCalendarWith("ok=agenda_conectada");
    expect(
      screen.queryByTestId("aviso-conexao-google"),
      "quem conectou com sucesso não tem nada a fazer; uma faixa fixa faria a " +
        "pessoa procurar um problema que não existe",
    ).toBeNull();
    await waitFor(() => expect(toastFalse.success).toHaveBeenCalled(), { timeout: 5_000 });
    expect(String(toastFalse.success.mock.calls[0]?.[0])).toMatch(/connected/i);
  });

  it("a `ok` that the screen doesn't recognize is still a success, never an error", async () => {
    openCalendarWith("ok=1");
    expect(
      screen.queryByTestId("aviso-conexao-google"),
      "um `ok` desconhecido caindo na faixa de falha diria 'não consegui " +
        "conectar' para quem acabou de conectar",
    ).toBeNull();
    await waitFor(() => expect(warnedByToast()).toBe(true), { timeout: 5_000 });
    const firstTitulo = String(
      toastFalse.success.mock.calls[0]?.[0] ?? toastFalse.mock.calls[0]?.[0],
    );
    expect(firstTitulo).toMatch(/connected/i);
  });

  it("canceling on the Google screen is not treated as a failure", async () => {
    openCalendarWith("erro=conexao_cancelada");
    expect(screen.queryByTestId("aviso-conexao-google")).toBeNull();
    await waitFor(() => expect(toastFalse).toHaveBeenCalled(), { timeout: 5_000 });
    expect(
      toastFalse.success,
      "dizer 'algo deu errado' a quem só mudou de ideia ensina a pessoa a " +
        "desconfiar dos avisos que, nas outras vezes, são verdadeiros",
    ).not.toHaveBeenCalled();
    expect(String(toastFalse.mock.calls[0]?.[0])).toMatch(/You canceled the connection\./i);
  });

  it("INSTALLATION problem does not offer a button that would not solve anything", () => {
    openCalendarWith("erro=google_nao_configurado");
    const range = screen.getByTestId("aviso-conexao-google");
    expect(range.getAttribute("data-acao")).toBe("falar_com_quem_instalou");
    expect(
      screen.queryByTestId("reconectar"),
      "oferecer 'conectar de novo' onde falta credencial da instalação põe a " +
        "pessoa num laço: cada clique volta ao mesmo aviso",
    ).toBeNull();
    expect(
      range.textContent ?? "",
      "sem dizer que não foi ela, a pessoa tenta consertar o que não está ao " +
        "alcance dela",
    ).toMatch(/it's nothing you did/i);
  });

  it("transient problem offers reconnect — the other side of the pair", () => {
    openCalendarWith("erro=retorno_nao_verificavel");
    const range = screen.getByTestId("aviso-conexao-google");
    expect(range.getAttribute("data-acao")).toBe("reconectar");
    expect(screen.getByTestId("reconectar").textContent).toMatch(/Connect again/i);
  });

  it("missing permission tells you what to do on the Google screen, not just that it was missing", () => {
    openCalendarWith("erro=permissao_incompleta");
    expect(
      screen.getByTestId("aviso-conexao-google").textContent ?? "",
      "sem dizer para manter as caixas marcadas, a segunda tentativa repete a " +
        "primeira e a agenda nunca sincroniza",
    ).toMatch(/keep the boxes checked/i);
  });
});

describe("Google connection warning — code the screen doesn't know", () => {
  const UNKNOWN = "segredo_indisponivel";

  it("does not draw empty box or show raw code", () => {
    openCalendarWith(`erro=${UNKNOWN}`);
    const range = screen.getByTestId("aviso-conexao-google");
    const text = range.textContent ?? "";
    expect(
      text.length,
      "faixa sem frase é pior que faixa nenhuma: a pessoa vê que algo falhou e " +
        "não recebe uma palavra sobre o quê",
    ).toBeGreaterThan(60);
    expect(
      text,
      "mostrar o código da query é exatamente o defeito que este componente " +
        "existe para consertar",
    ).not.toContain(UNKNOWN);
    expect(range.getAttribute("data-acao")).not.toBe("nenhuma");
  });

  it("says the rest of the agenda continues to work", () => {
    openCalendarWith(`erro=${UNKNOWN}`);
    expect(
      screen.getByTestId("aviso-conexao-google").textContent ?? "",
      "sem essa frase, um aviso vermelho no topo faz a pessoa parar de usar a " +
        "agenda inteira por causa de uma integração que ela nem tinha ainda",
    ).toMatch(/keeps working normally/i);
  });
});

describe("Google connection warning - URL does not repeat warning", () => {
  it("the parameter is cleared after handling", async () => {
    openCalendarWith("erro=retorno_incompleto");
    await waitFor(() =>
      expect(
        replace,
        "com o parâmetro na URL, um F5 (ou o voltar do navegador) ressuscita o " +
          "aviso de uma falha que já passou, e a pessoa acha que falhou de novo",
      ).toHaveBeenCalledWith("/app/agenda"),
    );
  });

  it("...and the banner DOES NOT disappear when the URL is cleared", () => {
    const { rerender } = openCalendarWith("erro=retorno_incompleto");
    expect(screen.getByTestId("aviso-conexao-google")).toBeTruthy();

    urlOfScreen.query = "";
    rerender(<AvisoDaConexaoGoogle />);

    expect(
      screen.queryByTestId("aviso-conexao-google"),
      "a faixa nasce e morre no mesmo ciclo: o próprio efeito apaga a query " +
        "que a alimenta, o aviso pisca, e a pessoa volta para a Agenda sem " +
        "saber que a conexão falhou",
    ).not.toBeNull();
  });

  it("closing the warning takes the banner off the screen", () => {
    openCalendarWith("erro=nao_consegui_guardar");
    fireEvent.click(screen.getByTestId("fechar-aviso-google"));
    expect(
      screen.queryByTestId("aviso-conexao-google"),
      "aviso que não fecha ocupa o topo da Agenda em toda visita até a pessoa " +
        "descobrir que precisa recarregar",
    ).toBeNull();
  });
});

describe("Google connection notice — the contract with whoever WRITES the code", () => {
  const ROUTES = [
    "app/api/v1/agenda/google/callback/route.ts",
    "app/api/v1/agenda/google/connect/route.ts",
  ];
  const DEBT_FROZEN = new Set(["sem_token_de_renovacao", "segredo_indisponivel"]);

  function codesWrittenByRoutes(): string[] {
    const achados = new Set<string>();
    for (const route of ROUTES) {
      const source = readFileSync(resolve(process.cwd(), route), "utf-8");
      for (const [, code] of source.matchAll(/voltar\("erro=([a-z_]+)"(?:,\s*[A-Za-z_$]+)?\)/g)) achados.add(code!);
      for (const [, code] of source.matchAll(/voltarComErro\("([a-z_]+)"(?:,\s*[A-Za-z_$]+)?\)/g)) achados.add(code!);
    }
    return [...achados];
  }

  it("route scanning sees the codes written there", () => {
    const written = codesWrittenByRoutes();
    expect(written).toContain("permissao_incompleta");
    expect(written).toContain("google_nao_configurado");
    expect(
      written.length,
      "a varredura perdeu o rastro dos redirects; o gate seguinte deixaria " +
        "passar qualquer código novo sem frase",
    ).toBeGreaterThan(8);
  });

  it("all code written by routes has a sentence on this screen", () => {
    const withoutPhrase = codesWrittenByRoutes().filter(
      (code) => !CODIGOS_CONHECIDOS.includes(code) && !DEBT_FROZEN.has(code),
    );
    expect(
      withoutPhrase,
      `estas rotas mandam a pessoa de volta com um código que a tela não sabe ` +
        `traduzir (${withoutPhrase.join(", ")}): ela recebe o texto genérico "tentar ` +
        `de novo costuma resolver", que em falha de instalação é um laço — cada ` +
        `tentativa termina no mesmo aviso`,
    ).toEqual([]);
  });
});
