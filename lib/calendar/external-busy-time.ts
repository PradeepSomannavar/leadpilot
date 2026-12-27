import type { SupabaseClient } from "@supabase/supabase-js";

export interface ExternalCalendarBlock {
  id: string;
  donoId: string | null;
  iniciaEm: string;
  terminaEm: string;
}

export interface CalendarSlice {
  organizationId: string;
  de: string;
  ate: string;
}

export interface ExternalBusyTimeRead {
  blocos: ExternalCalendarBlock[];
  erro: string | null;
}

interface GoogleOccupancyRow {
  starts_at: string;
  ends_at: string;
  transparency?: string | null;
  status?: string | null;
  connection_status?: string | null;
}

const instant = (iso: string): number => new Date(iso).getTime();

const later = (a: string, b: string): string => (instant(a) >= instant(b) ? a : b);

const earlier = (a: string, b: string): string => (instant(a) <= instant(b) ? a : b);

export async function readExternalBusyTimes(
  supabase: SupabaseClient,
  slice: CalendarSlice,
  owners: readonly string[],
): Promise<ExternalBusyTimeRead> {
  if (owners.length === 0) return { blocos: [], erro: null };

  const reads = await Promise.all(
    owners.map(async (owner) => {
      const { data, error } = await supabase.rpc("fn_calendar_owner_google_busy_time", {
        p_org: slice.organizationId,
        p_owner: owner,
        p_de: slice.de,
        p_ate: slice.ate,
      });
      return { dono: owner, linhas: (data ?? []) as unknown as GoogleOccupancyRow[], error };
    }),
  );

  const failed = reads.find((reading) => reading.error);

  const blocks: ExternalCalendarBlock[] = reads
    .filter((reading) => !reading.error)
    .flatMap(({ dono: owner, linhas: rows }) =>
      rows
        .filter((row) => row.transparency !== "transparent" && row.status !== "cancelled")
        .map((row) => ({
          id: `${owner}:${sliceOf(row.starts_at, slice)}:${sliceUntil(row.ends_at, slice)}`,
          donoId: owner,
          //
          iniciaEm: sliceOf(row.starts_at, slice),
          terminaEm: sliceUntil(row.ends_at, slice),
        })),
    );

  blocks.sort((a, b) => instant(a.iniciaEm) - instant(b.iniciaEm));

  return { blocos: blocks, erro: failed?.error?.message ?? null };
}

const sliceOf = (start: string, slice: CalendarSlice): string =>
  new Date(later(start, slice.de)).toISOString();

const sliceUntil = (end: string, slice: CalendarSlice): string =>
  new Date(earlier(end, slice.ate)).toISOString();
