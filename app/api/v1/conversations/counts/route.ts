/** GET /api/v1/conversations/counts — counts per inbox view (G4-02). */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { idsDosCanaisDesativados } from "@/lib/channels/desativado";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";
import { orgTemAutomatico } from "@/lib/ai/agents/org-tem-automatico";
import { comandosDaFila, comPreFiltroDoComando } from "@/lib/inbox/comando-da-conversa";
import { aplicarMarcadores, modoDeEtiqueta } from "@/lib/inbox/marcador-da-conversa";
import { createClient } from "@/lib/supabase/server";
import { idsDeContatosPessoais } from "../_handler";

export const dynamic = "force-dynamic";

/** A pair ready to become a predicate: column and value. */
export type FiltroDeContagem = readonly [column: string, value: string | boolean];

/** The AUXILIARY filters the list applied and that the count must apply too. */
export function filtrosAuxiliaresDaContagem(
  sp: URLSearchParams,
): FiltroDeContagem[] {
  const filters: FiltroDeContagem[] = [];
  const channel = sp.get("channel_session_id");
  if (channel) filters.push(["channel_session_id", channel]);
  // The assignee chosen by the manager. Only a user id (uuid) is accepted:
  const sector = sp.get("sector_id");
  if (sector && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sector)) {
    filters.push(["sector_id", sector]);
  }
  const assignee = sp.get("assigned_to");
  if (assignee && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignee)) {
    filters.push(["assigned_to_user_id", assignee]);
  }
  // The MARKER does not belong in this list, and not by oversight: it is not
  // EQUALITY on a column, it is an `or=` over TWO boxes — `conversations.tags` …
  return filters;
}

