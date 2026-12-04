/** `/healthz` + `/metrics` for the agent-engine worker. */
import http from "node:http";

import type pg from "pg";

import { prontidaoDoDrainDaIa } from "@/lib/agent-engine/edge/crm/drain";
import { sessionHealthMetrics } from "@/lib/agent-engine/edge/crm/session-watchdog";
import { prontidaoDoLacoDeEventLog } from "@/lib/event-log/drain-loop";
import { metricsSnapshot, profundidadeDaFilaViva } from "@/lib/agent-engine/obs/metrics";
import type { Logger } from "@/lib/agent-engine/obs/logger";


function errMsg(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return (message.split("\n", 1)[0] ?? "").slice(0, 300);
}

export function createHealthzServer(
  pool: pg.Pool,
  log: Logger,
  metricsWindowMs: number,
): http.Server {
  const respond = (response: http.ServerResponse, code: number, body: unknown): void => {
    response.writeHead(code, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const handle = async (req: http.IncomingMessage, response: http.ServerResponse): Promise<void> => {
    const route = (req.url ?? "").split("?", 1)[0];
    if (req.method !== "GET" || (route !== "/healthz" && route !== "/metrics")) {
      respond(response, 404, { error: "not_found" });
      return;
    }
    if (route === "/metrics") {
      try {
        respond(response, 200, await metricsSnapshot(pool, metricsWindowMs));
      } catch (err) {
        log.error("metrics: snapshot indisponível", { error: errMsg(err) });
        respond(response, 503, { status: "degraded", db: "error" });
      }
      return;
    }
    const uptime_s = Math.round(process.uptime());


    const ia_drain = prontidaoDoDrainDaIa();
    try {
      const queue = await profundidadeDaFilaViva(pool);
      const sessions = await sessionHealthMetrics(pool);

      if (ia_drain.parado) {


        respond(response, 503, {
          status: "degraded",
          db: "ok",
          queue,
          sessions,
          ia_drain,
          event_log_drain: prontidaoDoLacoDeEventLog(),
          uptime_s,
        });
        return;
      }
      respond(response, 200, {
        status: "ok",
        db: "ok",
        queue,
        sessions,
        ia_drain,
        event_log_drain: prontidaoDoLacoDeEventLog(),
        uptime_s,
      });
    } catch (err) {
      log.error("healthz: banco indisponível", { error: errMsg(err) });
      respond(response, 503, {
        status: "degraded",
        db: "error",
        queue: null,
        sessions: null,


        ia_drain,
        event_log_drain: prontidaoDoLacoDeEventLog(),
        uptime_s,
      });
    }
  };
  return http.createServer((req, response) => void handle(req, response));
}
