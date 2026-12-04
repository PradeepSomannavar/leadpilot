import type { Page } from "@playwright/test";

const CEILING_OF_MESSAGES = 50;

export interface InstrumentoDaPagina {
  readonly erros: string[];
  readonly console: string[];
  encerrar(): void;
}

export function instalarInstrumento(page: Page): InstrumentoDaPagina {
  const errors: string[] = [];
  const console: string[] = [];
  const store = (list: string[], text: string): void => {
    if (list.length < CEILING_OF_MESSAGES) list.push(text);
  };

  const toError = (error: unknown): void => {
    store(errors, error instanceof Error ? error.message : String(error));
  };
  const toConsole = (message: unknown): void => {
    const m = message as { type?: () => string; text?: () => string };
    const type = typeof m.type === "function" ? m.type() : "?";
    const text = typeof m.text === "function" ? m.text() : String(message);
    store(console, `${type}: ${text}`);
  };

  page.on("pageerror", toError);
  page.on("console", toConsole);

  let open = true;
  return {
    erros: errors,
    console,
    encerrar(): void {
      if (!open) return;
      open = false;
      if (typeof page.removeListener === "function") {
        page.removeListener("pageerror", toError);
        page.removeListener("console", toConsole);
      }
    },
  };
}
