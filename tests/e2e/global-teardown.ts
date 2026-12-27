import { clearE2EChannelSessions } from "../../scripts/cleanup-e2e-channel-sessions";

export default async function globalTeardown(): Promise<void> {
  const { removidas: removed } = await clearE2EChannelSessions();
  if (removed > 0) {
    console.info(`[e2e teardown] sessões de canal removidas: ${removed}`);
  }
}