/** True when the count should request only unread conversations. */
export function contagemSoNaoLidas(sp: URLSearchParams): boolean {
  return sp.get("unread") === "true";
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supabase = await createClient();

  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const authUser = await loadAuthUser();
  const activeOrganization = await apiActiveOrganization(authUser, requestId);
  if (!activeOrganization.ok) return activeOrganization.response;
  const activeOrg = activeOrganization.org;
  if (!activeOrg) {
    return fail(
      "no_active_org",
      traduzir("No active organization.", authUser?.idioma ?? "en"),
      403,
      { requestId },
    );
  }

  const org = activeOrg.orgId;
  const sp = req.nextUrl.searchParams;
  const auxiliares = filtrosAuxiliaresDaContagem(sp);
  const soNaoLidas = contagemSoNaoLidas(sp);
  // ⚠️ The badge counts the SAME thing the list shows, so the marker is read
  // with `getAll` and `modo` travels along (#1274).
  const markers = sp.getAll("tag");
  const mode = modoDeEtiqueta(sp.get("modo")) ?? "e";

  // ⚠️ EVERY count is born here, and leaves here already with `organization_id`
  // AND the auxiliary filters. Inheriting removes the option to forget:
  const personalIds = await idsDeContatosPessoais(supabase, org);
  // A disabled channel never enters the inbox: the same cut as the list, so badge
  // and tab never diverge.
  const disabledIds = await idsDosCanaisDesativados(supabase, org);
  const countExact = (tabFilters: readonly FiltroDeContagem[] = auxiliares) => {
    let q = supabase
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org);
    if (disabledIds.length > 0) q = q.not("channel_session_id", "in", `(${disabledIds.join(",")})`);
    for (const [column, value] of tabFilters) q = q.eq(column, value);
    // The marker enters through the LIST rule — the same function, not a second one.
    q = aplicarMarcadores(q, markers, mode);
    if (personalIds.length > 0) q = q.not("contact_id", "in", `(${personalIds.join(",")})`);
    if (soNaoLidas) q = q.gt("unread_count_for_assignee", 0);
    return q;
  };

  // Mirrors tabToFilter (InboxLayout): unassigned = open queue with no owner;
  // mine = assigned to me and still OPEN; all = everything the user SEES.
  const automaticoDaOrg = await orgTemAutomatico(supabase, org);
  // The set of commands the Queue tab requests leaves here ONCE and serves both
  // ends:
  const queueCommands = comandosDaFila(automaticoDaOrg);

  // The "Mine" badge must count the SAME thing the tab lists (#2848):
  let participatedIds: string[] = [];
  try {
    const userParticipations = await supabase
      .from("conversation_participants")
      .select("conversation_id")
      .eq("organization_id", org)
      .eq("user_id", user.id)
      .is("left_at", null);
    participatedIds = (userParticipations.data ?? []).map((r) => r.conversation_id);
  } catch {
    participatedIds = [];
  }

  const [queue, autoTab, mine, all, closed, archived] = await Promise.all([
    // THE QUEUE IS NO LONGER "no owner + waiting status".
    comPreFiltroDoComando(
      countExact().in("comando_da_conversa", queueCommands),
      queueCommands,
    ),
    // The "Automatic" tab. It used to request `status='ai_handling'`, written by ONE
    // path only in production — which is why it stayed nearly empty.
    comPreFiltroDoComando(countExact().eq("comando_da_conversa", "automatico"), "automatico"),
    // Mine IGNORES the assignee chosen by the manager: the tab list requests
    // `assigned_to=me`, which wins over the choice.
    (participatedIds.length > 0
      ? countExact(auxiliares.filter(([column]) => column !== "assigned_to_user_id")).or(
          `assigned_to_user_id.eq.${user.id},id.in.(${participatedIds.join(",")})`,
        )
      : countExact(auxiliares.filter(([column]) => column !== "assigned_to_user_id")).eq(
          "assigned_to_user_id",
          user.id,
        ))
      .not("status", "in", `(${CONVERSATION_TERMINAL_STATUSES.join(",")})`),
    countExact(),
    // The "Closed" tab existed with NO number at all. In an old inbox, the number
    // is what tells the archive size — and its absence made the tab look like a …
    countExact().eq("status", "closed"),
    // The "Archived" tab (#923): the history folder, kept apart from "Closed" so
    // that archiving stays reversible and auditable without being confused with …
    countExact().eq("status", "archived"),
  ]);

  // The Inbox selector shows each queue with how many conversations it WAITS for —
  // the same predicate as the Queue tab (those waiting for a person), cut by sector.
  const semOFiltroDaTela = auxiliares.filter(([coluna]) => coluna !== "sector_id");
  const { data: orgQueues } = await supabase
    .from("attendant_sectors")
    .select("id")
    .eq("organization_id", org);
  const queueIds = ((orgQueues ?? []) as Array<{ id: string }>).map((f) => f.id);
  const contagensPorFila = await Promise.all(
    queueIds.map(async (idDaFila) => {
      const r = await countExact([...semOFiltroDaTela, ["sector_id", idDaFila] as const]).in(
        "comando_da_conversa",
        comandosDaFila(automaticoDaOrg),
      );
      // ONE queue failing does not take the screen down: its count comes out zero,
      // which is less bad than the whole inbox without numbers.
      return [idDaFila, r.count ?? 0] as const;
    }),
  );

  const firstError =
    queue.error ?? autoTab.error ?? mine.error ?? all.error ?? closed.error ?? archived.error;
  if (firstError) {
    return fail("internal_error", firstError.message, 500, { requestId });
  }

  return ok(
    {
      fila: queue.count ?? 0,
      automatico: autoTab.count ?? 0,
      // `unassigned` keeps answering, with the SAME value as `fila`. It is a
      // versioned `/api/v1/` route:
      unassigned: queue.count ?? 0,
      mine: mine.count ?? 0,
      all: all.count ?? 0,
      closed: closed.count ?? 0,
      archived: archived.count ?? 0,
      /** How many conversations WAIT for a person in each queue (#3876), per sector id. */
      por_fila: Object.fromEntries(contagensPorFila) as Record<string, number>,
    },
    { requestId },
  );
}
