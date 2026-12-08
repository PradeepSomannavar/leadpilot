import type { EventHandler } from "@/lib/event-log/dispatcher";

import { pinRetryHandler } from "./zernio/pino-reintento.handler";

export const CHANNEL_CONSUMERS: readonly EventHandler[] = [
  pinRetryHandler,
];
