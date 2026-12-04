import type { SupabaseClient } from "@supabase/supabase-js";

import { listGoogleRules, type GoogleConversionRule } from "./regras-google";

export const PERIODS = ["hoje", "24h", "7d", "30d", "tudo"] as const;
export type Period = (typeof PERIODS)[number];

export const STATUSES = ["todas", "entregue", "falha", "aguardando", "nao_enviado"] as const;
export type Status = (typeof STATUSES)[number];

export const WAITING_REASONS = [
  "aguardando_processamento",
  "nova_tentativa_agendada",
  "reprocessamento_solicitado",
] as const;

export interface HistoryFilters {
  periodo: Period;
  situacao: Status;
  evento: string;
  plataforma: "" | "google_ads" | "meta_ads";
  busca: string;
  pagina: number;
}

export const PAGE_SIZE = 50;

export interface HistoryRow {
  id: string;
  leadId: string;
  tituloDoLead: string | null;
  plataforma: string;
  evento: string;
  status: string;
  motivo: string | null;
  detalhe: string | null;
  eventoId: string | null;
  protocolo: string | null;
  acaoGoogle: string | null;
  valorCentavos: number | null;
  moeda: string | null;
  ocorridoEm: string | null;
  tentadoEm: string;
}

export function rowStatus(status: string, reasonLocal: string | null): Status {
  if (status === "sent") return "entregue";
  if (status === "error") return "falha";
  if (status === "processing") return "aguardando";
  if (reasonLocal && (WAITING_REASONS as readonly string[]).includes(reasonLocal)) return "aguardando";
  return "nao_enviado";
}

export function periodStart(period: Period, now: Date = new Date()): string | null {
  const h = 60 * 60 * 1000;
  switch (period) {
    case "hoje": {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d.toISOString();
    }
    case "24h":
      return new Date(now.getTime() - 24 * h).toISOString();
    case "7d":
      return new Date(now.getTime() - 7 * 24 * h).toISOString();
    case "30d":
      return new Date(now.getTime() - 30 * 24 * h).toISOString();
    default:
      return null;
  }
}

export function readFilters(raw: Record<string, string | undefined>): HistoryFilters {
  const one = <T extends string>(list: readonly T[], v: string | undefined, defaultLocal: T): T =>
    v && (list as readonly string[]).includes(v) ? (v as T) : defaultLocal;
  const event = raw.evento ?? "";
  return {
    periodo: one(PERIODS, raw.periodo, "30d"),
    situacao: one(STATUSES, raw.situacao, "todas"),
    evento: /^(Purchase|QualifiedLead|LeadSubmitted|(Meta)?Etapa:[0-9a-f-]{36})$/.test(event)
      ? event
      : "",
    plataforma: one(["", "google_ads", "meta_ads"] as const, raw.plataforma, ""),
    busca: (raw.busca ?? "")
      .replace(/[^\p{L}\p{N} .@+-]/gu, "")
      .trim()
      .slice(0, 60),
    pagina: Math.max(1, Math.min(1000, Number.parseInt(raw.pagina ?? "1", 10) || 1)),
  };
}

