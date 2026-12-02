import { sentryScrubHooks } from "./scrub";

const HEADERS_OF_ADDRESS = ["forwarded", "-ip", "remote-", "via", "-user"];

const COLLECTION_RESTRICTED = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { deny: HEADERS_OF_ADDRESS },
    response: { deny: HEADERS_OF_ADDRESS },
  },
  httpBodies: [],
  urlQueryParams: { deny: HEADERS_OF_ADDRESS },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  stackFrameVariables: false,
};

export const opcoesDePrivacidade = {
  dataCollection: COLLECTION_RESTRICTED,
  ...sentryScrubHooks,
};
