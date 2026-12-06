import { scrubUrl, sentryScrubHooks, urlWithCredential } from "./scrub";

type RecordingEventLike = {
  data?: { tag?: unknown; payload?: unknown };
};
type PerformanceSpanPayload = { description?: unknown; data?: { previous?: unknown } };
type BreadcrumbPayload = Parameters<typeof sentryScrubHooks.beforeBreadcrumb>[0];

/** `beforeAddRecordingEvent` do `replayIntegration`. */
export function scrubRecordingEvent<T extends RecordingEventLike>(event: T): T {
  const payload = event.data?.payload;
  if (!payload || typeof payload !== "object") return event;
  if (event.data?.tag === "breadcrumb") {
    sentryScrubHooks.beforeBreadcrumb(payload as BreadcrumbPayload);
  } else if (event.data?.tag === "performanceSpan") {
    const span = payload as PerformanceSpanPayload;
    if (typeof span.description === "string") span.description = scrubUrl(span.description);
    if (span.data && typeof span.data.previous === "string") {
      span.data.previous = scrubUrl(span.data.previous);
    }
  }
  return event;
}

type ReplayEventLike = Parameters<typeof sentryScrubHooks.beforeSend>[0] & {
  type?: string;
  urls?: unknown;
};

export const replayEventWithoutRawUrl = {
  name: "ReplayEventSemUrlCrua",
  processEvent<T extends ReplayEventLike>(event: T): T {
    if (event.type !== "replay_event") return event;
    sentryScrubHooks.beforeSend(event);
    if (Array.isArray(event.urls)) {
      event.urls = event.urls.map((url) => (typeof url === "string" ? scrubUrl(url) : url));
    }
    return event;
  },
};

type OptionsOfReplay = { beforeAddRecordingEvent: typeof scrubRecordingEvent };

/**
 * As integrações de Replay para a página carregada em `urlDaPagina`: nenhuma
 * quando a URL carrega credencial (ver item 3 do cabeçalho).
 */
export function replayIntegrations<R>(
  urlOfPage: string,
  createReplay: (options: OptionsOfReplay) => R,
): Array<R | typeof replayEventWithoutRawUrl> {
  if (urlWithCredential(urlOfPage)) return [];
  return [createReplay({ beforeAddRecordingEvent: scrubRecordingEvent }), replayEventWithoutRawUrl];
}

/**
 * Na navegação do lado do cliente PARA uma página com credencial, o Replay para.
 * ponytail:
 */
export function stopReplayOnCredentialRoute(
  href: string,
  replay: { stop(): Promise<void> } | undefined,
): void {
  if (replay && urlWithCredential(href)) void replay.stop();
}
