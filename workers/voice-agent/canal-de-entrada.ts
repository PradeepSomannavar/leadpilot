/**
 * Correlação entre o canal NATIVO do Asterisk e a linha de `voice_calls` de
 * uma ligação RECEBIDA.
 */
import { createHash } from "node:crypto";

/** Prefixo fixo: o mesmo `channel.id` sempre dá o mesmo UUID. */
const ESPACO = "voice-agent/audiosocket-de-entrada:";

/** UUID (formato v5: SHA-1 + versão/variante) do AudioSocket de uma ligação recebida. */
export function uuidDoAudioSocketDeEntrada(channelId: string): string {
  const b = createHash("sha1")
    .update(ESPACO + channelId)
    .digest()
    .subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * Valores de `asterisk_channel_id` que podem pertencer a um canal que o
 * Asterisk acabou de destruir:
 */
export function idsDaLinhaDoCanal(channelId: string): string[] {
  return [channelId, uuidDoAudioSocketDeEntrada(channelId)];
}
