import type pg from "pg";
import type { ChannelAdapter } from "../agent-engine/channel-adapter";
import type { CrmEdgeConfig } from "../agent-engine/edge/crm/mcp-client";
import { WahaChannelAdapter } from "../agent-engine/edge/channel/waha-adapter";

export type RuntimeSendChannel = Pick<ChannelAdapter, "send">;

export function createRuntimeSendChannel(
  pool: pg.Pool,
  config: CrmEdgeConfig,
): RuntimeSendChannel {
  const adapter = new WahaChannelAdapter(pool, config);
  return { send: (input) => adapter.send(input) };
}
