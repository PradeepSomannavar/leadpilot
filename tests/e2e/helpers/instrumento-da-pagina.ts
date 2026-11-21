import type { Page } from "@playwright/test";

/** Teto de mensagens por lista: instrumento que cresce sem limite vira o próprio vazamento. */
const TETO_DE_MENSAGENS = 50;

export interface InstrumentoDaPagina {
  /** Erros não tratados da página (`pageerror`) — o sinal de hidratação quebrada. */
  readonly erros: string[];
  /** Mensagens de console, no formato `tipo: texto`. */
  readonly console: string[];
  /** Libera os DOIS ouvintes. Idempotente: chamar duas vezes não estoura. */
  encerrar(): void;
}

export function instalarInstrumento(pagina: Page): InstrumentoDaPagina {
  const erros: string[] = [];
  const console: string[] = [];
  const guardar = (lista: string[], texto: string): void => {
    if (lista.length < TETO_DE_MENSAGENS) lista.push(texto);
  };

  const aoErro = (erro: unknown): void => {
    guardar(erros, erro instanceof Error ? erro.message : String(erro));
  };
  const aoConsole = (mensagem: unknown): void => {
    // `ConsoleMessage` tem `type()`/`text()`; o duck-typing é o que deixa o
    // dublê falso do teste de vazamento sem depender do Playwright de verdade.
    const m = mensagem as { type?: () => string; text?: () => string };
    const tipo = typeof m.type === "function" ? m.type() : "?";
    const texto = typeof m.text === "function" ? m.text() : String(mensagem);
    guardar(console, `${tipo}: ${texto}`);
  };

  pagina.on("pageerror", aoErro);
  pagina.on("console", aoConsole);

  let aberto = true;
  return {
    erros,
    console,
    encerrar(): void {
      if (!aberto) return;
      aberto = false;
      if (typeof pagina.removeListener === "function") {
        pagina.removeListener("pageerror", aoErro);
        pagina.removeListener("console", aoConsole);
      }
    },
  };
}