export async function readHistory(
  admin: SupabaseClient,
  organizationId: string,
  filters: HistoryFilters,
  nowLocal: Date = new Date(),
): Promise<{ linhas: HistoryRow[]; total: number }> {
  let q = admin
    .from("ad_conversion_dispatches")
    .select(
      "id, lead_id, platform, event_name, status, reason, detail, event_id, remote_request_id, google_action_id, value_cents, currency, event_occurred_at, attempted_at, crm_leads!inner(title)",
      { count: "exact" },
    )
    .eq("organization_id", organizationId);

  q = q.eq("crm_leads.organization_id", organizationId);

  const start = periodStart(filters.periodo, nowLocal);
  if (start) q = q.gte("attempted_at", start);
  if (filters.evento) q = q.eq("event_name", filters.evento);
  if (filters.plataforma) q = q.eq("platform", filters.plataforma);
  if (filters.busca) q = q.ilike("crm_leads.title", `%${filters.busca}%`);
  switch (filters.situacao) {
    case "entregue":
      q = q.eq("status", "sent");
      break;
    case "falha":
      q = q.eq("status", "error");
      break;
    case "aguardando":
      q = q.or(
        `status.eq.processing,and(status.eq.skipped,reason.in.(${WAITING_REASONS.join(",")}))`,
      );
      break;
    case "nao_enviado":
      q = q.eq("status", "skipped").not("reason", "in", `(${WAITING_REASONS.join(",")})`);
      break;
  }

  const of = (filters.pagina - 1) * PAGE_SIZE;
  const { data, count, error } = await q
    .order("attempted_at", { ascending: false })
    .range(of, of + PAGE_SIZE - 1);
  if (error) throw new Error("Couldn't read the sending history.");

  const rows = ((data ?? []) as unknown[]).map((rawLocal) => {
    const l = rawLocal as {
      id: string;
      lead_id: string;
      platform: string;
      event_name: string;
      status: string;
      reason: string | null;
      detail: string | null;
      event_id: string | null;
      remote_request_id: string | null;
      google_action_id: string | null;
      value_cents: number | null;
      currency: string | null;
      event_occurred_at: string | null;
      attempted_at: string;
      crm_leads: { title: string | null } | Array<{ title: string | null }> | null;
    };
    const lead = Array.isArray(l.crm_leads) ? l.crm_leads[0] : l.crm_leads;
    return {
      id: l.id,
      leadId: l.lead_id,
      tituloDoLead: lead?.title ?? null,
      plataforma: l.platform,
      evento: l.event_name,
      status: l.status,
      motivo: l.reason,
      detalhe: l.detail,
      eventoId: l.event_id,
      protocolo: l.remote_request_id,
      acaoGoogle: l.google_action_id,
      valorCentavos: l.value_cents,
      moeda: l.currency,
      ocorridoEm: l.event_occurred_at,
      tentadoEm: l.attempted_at,
    };
  });
  return { linhas: rows, total: count ?? rows.length };
}

export function eventLabel(
  eventLocal: string,
  rules: Pick<GoogleConversionRule, "eventName" | "label">[],
): string {
  if (eventLocal === "Purchase") return "Purchase";
  if (eventLocal === "LeadSubmitted") return "Birth from ad";
  const rule = rules.find((r) => r.eventName === eventLocal);
  if (rule) return rule.label;
  return eventLocal === "QualifiedLead" ? "Qualified lead" : "Pipeline stage";
}


export type Health = "ok" | "atencao" | "problema";

export interface DiagnosticItem {
  chave: "conexao" | "chegando" | "falhas" | "aguardando" | "cobertura";
  saude: Health;
  titulo: string;
  detalhe: string;
}

const DAY = 24 * 60 * 60 * 1000;

