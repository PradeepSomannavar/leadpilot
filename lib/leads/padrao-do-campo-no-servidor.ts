
import { createContext, Script } from "node:vm";

import type { TestaPadrao } from "@/lib/leads/padrao-do-campo";


export const PRAZO_DA_CONFERENCIA_MS = 100;

const context = createContext({ re: /$^/, texto: "" });
const check = new Script("re.test(texto)");

export const testaComPrazo: TestaPadrao = (re, text) => {
  context.re = re;
  context.texto = text;
  try {
    return check.runInContext(context, { timeout: PRAZO_DA_CONFERENCIA_MS }) === true;
  } catch (err) {
    if ((err as { code?: unknown }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null;
    throw err;
  }
};
