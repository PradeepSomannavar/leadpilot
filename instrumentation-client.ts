// This file configures the initialization of Sentry on the client.

import * as Sentry from "@sentry/nextjs";
import { resolveSentryDsn, isCommunityDsn, integracoesDoCliente } from "./lib/sentry/dsn";
import { opcoesDePrivacidade } from "./lib/sentry/privacidade";
import { integracoesDeReplay, pararReplayEmRotaComCredencial } from "./lib/sentry/replay";

const sentryDsn = resolveSentryDsn(
  typeof window !== "undefined" ? window.__PUBLIC_ENV__?.SENTRY_DSN : undefined,
);
const community = isCommunityDsn(sentryDsn);

Sentry.init({
  dsn: sentryDsn,



  integrations: (padraoDoSdk) => [
    ...integracoesDoCliente(padraoDoSdk, community),


    ...integracoesDeReplay(
      typeof window !== "undefined" ? window.location.href : "",
      Sentry.replayIntegration,
    ),
  ],



  tracesSampleRate: community ? 0 : 1,

  replaysSessionSampleRate: community ? 0 : 0.1,
  replaysOnErrorSampleRate: 1.0,


  ...opcoesDePrivacidade,
});

export function onRouterTransitionStart(href: string, navigationType: string): void {
  pararReplayEmRotaComCredencial(href, Sentry.getReplay());
  Sentry.captureRouterTransitionStart(href, navigationType);
}