function hasAmount(iso: string, nowLocal2: Date): string {
  const days = Math.floor((nowLocal2.getTime() - new Date(iso).getTime()) / DAY);
  if (days <= 0) return "hoje";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export async function readGoogleDiagnostics(
  admin: SupabaseClient,
  organizationId: string,
  entry: {
    instalacaoConfigurada: boolean;
    habilitada: boolean;
    temRefreshToken: boolean;
    customerId: string | null;
    temAcaoDeVenda: boolean;
    etapasAbertas: number;
  },
  nowLocal3: Date = new Date(),
): Promise<DiagnosticItem[]> {
  const week = new Date(nowLocal3.getTime() - 7 * DAY).toISOString();
  const base = () =>
    admin
      .from("ad_conversion_dispatches")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("platform", "google_ads");

  const [last, failures, waiting, rulesLocal] = await Promise.all([
    admin
      .from("ad_conversion_dispatches")
      .select("attempted_at")
      .eq("organization_id", organizationId)
      .eq("platform", "google_ads")
      .eq("status", "sent")
      .order("attempted_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    base().eq("status", "error").gte("attempted_at", week),
    base()
      .eq("status", "skipped")
      .in("reason", [...WAITING_REASONS]),
    listGoogleRules(admin, organizationId).catch(() => null),
  ]);

  const items: DiagnosticItem[] = [];

  if (last.error || failures.error || waiting.error || rulesLocal === null) {
    throw new Error("Couldn't read the conversions diagnosis.");
  }

  if (!entry.instalacaoConfigurada) {
    items.push({
      chave: "conexao",
      saude: "problema",
      titulo: "Installation without Google Ads credentials",
      detalhe:
        "Whoever installed the system needs to set GOOGLE_ADS_OAUTH_CLIENT_ID and GOOGLE_ADS_OAUTH_CLIENT_SECRET. Until then, nothing is sent to Google.",
    });
  } else if (!entry.temRefreshToken || !entry.customerId) {
    items.push({
      chave: "conexao",
      saude: "problema",
      titulo: "Google account not connected",
      detalhe: "Click Connect with Google and enter the Customer ID of the ads account.",
    });
  } else if (!entry.habilitada) {
    items.push({
      chave: "conexao",
      saude: "atencao",
      titulo: "Sending paused",
      detalhe: "The account is connected, but sending is turned off in the Settings tab.",
    });
  } else {
    items.push({
      chave: "conexao",
      saude: "ok",
      titulo: "Active connection",
      detalhe: "The account is connected and sending is on.",
    });
  }

  const lastSending = (last.data as { attempted_at: string } | null)?.attempted_at ?? null;
  items.push(
    lastSending
      ? {
          chave: "chegando",
          saude: nowLocal3.getTime() - new Date(lastSending).getTime() > 14 * DAY ? "atencao" : "ok",
          titulo: "Conversions reaching Google",
          detalhe: `Last conversion accepted ${hasAmount(lastSending, nowLocal3)}.`,
        }
      : {
          chave: "chegando",
          saude: "atencao",
          titulo: "No conversions accepted yet",
          detalhe:
            "This may be because there are no deals coming from a Google ad, or click capture isn't set up on the site yet.",
        },
  );

  const nFailures = failures.count ?? 0;
  items.push({
    chave: "falhas",
    saude: nFailures > 0 ? "problema" : "ok",
    titulo: nFailures > 0 ? `${nFailures} send(s) refused in 7 days` : "No recent failures",
    detalhe:
      nFailures > 0
        ? "Open the history and filter by Failures: the detail of each row is Google's response."
        : "No submission was rejected in the last 7 days.",
  });

  const nWaiting = waiting.count ?? 0;
  items.push({
    chave: "aguardando",
    saude: nWaiting > 0 ? "atencao" : "ok",
    titulo:
      nWaiting > 0 ? `${nWaiting} send(s) waiting for Google` : "Nothing waiting on Google",
    detalhe:
      nWaiting > 0
        ? "The confirmation is checked automatically. After 24 hours, it becomes a pending item in the Settings tab."
        : "All submissions already have a response.",
  });

  const enabledItems = (rulesLocal ?? []).filter((r) => r.enabled).length;
  const covered = enabledItems + (entry.temAcaoDeVenda ? 1 : 0);
  const totalOfMoments = entry.etapasAbertas + 1;
  items.push({
    chave: "cobertura",
    saude: covered === 0 ? "problema" : entry.temAcaoDeVenda ? "ok" : "atencao",
    titulo: `${covered} of ${totalOfMoments} pipeline moments with a conversion set up`,
    detalhe: entry.temAcaoDeVenda
      ? "The sale is set up. Stages turned on give Google more signal before the sale."
      : "The sale (won deal) doesn't have a conversion action: it's the one that teaches Google to find who buys.",
  });

  return items;
}
