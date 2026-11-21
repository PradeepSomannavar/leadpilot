/** LGPD SLA alarm dispatcher. */

import * as Sentry from "@sentry/nextjs";

import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/roteador";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { citacaoDaLei, PAIS_PADRAO, perfilDoPais, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";
import { traduzir } from "@/lib/i18n/dicionario";
import { diaDoPrazo, diasAtePrazo, diasDeAtraso, prazoEmBr } from "./sla";
import type { LgpdRequest } from "./types";

export type AlarmThreshold = "data_request_d5" | "redact_d10";

export interface TriggerSlaAlarmArgs {
  request: LgpdRequest;
  threshold: AlarmThreshold;
  organizationDpoEmail?: string | null;
  /**
   * `organizations.display_name`, quando o chamador o tem. Aqui o fallback era
   * borda de verdade — ao contrário do irmão em `email-delivery.ts`, o cron …
   */
  organizationName?: string | null;
  /**
   * A marca resolvida da instalação/organização. Substitui o antigo literal e
   * pinta o botão — sem ela o alarme sairia com a cor de outro produto.
   */
  marca: MarcaDeSaida;
  /**
   * `organizations.country`, lido na MESMA consulta do watcher que já traz o
   * encarregado — nenhuma leitura a mais por pedido.
   */
  country: string | null;
}

export interface TriggerSlaAlarmResult {
  alarmed: boolean;
  sentry: boolean;
  email: boolean;
  reason?: string;
}

const DEDUP_MS = 24 * 60 * 60 * 1_000; // 24 h

