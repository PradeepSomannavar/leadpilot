
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";

export type TipoDeReenvio = "seguro" | "confirmar" | "nenhum";


export interface MensagemDoReenvio {
  organization_id: string;
  conversation_id: string;
  direction: string;
  sent_via: string;
  sent_by_user_id: string | null;
  type: string;
  body: string | null;
  status: string;
  error_code: string | null;
  media_storage_path: string | null;
  metadata: unknown;
  updated_at?: string | null;
}


export const QUEUED_PARADA_MS = 5 * 60 * 1000;

const TYPES_OF_MEDIA = new Set(["image", "audio", "video", "document", "sticker"]);


const FAILURE_SAFE = new Set([
  "storage_sign_failed",
  "channel_disabled",


  "131047",
  "131052",
  "131053",
  "131000",
]);


const FAILURE_WITHOUT_RESEND = new Set([
  "channel_archived",
  "missing_phone_number",


  MOTIVO_DO_PULO,

  "131026",
  // Limites de envio, de spam e de qualidade: um toque a mais é o que derruba o número.
  "131048",
  "131049",
  "131056",
  "130429",
  "368",
]);

export function reenvioDaMensagem(
  msg: MensagemDoReenvio,
  who: { userId: string | null | undefined; podeReenviarDeOutros: boolean; agora?: number },
): TipoDeReenvio {
  if (msg.direction !== "outbound" || !["user", "crm"].includes(msg.sent_via)) return "nenhum";
  if (!who.userId || (msg.sent_by_user_id !== who.userId && !who.podeReenviarDeOutros)) return "nenhum";

  const meta = (msg.metadata ?? {}) as Record<string, unknown>;
  const contentResendable =
    msg.type === "text"
      ? Boolean(msg.body)
      : TYPES_OF_MEDIA.has(msg.type) &&


        Boolean(msg.media_storage_path) &&
        isMediaPathOwnedBy(msg.media_storage_path ?? "", msg.organization_id, msg.conversation_id) &&
        meta.media_status !== "expired";
  if (!contentResendable) return "nenhum";

  if (msg.status === "failed") {
    const code = msg.error_code ?? "";
    if (FAILURE_SAFE.has(code)) return "seguro";
    if (FAILURE_WITHOUT_RESEND.has(code) || code.startsWith("pre_go_live")) return "nenhum";
    return "confirmar";
  }

  if (msg.status === "queued") {
    if (meta.queued_reason) return "seguro";


    if (!msg.updated_at) return "nenhum";
    const now = who.agora ?? Date.now();
    return now - new Date(msg.updated_at).getTime() >= QUEUED_PARADA_MS ? "confirmar" : "nenhum";
  }

  return "nenhum";
}
