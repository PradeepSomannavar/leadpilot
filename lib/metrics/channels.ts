


export interface RawChannelRow {
  channel_session_id: string;

  channel_name: string | null;

  channel: string | null;
  is_archived: boolean;
  conversations_handled: number;
  avg_first_response_seconds: number | null;
  sem_resposta: number;
}


export type ChannelRow = RawChannelRow;

export function buildRows(raw: RawChannelRow[] | null | undefined): ChannelRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((b) => typeof b.channel_session_id === "string" && b.channel_session_id.length > 0)
    .map((b) => ({
      ...b,
      channel_name:
        typeof b.channel_name === "string" && b.channel_name.trim().length > 0
          ? b.channel_name.trim()
          : null,
      avg_first_response_seconds:
        typeof b.avg_first_response_seconds === "number" ? b.avg_first_response_seconds : null,
      is_archived: b.is_archived === true,
      conversations_handled: Number(b.conversations_handled) || 0,
      sem_resposta: Number(b.sem_resposta) || 0,
    }))
    .sort(
      (a, b) =>
        b.conversations_handled - a.conversations_handled ||
        a.channel_session_id.localeCompare(b.channel_session_id),
    );
}


export function totalConversations(rows: ChannelRow[]): number {
  return rows.reduce((acc, l) => acc + l.conversations_handled, 0);
}

export function formatDuration(seconds: number | null): string {
  if (seconds == null) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${m}min` : `${m}min ${rest}s`;
}


export function channelLabel(row: ChannelRow, t: (text: string) => string): string {
  if (row.channel_name) return row.channel_name;
  return `${t("Channel")} ${row.channel_session_id.slice(0, 8)}`;
}
