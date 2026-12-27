/**
 * A ocupação do Google Agenda que a TELA da Agenda mostra — uma leitura só.
 *
 * ─── Por que este módulo existe ─────────────────────────────────────────────
 *
 * A mesma ocupação era lida em DOIS lugares, com a MESMA consulta copiada: a
 * semente do servidor (`app/app/agenda/page.tsx`) e a resposta da rota
 * (`app/api/v1/agenda/agendamentos/route.ts`). Duas cópias da mesma regra
 * divergem no dia em que só uma delas muda — é o defeito da issue #525.
 *
 * ─── O recorte é INTERSEÇÃO de intervalos ───────────────────────────────────
 *
 * O motor de disponibilidade (`fn_calendar_owner_google_busy_time`, migration
 * 0260) considera o compromisso ocupado quando `starts_at < fim AND ends_at >
 * inicio` — sobreposição real de intervalos. A tela comparava só o COMEÇO
 * (`starts_at >= inicio AND starts_at < fim`), então o compromisso que ATRAVESSA
 * o limite do recorte — 23:30 de ontem até 00:30 de hoje, pedindo o recorte de
 * hoje — sumia da grade enquanto o motor o recusava marcar: a tela mostrava
 * livre o horário que a marcação recusa. Quem mede os dois lados é
 * `tests/unit/calendar-slice-of-google-atravessa-the-limit.test.ts`.
 *
 * ─── O que o bloco devolvido descreve ───────────────────────────────────────
 *
 * A FATIA VISÍVEL dentro do recorte pedido. `GradeDaAgenda` atribui cada bloco à
 * coluna do dia pelo seu INÍCIO (`isSameDay(comeca, coluna)`): devolver o
 * instante cru de um evento que começa antes do recorte jogaria o bloco para
 * fora de toda coluna desenhada — a tela ficaria vazia de novo, agora por outro
 * motivo. Fatiar no limite do recorte é o que faz a tela desenhar a ocupação que
 * o motor já recusava.
 *
 * Mesma decisão do motor, um limite a mais: um compromisso que ACABA exatamente
 * no começo do recorte não ocupa nenhum minuto dele, e um que COMEÇA exatamente
 * no fim também não — as duas comparações são estritas.
 *
 * ─── O que fica de fora ─────────────────────────────────────────────────────
 *
 * `transparent` no Google é "livre": o evento existe e não ocupa. `cancelled`
 * não aconteceu. Trazer os dois como bloco diria que o horário está tomado
 * quando a própria pessoa marcou que não está — o mesmo filtro que a coleta do
 * motor aplica.
 *
 * ─── A ocupação é lida PELA FUNÇÃO, não pelo embed da sessão ─────────────────
 *
 * ⚠️ ESTE ARQUIVO JÁ LEU `calendar_selected_external_events` com o embed
 * `calendar_connections!inner`, pela SESSÃO de quem abriu a tela. A RLS de
 * `calendar_connections` (`calendar_connections_dono_ou_manager_read`, em
 * `supabase/baseline.sql`) só libera `user_id = auth.uid()` ou
 * `fn_role_at_least(organization_id, 'manager')` — então, para `viewer` e
 * `agent`, a conexão do colega fica escondida e a grade desenhava LIVRE todo
 * compromisso da dona. O motor de disponibilidade, não: ele pergunta a
 * `fn_calendar_owner_google_busy_time` (migration 0260), que é `security definer`
 * e entrega a ocupação a todo membro da organização. Resultado: o Atendente via
 * a vaga aberta, tentava marcar, e a marcação recusava — a tela discordava do
 * motor, e a frase que ele lia ("fora dos horários que você publicou") dizia o
 * motivo errado (issue #896, item 3).
 *
 * Agora a tela pergunta ONDE O MOTOR PERGUNTA. O que a leitura ganha, além do
 * papel: o `p_owner` é explícito, então a resposta não depende de QUEM OLHA — e
 * é isso que faz a mesma tela desenhar a mesma grade para o dono e para quem
 * atende.
 *
 * O preço é honesto e está declarado: são N chamadas (uma por dono) em vez de
 * uma consulta só. Quem chama passa a lista de donos — `donosDaAgenda()`, em
 * `lib/calendar/calendar-owners.ts`, é de onde ela vem no servidor.
 *
 * Os filtros de `transparent`/`cancelled` NÃO ficam do lado de lá: a função
 * devolve os dois campos e quem lê decide — é a mesma regra da coleta do motor
 * (`coletaOQueOcupa`), aplicada aqui em TypeScript.
 */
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
