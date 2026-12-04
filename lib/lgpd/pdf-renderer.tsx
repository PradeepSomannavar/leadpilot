/** LGPD export PDF renderer (PT-BR). */

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import React from "react";

import { env } from "@/lib/env";
import { mascaraCpf } from "@/lib/lgpd/mask";
import {
  COPIA_DO_NUMERO_3,
  DIREITOS_DA_ALINEA_E,
  naoInformadoPelo,
} from "@/lib/legal/art15";

import type { ExportPayload } from "./export-collector";



function roleController(_data: ExportPayload): string {
  return "Controller";
}


function roleDpo(_data: ExportPayload): string {
  return "Data Protection Officer (DPO)";
}


function notProvided(data: ExportPayload): string {
  return naoInformadoPelo(roleController(data));
}

const styles = StyleSheet.create({
  page: {
    padding: 36,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: "#1f2937",
  },
  header: {
    borderBottom: "1pt solid #d1d5db",
    paddingBottom: 8,
    marginBottom: 16,
  },
  title: { fontSize: 16, fontWeight: "bold", marginBottom: 4 },
  subtitle: { fontSize: 10, color: "#6b7280" },
  section: { marginTop: 14 },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "bold",
    backgroundColor: "#f3f4f6",
    padding: 4,
    marginBottom: 6,
  },
  row: { flexDirection: "row", marginBottom: 2 },
  label: { width: 110, color: "#6b7280" },
  value: { flex: 1 },
  small: { fontSize: 8, color: "#9ca3af" },
  itemBlock: {
    marginBottom: 4,
    paddingBottom: 4,
    borderBottom: "0.5pt dashed #e5e7eb",
  },
  warningBanner: {
    marginTop: 14,
    padding: 6,
    border: "1pt solid #f59e0b",
    backgroundColor: "#fffbeb",
    fontSize: 9,
    color: "#92400e",
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 36,
    right: 36,
    fontSize: 8,
    color: "#9ca3af",
    borderTop: "0.5pt solid #e5e7eb",
    paddingTop: 4,
  },
});

interface Props {
  data: ExportPayload;
  /** When true, appends an unsigned-PADES warning banner. */
  unsignedWarning?: boolean;
}


function formatDate(s: string | null | undefined, timezone?: string): string {
  if (!s) return "—";
  try {
    if (!timezone) return new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    return new Date(s).toLocaleString("pt-PT", { timeZone: timezone, timeZoneName: "short" });
  } catch {
    return s;
  }
}

function fmtMoney(cents: number | null | undefined, currency: string | null | undefined): string {
  if (cents == null) return "—";
  const v = cents / 100;
  return `${currency ?? "BRL"} ${v.toFixed(2)}`;
}


function dpo(data: ExportPayload): string {

  return data.dpo_email || notProvided(data);
}



const deliveryStatus: Record<string, string> = {
  pending: "Pending",
  running: "Processing",
  done: "Processing completed",
  failed: "Processing failed",
  dead: "Attempts ended",
};
const noticeStatus: Record<string, string> = {
  open: "Open",
  resolved: "Resolved",
  dismissed: "Dispensado",
};


function cpfMasked(contact: ExportPayload["contact"]): string {
  const fields = contact?.custom_fields ?? {};
  const candidates = new Set(
    Object.entries(fields)
      .filter(([key]) => key.toLowerCase().includes("cpf"))
      .map(([, value]) => (typeof value === "number" ? String(value) : value))
      .filter((value): value is string => typeof value === "string" && mascaraCpf(value) !== null)
      .map((value) => value.replace(/\D/g, "")),
  );
  const [unique] = candidates;
  return (candidates.size === 1 ? mascaraCpf(unique) : null) ?? "value not available in this report";
}

