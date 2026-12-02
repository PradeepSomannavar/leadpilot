export type ChannelSessionRef =
  | { provider: "waha"; waha_session_name: string }
  | { provider: "meta_cloud"; meta_phone_number_id: string }
  | { provider: "zernio" | "zernio_social"; zernio_account_id: string }
  | { provider: "datafy"; datafy_phone_number_id: string }
  | { provider: "telegram"; telegram_bot_id: string };

export const CHANNEL_SESSION_REF_COLUMNS =
  "provider, waha_session_name, meta_phone_number_id, zernio_account_id, datafy_phone_number_id, telegram_bot_id";

export function resolveSessionRef(session: ChannelSessionRef): string {
  switch (session.provider) {
    case "meta_cloud":
      return session.meta_phone_number_id;
    case "datafy":
      return session.datafy_phone_number_id;
    case "waha":
      return session.waha_session_name;
    case "telegram":
      return session.telegram_bot_id;
    case "zernio_social":
    case "zernio":
      return session.zernio_account_id;
  }
}
