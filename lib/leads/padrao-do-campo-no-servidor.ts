
import { createContext, Script } from "node:vm";

import type { TestPattern } from "@/lib/leads/padrao-do-campo";


export const CHECK_TIMEOUT_MS = 100;

const context = createContext({ re: /$^/, texto: "" });
const check = new Script("re.test(texto)");

export const testWithTimeout: TestPattern = (re, text) => {
  context.re = re;
  context.texto = text;
  try {
    return check.runInContext(context, { timeout: CHECK_TIMEOUT_MS }) === true;
  } catch (err) {
    if ((err as { code?: unknown }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null;
    throw err;
  }
};
