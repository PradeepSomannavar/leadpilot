/**
 * Histórico de envios de conversão e o diagnóstico da integração (0436).
 *
 * A tela de Conversões mostrava só o que NÃO foi reportado. Quem opera tráfego
 * precisa também do contrário: o que foi entregue, quando, com qual ação e qual
 * protocolo — é assim que se confere, no gerenciador da plataforma, que a venda
 * chegou. As duas leituras moram aqui, sobre o mesmo livro-razão
 * (`ad_conversion_dispatches`), sempre filtradas pela organização da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { listarRegrasGoogle, type RegraDeConversaoGoogle } from "./regras-google";

export const PERIODOS = ["hoje", "24h", "7d", "30d", "tudo"] as const;
export type Periodo = (typeof PERIODOS)[number];

/**
 * Os estados como quem opera os lê. O livro-razão tem três `status`
 * (sent/skipped/error); "aguardando" e "não enviado" são o mesmo `skipped`
 * separado pelo motivo — um espera a plataforma, o outro espera a pessoa.
 */
export const SITUACOES = ["todas", "entregue", "falha", "aguardando", "nao_enviado"] as const;
export type Situacao = (typeof SITUACOES)[number];

export const MOTIVOS_AGUARDANDO = [
  "aguardando_processamento",
  "nova_tentativa_agendada",
  "reprocessamento_solicitado",
] as const;

export interface FiltrosDoHistorico {
  periodo: Periodo;
  situacao: Situacao;
  /** `Purchase`, `QualifiedLead`, `LeadSubmitted`, `Etapa:<uuid>`, `MetaEtapa:<uuid>` ou vazio. */
  evento: string;
  plataforma: "" | "google_ads" | "meta_ads";
  busca: string;
  pagina: number;
}

export const TAMANHO_DA_PAGINA = 50;

