import type { EventHandler } from "@/lib/event-log/dispatcher";

import { pinoReintentoHandler } from "./zernio/pino-reintento.handler";

export const CONSUMIDORES_DOS_CANAIS: readonly EventHandler[] = [
  pinoReintentoHandler,
];