export async function triggerSlaAlarm(
  args: TriggerSlaAlarmArgs,
): Promise<TriggerSlaAlarmResult> {
  const { request, threshold, organizationDpoEmail, organizationName, marca } = args;
  const perfil = perfilDoPais(args.country);
  const noBrasil = perfil.codigo === PAIS_PADRAO;

  // 1. 24-hour dedup guard
  const lastAlarmRaw = request.request_payload?.last_alarm_at;
  if (lastAlarmRaw && typeof lastAlarmRaw === "string") {
    const lastAlarmMs = new Date(lastAlarmRaw).getTime();
    if (!Number.isNaN(lastAlarmMs) && Date.now() - lastAlarmMs < DEDUP_MS) {
      return { alarmed: false, sentry: false, email: false, reason: "dedup_24h" };
    }
  }

  // 2. Dias de atraso — contados em DIAS CIVIS, no eixo em que o prazo foi
  // contado. Ver `lib/lgpd/sla.ts`:
  const agora = new Date();
  const daysOverdue = diasDeAtraso(request.due_at, agora);

  const daysToDue = diasAtePrazo(request.due_at, agora); // negativo = atrasado

  // 3. Sentry warning — zero PII in payload
  let sentryOk = false;
  try {
    Sentry.captureMessage("LGPD SLA threshold reached", {
      level: "warning",
      tags: {
        request_id: request.id,
        organization_id: request.organization_id,
        request_type: request.request_type,
        threshold,
      },
      extra: {
        received_at: request.received_at,
        due_at: request.due_at,
        attempts: request.attempts,
        days_overdue: daysOverdue,
        status: request.status,
      },
    });
    sentryOk = true;
  } catch (err) {
    console.warn("[lgpd-sla-alarm] Sentry.captureMessage failed", err);
  }

  // 4. Email DPO
  const recipientEmail =
    organizationDpoEmail || (await valorDaInstalacao("LGPD_DPO_EMAIL")).valor;
  let emailOk = false;

  if (!recipientEmail) {
    console.warn("[lgpd-sla-alarm] dpo_email_missing — skipping email for request", request.id);
  } else {
    try {
      const shortId = request.id.slice(0, 8);
      const orgName = escapeHtml(organizationName || marca.nome);
      const appUrl = env.NEXT_PUBLIC_APP_URL;
      // Porta neutra, não `/app` nem o hub: a empresa pode ser suspensa ou
      // reativada entre o envio e o clique, e quem decide é o clique …
      const requestUrl = `${appUrl}/lgpd/pedido/${request.id}`;

      // O IDIOMA do DESTINATÁRIO, não o país (issue #2347, item 2): o `lang` do
      // HTML e as frases do alarme saem da LÍNGUA que o país fala.
      const idioma = "en";
      const t = (texto: string) => traduzir(texto, "en");

      // O Brasil fica byte a byte igual; fora dele, o rótulo não nomeia lei.
      const daLoja = !noBrasil && request.request_type === "store_redact";
      // `[LGPD]` fica em duro porque só sai no BRASIL, que é sempre `pt-BR` (a
      // coluna vazia vale Brasil).
      const etiqueta = noBrasil
        ? "[LGPD]"
        : daLoja
          ? t("[Store erasure]")
          : t("[Data subject request]");
      // Item 1 da #2347: passado o mês do art. 12.º, n.º 3, o rodapé não pode
      // mais dizer que o prazo interno é "mais curto que o legal" — nesse ponto …
      const mesLegalVencido = mesLegalDoPedidoVencido(request.received_at, agora);
      const rodapeForaDoBrasil = daLoja
        ? t("System internal deadline.")
        : prazoInternoForaDoBrasil(perfil, mesLegalVencido, t);
      // O rótulo vem do PERFIL do país (issue #2344): o art. 18 da LGPD é um
      // DIREITO do titular, não uma base legal.
      const rotulo = "Right exercised";
      const rodapeHtml = noBrasil
        ? `${rotulo}: LGPD Law No. 13,709/2018, Art. 18. Mandatory SLA under current regulations.`
        : rodapeForaDoBrasil;
      const rodapeTexto = noBrasil
        ? `${rotulo}: LGPD Law No. 13,709/2018, Art. 18.`
        : rodapeForaDoBrasil;

      const subject = `${etiqueta} ${t("Request {id} close to the deadline").replace("{id}", shortId)}`;

      const thresholdLabel =
        threshold === "data_request_d5"
          ? t("D+5 (data access)")
          : t("D+10 (anonymization/deletion)");

      // A DATA vem do dia civil que a coluna guarda, não do instante com fuso:
      // `toLocaleString` com `timeZone:
      const dueFmt = prazoEmBr(request.due_at) ?? new Date(request.due_at).toISOString().slice(0, 10);

      // A frase do limiar: no Brasil ela nomeia a lei ("A solicitação LGPD") e
      // fica em duro, byte a byte como sempre foi;
      const origemBruta = organizationName || marca.nome;
      const modeloDaFrase = noBrasil
        ? "The LGPD request {id} from {org} reached the threshold {limiar}."
        : t("Request {id} from {org} reached the {limiar} threshold.");
      // O nome da organização entra por ÚLTIMO e por FUNÇÃO: é texto de quem
      // cadastrou, e como string de substituição um `$$`/`$&`/`$'` no nome …
      const fraseHtml = modeloDaFrase
        .replace("{id}", `<strong>#${shortId}</strong>`)
        .replace("{limiar}", `<strong>${thresholdLabel}</strong>`)
        .replace("{org}", () => `<strong>${orgName}</strong>`);
      const fraseTexto = modeloDaFrase
        .replace("{id}", `#${shortId}`)
        .replace("{limiar}", thresholdLabel)
        .replace("{org}", () => origemBruta);

      // `#dc2626` FICA, e não vira o accent: é semântica de ALERTA, não marca.
      const notaDeAtraso = t("This request is {n} day(s) overdue.").replace(
        "{n}",
        String(daysOverdue),
      );
      const overdueNote =
        daysOverdue > 0
          ? `<p style="color:#dc2626;font-weight:600;">⚠ ${notaDeAtraso}</p>`
          : `<p>${t("The deadline is {data}.").replace("{data}", `<strong>${dueFmt}</strong>`)}</p>`;
      // O texto puro diz o prazo curto ("Prazo: 20/10/2026."), e não "O prazo
      // vence em" — duas frases que sempre foram diferentes.
      const notaDePrazoTexto = daysOverdue > 0 ? notaDeAtraso : t("Deadline: {data}.").replace("{data}", dueFmt);

      const html = `<!doctype html>
<html lang="${idioma}">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${NEUTROS_DE_SAIDA.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">${etiqueta} ${t("SLA alert — Request {id}").replace("{id}", `#${shortId}`)}</h2>
  <p>${t("Hello,")}</p>
  <p>${fraseHtml}</p>
  ${overdueNote}
  <p>${t("Current status:")} <code>${request.request_type}</code> / <code>${request.status}</code></p>
  <p style="margin:24px 0;">
    <a href="${requestUrl}" style="background:${marca.accent};color:${marca.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">${t("View request in the dashboard")}</a>
  </p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">${rodapeHtml}</p>
</body>
</html>`;

      // Texto puro não escapa: `&amp;` no corpo de um alarme é ruído.
      const text = `${etiqueta} ${t("SLA alert — Request {id}").replace("{id}", `#${shortId}`)}

${fraseTexto}
${notaDePrazoTexto}

${t("Status:")} ${request.request_type} / ${request.status}

${t("Go to:")} ${requestUrl}

${rodapeTexto}`;

      const result = await sendEmail({
        to: recipientEmail,
        subject,
        html,
        text,
        fromName: marca.nome,
        tags: [
          { name: "kind", value: "lgpd_sla_alarm" },
          { name: "threshold", value: threshold },
          { name: "request_short", value: shortId },
        ],
      });

      emailOk = result.ok;
      if (!result.ok) {
        console.warn("[lgpd-sla-alarm] email send failed", result.error, result.details);
      }
    } catch (err) {
      console.warn("[lgpd-sla-alarm] email exception", err);
    }
  }

  // 5. Update request_payload.last_alarm_at (programmatic org filter)
  try {
    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin.rpc("jsonb_set_last_alarm_at", {
      p_id: request.id,
      p_organization_id: request.organization_id,
    });

    // RPC may not exist yet — fall back to raw update
    if (error) {
      await supabaseAdmin
        .from("lgpd_requests")
        .update({
          request_payload: {
            ...((request.request_payload as Record<string, unknown>) ?? {}),
            last_alarm_at: new Date().toISOString(),
          },
        })
        .eq("id", request.id)
        .eq("organization_id", request.organization_id); // programmatic filter — never from body
    }
  } catch (err) {
    console.warn("[lgpd-sla-alarm] failed to update last_alarm_at", err);
  }

  // 6. Audit
  const alarmed = sentryOk || emailOk;
  try {
    await audit({
      action: "lgpd.sla_alarm_triggered",
      organizationId: request.organization_id,
      resourceType: "lgpd_request",
      resourceId: request.id,
      bypassedRls: true,
      metadata: {
        threshold,
        days_to_due: daysToDue,
        sentry: sentryOk,
        email: emailOk,
      },
    });
  } catch (err) {
    console.warn("[lgpd-sla-alarm] audit write failed", err);
  }

  return { alarmed, sentry: sentryOk, email: emailOk };
}

/** O rodapé do alarme fora do Brasil, JÁ no idioma do destinatário. */
function prazoInternoForaDoBrasil(
  perfil: PerfilDoPais,
  mesLegalVencido: boolean,
  t: (texto: string) => string,
): string {
  const rgpd = perfil.lei?.nome === "RGPD" && citacaoDaLei(perfil) !== null;
  if (!rgpd) return t("System internal deadline, shorter than the legal deadline.");
  if (mesLegalVencido) return t("The GDPR Art. 12(3) deadline (one month) has passed.");
  return t("System internal deadline, shorter than the legal deadline (GDPR: one month, Art. 12(3)).");
}

/**
 * O mês legal do art. 12.º, n.º 3 do RGPD — um mês desde o recebimento do
 * pedido — já passou? (issue #2347, item 1.)
 */
function mesLegalDoPedidoVencido(receivedAt: string | null | undefined, agora: Date): boolean {
  const ultimoDia = ultimoDiaDoMesLegal(receivedAt);
  if (ultimoDia === null) return false;
  // `diasDeAtraso` casa a unidade com a do resto do alarme e a do `due_at`:
  // dias civis, contados a partir do dia seguinte ao do prazo.
  return diasDeAtraso(ultimoDia, agora) > 0;
}

/**
 * O DIA (`YYYY-MM-DD`) do último dia do mês legal — o dia em que o prazo do
 * art. 12.º, n.º 3 ainda vale inteiro. `null` quando `received_at` não é data.
 */
function ultimoDiaDoMesLegal(receivedAt: string | null | undefined): string | null {
  if (!receivedAt) return null;
  const recebidoMs = Date.parse(receivedAt);
  if (!Number.isFinite(recebidoMs)) return null;
  const recebido = new Date(recebidoMs);
  const ultimo = new Date(recebidoMs);
  ultimo.setUTCMonth(ultimo.getUTCMonth() + 1);
  if (ultimo.getUTCDate() !== recebido.getUTCDate()) {
    // O dia não existe no mês seguinte (31/01 → 03/03): o mês legal acaba no
    // ÚLTIMO dia do mês seguinte.
    ultimo.setUTCDate(0);
  }
  return diaDoPrazo(ultimo);
}

/**
 * O nome da organização e a marca passaram a vir de campos que uma pessoa
 * digita numa tela (`organizations.display_name`, `settings.branding`) — então …
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