export function LgpdExportPdf({ data, unsignedWarning }: Props): React.ReactElement {
  const shortId = data.request_id.slice(0, 8);

  const fmtDate = (s: string | null | undefined) => formatDate(s, data.fuso);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Data Access Report</Text>
          <Text style={styles.subtitle}>
            {}
            {`Right exercised: `}{data.lei_citada ?? "not declared (country without a reviewed citation)"} ·
            Request #{shortId}
          </Text>
        </View>

        {/* Metadata */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Request Metadata</Text>
          <View style={styles.row}>
            <Text style={styles.label}>ID:</Text>
            <Text style={styles.value}>{data.request_id}</Text>
          </View>
            {}
          <View style={styles.row}>
            <Text style={styles.label}>Organization:</Text>
            <Text style={styles.value}>{data.organization_legal_name || "—"}</Text>
          </View>
          <View style={styles.row}>
              <Text style={styles.label}>Internal ID:</Text>
            <Text style={styles.value}>{data.organization_id}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Generated on:</Text>
            <Text style={styles.value}>{fmtDate(data.generated_at)}</Text>
          </View>
          {data.no_local_footprint ? (
            <View style={styles.row}>
              <Text style={styles.label}>Status:</Text>
              <Text style={styles.value}>
                No personal data found in the internal systems.
              </Text>
            </View>
          ) : null}
        </View>

          {}
        {data.art15 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Information required by Art. 15(1)
            </Text>
            <View style={styles.row}>
              <Text style={styles.label}>a) Purposes:</Text>
              <Text style={styles.value}>
                {data.art15.finalidades ?? notProvided(data)}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>c) Recipients:</Text>
              <Text style={styles.value}>
                {data.art15.destinatarios ?? notProvided(data)}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>d) Retention:</Text>
              <Text style={styles.value}>
                {data.art15.prazo_conservacao ?? notProvided(data)}
              </Text>
            </View>
            <View style={styles.itemBlock}>
              <Text style={styles.small}>e) Rights</Text>
              <Text>{DIREITOS_DA_ALINEA_E}</Text>
            </View>
            <View style={styles.itemBlock}>
              <Text style={styles.small}>f) Complaint to a supervisory authority</Text>
              <Text>
                {data.art15.autoridade.nome} · {data.art15.autoridade.site}
              </Text>
            </View>
            <View style={styles.itemBlock}>
              <Text style={styles.small}>h) Automated decisions</Text>
              <Text>{data.art15.decisoes_automatizadas}</Text>
            </View>
            <Text style={styles.small}>{COPIA_DO_NUMERO_3}</Text>
          </View>
        ) : null}

        {/* Contact */}
        {data.contact ? (
          <View style={styles.section}>
           <Text style={styles.sectionTitle}>Personal Data (Contact)</Text>
            <View style={styles.row}>
              <Text style={styles.label}>Name:</Text>
              <Text style={styles.value}>{data.contact.name ?? "—"}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Email:</Text>
              <Text style={styles.value}>{data.contact.email ?? "—"}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Telefone:</Text>
              <Text style={styles.value}>{data.contact.phone_number ?? "—"}</Text>
            </View>
              {}
            {addressOfContact(data.contact) ? (
              <View style={styles.row}>
                <Text style={styles.label}>Address:</Text>
                <Text style={styles.value}>{addressOfContact(data.contact)}</Text>
              </View>
            ) : null}
            <View style={styles.row}>
              {/* O valor "informado na conversa" vem só da pergunta de roteiro
                  do tipo `cpf`, validada como CPF (`lib/lgpd/campos-personalizados.ts`):
                  é sempre CPF, mesmo numa organização de fora do Brasil. */}
              <Text style={styles.label}>
                  {data.contact.cpf_present || !data.contact.cpf_informado_na_conversa
                  ? data.documento_rotulo
                  : "CPF"}:
              </Text>
              <Text style={styles.value}>
                {data.contact.cpf_present
                  ? "Stored (encrypted)"
                  : data.contact.cpf_informado_na_conversa
                    ? `Provided in the conversation (${cpfMasked(data.contact)})`
                    : "—"}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Source:</Text>
              <Text style={styles.value}>{data.contact.source ?? "—"}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Created on:</Text>
              <Text style={styles.value}>{fmtDate(data.contact.created_at)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Anonymized:</Text>
              <Text style={styles.value}>{data.contact.is_anonymized ? "Yes" : "No"}</Text>
            </View>
          </View>
        ) : null}

          {}
        {data.contact && (data.contact.campos_legiveis ?? []).length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Answers and custom fields</Text>
              {}
            {data.contact.campos_legiveis.map((field, i) => (
              <View key={i} style={styles.itemBlock}>
                <Text style={styles.small}>{field.rotulo}</Text>
                <Text>{field.valor}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Consents */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Consents</Text>
          {data.consents.length === 0 ? (
            <Text style={styles.small}>No consent recorded.</Text>
          ) : (
            data.consents.map((c, i) => (
              <View key={i} style={styles.row}>
                <Text style={styles.label}>{c.scope}:</Text>
                <Text style={styles.value}>
                  {c.granted ? "granted" : "denied"}
                  {c.granted_at ? ` on ${fmtDate(c.granted_at)}` : ""}
                </Text>
              </View>
            ))
          )}
        </View>

        {/* Conversations */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Support History</Text>
          <Text style={styles.small}>
            Total conversations: {data.conversations.length} · Total messages:{" "}
            {data.messages_count_total} · Sample included in this report:{" "}
            {data.messages_recent.length}
          </Text>
          {data.conversations.slice(0, 10).map((c) => (
            <View key={c.id} style={styles.itemBlock}>
              <Text>
                Conversation #{c.id.slice(0, 8)} · {c.channel} · {c.status}
              </Text>
              <Text style={styles.small}>
                Last message: {fmtDate(c.last_message_at)} · Created on{" "}
                {fmtDate(c.created_at)}
              </Text>
            </View>
          ))}
        </View>

        {/* Recent messages preview */}
        {data.messages_recent.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Recent Messages (sample)</Text>
            {data.messages_recent.slice(0, 25).map((m) => (
              <View key={m.id} style={styles.itemBlock}>
                <Text style={styles.small}>
                  {fmtDate(m.created_at)} · {m.direction} · {m.type} · {m.status}
                </Text>
                <Text>{m.body ? m.body.slice(0, 280) : m.has_media ? "[mídia]" : "—"}</Text>
                {m.media_derived_text ? (
                  <Text style={styles.small}>
                    transcription/text extracted from the media: {m.media_derived_text.slice(0, 280)}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

          {}
        {data.group_messages_authored.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Mensagens em Grupos de WhatsApp</Text>
            {data.group_messages_authored.slice(0, 25).map((m) => (
              <View key={m.id} style={styles.itemBlock}>
                <Text style={styles.small}>
                  {fmtDate(m.created_at)} · {m.type}
                </Text>
                <Text>{m.body ? m.body.slice(0, 280) : m.has_media ? "[mídia]" : "—"}</Text>
                {m.media_derived_text ? (
                  <Text style={styles.small}>
                    transcription/text extracted from the media: {m.media_derived_text.slice(0, 280)}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {/* Leads */}
        {data.leads.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Commercial Activity — Leads</Text>
            {data.leads.map((l) => (
              <View key={l.id} style={styles.itemBlock}>
                <Text>
                  {l.title ?? "(untitled)"} · {l.status} ·{" "}
                  {fmtMoney(l.value_cents, l.currency)}
                </Text>
                <Text style={styles.small}>Created on {fmtDate(l.created_at)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Orders */}
        {data.orders.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Pedidos</Text>
            {data.orders.map((o) => (
              <View key={o.id} style={styles.itemBlock}>
                <Text>
                  {o.external_provider ?? "—"} #{o.external_id ?? o.id.slice(0, 8)} ·{" "}
                  {o.status} · {fmtMoney(o.total_cents, o.currency)}
                </Text>
                <Text style={styles.small}>Ordered on {fmtDate(o.ordered_at)}</Text>
              </View>
            ))}
          </View>
        ) : null}

          {}
        {data.proposals?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Commercial proposals</Text>
            {data.proposals.map((p) => (
              <View key={p.id} style={styles.itemBlock}>
                <Text>
                  {p.numero != null && p.ano != null ? `Nº ${p.numero}/${p.ano} · ` : ""}
                  {p.titulo} · {p.status} · {fmtMoney(p.total_cents, p.moeda)}
                </Text>
                <Text style={styles.small}>
                  Created on {fmtDate(p.created_at)}
                  {p.sent_at ? ` · sent on ${fmtDate(p.sent_at)}` : ""}
                  {p.tem_pdf ? " · PDF document sent" : ""}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

          {}
        {data.appointments.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Agenda — Compromissos</Text>
            {data.appointments.map((c) => (
              <View key={c.id} style={styles.itemBlock}>
                <Text>
                  {c.title ?? "(untitled)"} · {c.status}
                  {c.location_details ? ` · ${c.location_details}` : ""}
                </Text>
                <Text style={styles.small}>
                  {fmtDate(c.starts_at)} até {fmtDate(c.ends_at)} ({c.time_zone})
                </Text>
                {c.description ? <Text style={styles.small}>{c.description}</Text> : null}
                {c.notes ? <Text style={styles.small}>Note: {c.notes}</Text> : null}
                {c.meeting_url ? <Text style={styles.small}>Meeting link: {c.meeting_url}</Text> : null}
                {c.cancellation_reason ? (
                  <Text style={styles.small}>Cancelado: {c.cancellation_reason}</Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

          {}
        {data.reply_drafts?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Suggestions and reviewed replies</Text>
            {data.reply_drafts.map(reply=><View key={reply.id} style={styles.itemBlock}>
              <Text>Estado: {reply.status}</Text>
              {reply.original_body?<Text>Suggestion: {reply.original_body}</Text>:null}
              {reply.edited_body&&reply.edited_body!==reply.original_body?<Text>Edit: {reply.edited_body}</Text>:null}
              {reply.approved_body?<Text>Approved text: {reply.approved_body}</Text>:null}
              {reply.feedback?<Text>Review: {JSON.stringify(reply.feedback)}</Text>:null}
              {Array.isArray(reply.proposals)&&reply.proposals.length?<Text>Propostas: {JSON.stringify(reply.proposals)}</Text>:null}
              <Text style={styles.small}>Created on {fmtDate(reply.created_at)}</Text>
            </View>)}
          </View>
        ):null}

        {data.meeting_deliveries?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Meeting link deliveries</Text>
            {data.meeting_deliveries.map((delivery) => (
              <View key={delivery.id} style={styles.itemBlock}>
                <Text>{deliveryStatus[delivery.status] ?? delivery.status}</Text>
                <Text style={styles.small}>Registro: {delivery.id}</Text>
                <Text style={styles.small}>
                  Compromisso: {delivery.appointment_id ?? "reference unavailable"}
                </Text>
                <Text style={styles.small}>
                  Created on {fmtDate(delivery.created_at)} · Scheduled for {fmtDate(delivery.run_after)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {data.appointment_notices?.length ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Notifications about appointments</Text>
            {data.appointment_notices.map((notice) => (
              <View key={notice.id} style={styles.itemBlock}>
                <Text>{notice.title} · {noticeStatus[notice.status] ?? notice.status}</Text>
                {notice.body ? <Text>{notice.body}</Text> : null}
                <Text style={styles.small}>Registro: {notice.id}</Text>
                <Text style={styles.small}>
                  Compromisso: {notice.ref_id ?? "reference unavailable"}
                </Text>
                <Text style={styles.small}>
                  Created on {fmtDate(notice.created_at)}
                  {notice.resolved_at ? ` · Resolved on ${fmtDate(notice.resolved_at)}` : ""}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

          {}
        {data.webhook_captures.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>How your data reached us</Text>
            {data.webhook_captures.map((c) => (
              <View key={c.id} style={styles.itemBlock}>
                <Text>
                  {c.source_name ?? "(origin not identified)"} · {c.outcome}
                </Text>
                <Text style={styles.small}>
                  Received on {fmtDate(c.received_at)}
                  {c.remote_ip ? ` · IP ${c.remote_ip}` : ""}
                </Text>
                {c.user_agent ? (
                  <Text style={styles.small}>Navegador: {c.user_agent.slice(0, 160)}</Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {/* Audit */}
        {data.audit_log_extract.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Audit Activities</Text>
            {data.audit_log_extract.slice(0, 50).map((a) => (
              <View key={a.id} style={styles.row}>
                <Text style={styles.label}>{fmtDate(a.created_at)}</Text>
                <Text style={styles.value}>
                  {a.action}
                  {a.resource_type ? ` · ${a.resource_type}` : ""}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Unsigned warning */}
        {unsignedWarning ? (
          <View style={styles.warningBanner}>
          {}
            {data.fuso === undefined && data.lei_rotulo === undefined ? (
              <Text>
                PAdES DIGITAL SIGNATURE PENDING — LGPD_SIGNING_KEY not set. The document's integrity is guaranteed by a SHA-256 hash recorded in an auditable log.
              </Text>
            ) : (
              <Text>
                PAdES DIGITAL SIGNATURE PENDING — the signing key isn't set up. The document's integrity is guaranteed by a SHA-256 hash recorded in an auditable log.
              </Text>
            )}
          </View>
        ) : null}

        {/* Footer */}
        {/* O PAPEL do responsável pelos dados, nunca marca — e o nome do papel
            é do PAÍS da organização (issue #2344): no RGPD em pt-PT os dois
            são "responsável pelo tratamento" e "encarregado da proteção de
            dados". Ver o cabeçalho deste arquivo sobre a marca. */}
        <View style={styles.footer} fixed>
          <Text>
            {`${roleController(data)}: ${data.organization_legal_name || "—"} · Data Access Report${data.lei_citada ? ` — ${data.lei_citada}` : ""} · ${roleDpo(data)}: ${dpo(data)} · Download link validity as per the email received`}
          </Text>
        </View>
      </Page>
    </Document>
  );
}

function addressOfContact(c: NonNullable<ExportPayload["contact"]>): string {
  return [c.street, c.number, c.complement, c.district, c.city, c.state, c.zip_code].filter(Boolean).join(", ");
}

export async function renderLgpdPdf(
  data: ExportPayload,
  options: { unsignedWarning?: boolean } = {},
): Promise<Buffer> {
  const element = <LgpdExportPdf data={data} unsignedWarning={options.unsignedWarning} />;
  const buf = await renderToBuffer(element);
  return buf as Buffer;
}
