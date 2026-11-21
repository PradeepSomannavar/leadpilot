/**
 * O que o Sentry COLETA, num ponto só, para os quatro `Sentry.init` (servidor,
 * edge, cliente e worker).
 */
import { sentryScrubHooks } from "./scrub";

// Lista do próprio guia para o "default do v10": casa por trecho do nome.
const CABECALHOS_DE_ENDERECO = ["forwarded", "-ip", "remote-", "via", "-user"];

const COLETA_RESTRITA = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { deny: CABECALHOS_DE_ENDERECO },
    response: { deny: CABECALHOS_DE_ENDERECO },
  },
  httpBodies: [],
  urlQueryParams: { deny: CABECALHOS_DE_ENDERECO },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  stackFrameVariables: false,
};

/**
 * Espalhe no `Sentry.init` de cada runtime. Coleta e scrub andam juntos de
 * propósito: um init que tenha um sem o outro é o buraco que o #1743 teria aberto.
 */
export const opcoesDePrivacidade = {
  dataCollection: COLETA_RESTRITA,
  ...sentryScrubHooks,
};