export interface LinhaDoHistorico {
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

export function situacaoDaLinha(status: string, motivo: string | null): Situacao {
  if (status === "sent") return "entregue";
  if (status === "error") return "falha";
  if (status === "processing") return "aguardando";
  if (motivo && (MOTIVOS_AGUARDANDO as readonly string[]).includes(motivo)) return "aguardando";
  return "nao_enviado";
}

/** O início do período, ou null para "tudo". */
export function inicioDoPeriodo(periodo: Periodo, agora: Date = new Date()): string | null {
  const h = 60 * 60 * 1000;
  switch (periodo) {
    case "hoje": {
      const d = new Date(agora);
      d.setHours(0, 0, 0, 0);
      return d.toISOString();
    }
    case "24h":
      return new Date(agora.getTime() - 24 * h).toISOString();
    case "7d":
      return new Date(agora.getTime() - 7 * 24 * h).toISOString();
    case "30d":
      return new Date(agora.getTime() - 30 * 24 * h).toISOString();
    default:
      return null;
  }
}

/** Lê os filtros da URL, caindo no padrão em qualquer valor desconhecido. */
export function lerFiltros(bruto: Record<string, string | undefined>): FiltrosDoHistorico {
  const um = <T extends string>(lista: readonly T[], v: string | undefined, padrao: T): T =>
    v && (lista as readonly string[]).includes(v) ? (v as T) : padrao;
  const evento = bruto.evento ?? "";
  return {
    periodo: um(PERIODOS, bruto.periodo, "30d"),
    situacao: um(SITUACOES, bruto.situacao, "todas"),
    evento: /^(Purchase|QualifiedLead|LeadSubmitted|(Meta)?Etapa:[0-9a-f-]{36})$/.test(evento)
      ? evento
      : "",
    plataforma: um(["", "google_ads", "meta_ads"] as const, bruto.plataforma, ""),
    // Só letras, números, espaço e pontuação comum: vai para um ilike.
    busca: (bruto.busca ?? "")
      .replace(/[^\p{L}\p{N} .@+-]/gu, "")
      .trim()
      .slice(0, 60),
    pagina: Math.max(1, Math.min(1000, Number.parseInt(bruto.pagina ?? "1", 10) || 1)),
  };
}

export async function lerHistorico(
  admin: SupabaseClient,
  organizationId: string,
  filtros: FiltrosDoHistorico,
  agora: Date = new Date(),
): Promise<{ linhas: LinhaDoHistorico[]; total: number }> {
  let q = admin
    .from("ad_conversion_dispatches")
    .select(
      "id, lead_id, platform, event_name, status, reason, detail, event_id, remote_request_id, google_action_id, value_cents, currency, event_occurred_at, attempted_at, crm_leads!inner(title)",
      { count: "exact" },
    )
    .eq("organization_id", organizationId);

  q = q.eq("crm_leads.organization_id", organizationId);

  const inicio = inicioDoPeriodo(filtros.periodo, agora);
  if (inicio) q = q.gte("attempted_at", inicio);
  if (filtros.evento) q = q.eq("event_name", filtros.evento);
  if (filtros.plataforma) q = q.eq("platform", filtros.plataforma);
  if (filtros.busca) q = q.ilike("crm_leads.title", `%${filtros.busca}%`);
  switch (filtros.situacao) {
    case "entregue":
      q = q.eq("status", "sent");
      break;
    case "falha":
      q = q.eq("status", "error");
      break;
    case "aguardando":
      q = q.or(
        `status.eq.processing,and(status.eq.skipped,reason.in.(${MOTIVOS_AGUARDANDO.join(",")}))`,
      );
      break;
    case "nao_enviado":
      q = q.eq("status", "skipped").not("reason", "in", `(${MOTIVOS_AGUARDANDO.join(",")})`);
      break;
  }

  const de = (filtros.pagina - 1) * TAMANHO_DA_PAGINA;
  const { data, count, error } = await q
    .order("attempted_at", { ascending: false })
    .range(de, de + TAMANHO_DA_PAGINA - 1);
  if (error) throw new Error("Não foi possível ler o histórico de envios.");

  const linhas = ((data ?? []) as unknown[]).map((bruto) => {
    const l = bruto as {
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
  return { linhas, total: count ?? linhas.length };
}

/** O nome que a pessoa reconhece para o evento do livro-razão. */
export function rotuloDoEvento(
  evento: string,
  regras: Pick<RegraDeConversaoGoogle, "eventName" | "label">[],
): string {
  if (evento === "Purchase") return "Purchase";
  if (evento === "LeadSubmitted") return "Birth from ad";
  const regra = regras.find((r) => r.eventName === evento);
  if (regra) return regra.label;
  return evento === "QualifiedLead" ? "Qualified lead" : "Pipeline stage";
}

// ── Diagnóstico ─────────────────────────────────────────────────────────────

export type Saude = "ok" | "atencao" | "problema";

export interface ItemDoDiagnostico {
  chave: "conexao" | "chegando" | "falhas" | "aguardando" | "cobertura";
  saude: Saude;
  titulo: string;
  detalhe: string;
}

const DIA = 24 * 60 * 60 * 1000;

function haQuanto(iso: string, agora: Date): string {
  const dias = Math.floor((agora.getTime() - new Date(iso).getTime()) / DIA);
  if (dias <= 0) return "hoje";
  if (dias === 1) return "há 1 dia";
  return `há ${dias} dias`;
}

/**
 * A saúde da integração com o Google Ads, em cinco perguntas. Cada uma vem com
 * o que fazer quando não está bem — diagnóstico que só acusa não serve.
 */
export async function lerDiagnosticoGoogle(
  admin: SupabaseClient,
  organizationId: string,
  entrada: {
    instalacaoConfigurada: boolean;
    habilitada: boolean;
    temRefreshToken: boolean;
    customerId: string | null;
    temAcaoDeVenda: boolean;
    etapasAbertas: number;
  },
  agora: Date = new Date(),
): Promise<ItemDoDiagnostico[]> {
  const semana = new Date(agora.getTime() - 7 * DIA).toISOString();
  const base = () =>
    admin
      .from("ad_conversion_dispatches")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("platform", "google_ads");

  const [ultimo, falhas, aguardando, regras] = await Promise.all([
    admin
      .from("ad_conversion_dispatches")
      .select("attempted_at")
      .eq("organization_id", organizationId)
      .eq("platform", "google_ads")
      .eq("status", "sent")
      .order("attempted_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    base().eq("status", "error").gte("attempted_at", semana),
    base()
      .eq("status", "skipped")
      .in("reason", [...MOTIVOS_AGUARDANDO]),
    listarRegrasGoogle(admin, organizationId).catch(() => null),
  ]);

  const itens: ItemDoDiagnostico[] = [];

  // Banco indisponível não equivale a zero falhas ou integração saudável.
  if (ultimo.error || falhas.error || aguardando.error || regras === null) {
    throw new Error("Não foi possível ler o diagnóstico de conversões.");
  }

  if (!entrada.instalacaoConfigurada) {
    itens.push({
      chave: "conexao",
      saude: "problema",
      titulo: "Installation without Google Ads credentials",
      detalhe:
        "Whoever installed the system needs to set GOOGLE_ADS_OAUTH_CLIENT_ID and GOOGLE_ADS_OAUTH_CLIENT_SECRET. Until then, nothing is sent to Google.",
    });
  } else if (!entrada.temRefreshToken || !entrada.customerId) {
    itens.push({
      chave: "conexao",
      saude: "problema",
      titulo: "Google account not connected",
      detalhe: "Click Connect with Google and enter the Customer ID of the ads account.",
    });
  } else if (!entrada.habilitada) {
    itens.push({
      chave: "conexao",
      saude: "atencao",
      titulo: "Sending paused",
      detalhe: "The account is connected, but sending is turned off in the Settings tab.",
    });
  } else {
    itens.push({
      chave: "conexao",
      saude: "ok",
      titulo: "Active connection",
      detalhe: "The account is connected and sending is on.",
    });
  }

  const ultimoEnvio = (ultimo.data as { attempted_at: string } | null)?.attempted_at ?? null;
  itens.push(
    ultimoEnvio
      ? {
          chave: "chegando",
          saude: agora.getTime() - new Date(ultimoEnvio).getTime() > 14 * DIA ? "atencao" : "ok",
          titulo: "Conversions reaching Google",
          detalhe: `Última conversão aceita ${haQuanto(ultimoEnvio, agora)}.`,
        }
      : {
          chave: "chegando",
          saude: "atencao",
          titulo: "No conversions accepted yet",
          detalhe:
            "This may be because there are no deals coming from a Google ad, or click capture isn't set up on the site yet.",
        },
  );

  const nFalhas = falhas.count ?? 0;
  itens.push({
    chave: "falhas",
    saude: nFalhas > 0 ? "problema" : "ok",
    titulo: nFalhas > 0 ? `${nFalhas} envio(s) recusado(s) em 7 dias` : "No recent failures",
    detalhe:
      nFalhas > 0
        ? "Open the history and filter by Failures: the detail of each row is Google's response."
        : "No submission was rejected in the last 7 days.",
  });

  const nAguardando = aguardando.count ?? 0;
  itens.push({
    chave: "aguardando",
    saude: nAguardando > 0 ? "atencao" : "ok",
    titulo:
      nAguardando > 0 ? `${nAguardando} envio(s) aguardando o Google` : "Nothing waiting on Google",
    detalhe:
      nAguardando > 0
        ? "The confirmation is checked automatically. After 24 hours, it becomes a pending item in the Settings tab."
        : "All submissions already have a response.",
  });

  const ligadas = (regras ?? []).filter((r) => r.enabled).length;
  const cobertas = ligadas + (entrada.temAcaoDeVenda ? 1 : 0);
  const totalDeMomentos = entrada.etapasAbertas + 1;
  itens.push({
    chave: "cobertura",
    saude: cobertas === 0 ? "problema" : entrada.temAcaoDeVenda ? "ok" : "atencao",
    titulo: `${cobertas} de ${totalDeMomentos} momentos do funil com conversão configurada`,
    detalhe: entrada.temAcaoDeVenda
      ? "The sale is set up. Stages turned on give Google more signal before the sale."
      : "The sale (won deal) doesn't have a conversion action: it's the one that teaches Google to find who buys.",
  });

  return itens;
}
