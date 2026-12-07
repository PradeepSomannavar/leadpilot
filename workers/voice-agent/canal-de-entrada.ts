



import { createHash } from "node:crypto";


const SPACE = "voice-agent/audiosocket-de-entrada:";


export function inboundAudioSocketUuid(channelId: string): string {
  const b = createHash("sha1")
    .update(SPACE + channelId)
    .digest()
    .subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}





export function channelRowIds(channelId: string): string[] {
  return [channelId, inboundAudioSocketUuid(channelId)];
}
