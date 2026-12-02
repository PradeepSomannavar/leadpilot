// lib/conversas/exporta-pdf.ts
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { SupabaseClient } from "@supabase/supabase-js";
import React from "react";

import { rotuloDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { lerRemetenteDeGrupo, rotuloDoRemetente } from "@/lib/messaging/remetente-de-grupo";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";
import { marcaDaOrganizacaoParaPdf, type MarcaDaOrganizacaoParaPdf } from "@/lib/propostas/marca-da-organizacao-para-pdf";

export const LIMITE_DE_MENSAGENS = 500;

const TIMEZONE_DEFAULT = "America/Sao_Paulo";

export const COLUNAS_DA_MENSAGEM =
  "id, direction, type, body, sent_via, sent_by_user_id, sent_on_behalf_of_user_id, media_derived_text, sent_at, created_at, edited_at, revoked_at, metadata";

export interface ConversaParaPdf {
  id: string;
  channel: string | null;
  status: string | null;
  created_at: string | null;
  contato: ContatoNomeavel | null;
}

export interface MensagemParaPdf {
  id: string;
  direction: "inbound" | "outbound";
  type: string;
  body: string | null;
  sent_via: string;
  sent_by_user_id: string | null;
  sent_on_behalf_of_user_id?: string | null;
  media_derived_text?: string | null;
  sent_at: string | null;
  created_at: string;
  edited_at?: string | null;
  revoked_at?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface OpcoesDoPdfDaConversa {
  t: (text: string) => string;
  exportadoPor?: string | null;
  nomesDosUsuarios?: Map<string, string | null>;
  fuso?: string;
  geradoEm?: string;
  truncada?: boolean;
  idioma?: Idioma;
}

export interface LinhaDoHistorico {
  id: string;
  direcao: "inbound" | "outbound";
  autor: string;
  horario: string;
  texto: string;
}

export type PdfDaConversa =
  | { ok: true; buffer: Buffer; nomeDoArquivo: string }
  | { ok: false; motivo: string };

interface DataBroken {
  ano: string;
  mes: string;
  dia: string;
  hora: string;
  minuto: string;
}

function breakData(instant: number, timezoneLocal: string, language: Idioma): DataBroken {
  const parts = new Intl.DateTimeFormat(tagDeIdioma(language), {
    timeZone: timezoneLocal,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const field = (typeLocal: string) => parts.find((p) => p.type === typeLocal)?.value ?? "";
  return {
    ano: field("year"),
    mes: field("month"),
    dia: field("day"),
    hora: field("hour"),
    minuto: field("minute"),
  };
}

function breakLocal(
  iso: string | null | undefined,
  timezoneLocal2: string,
  languageLocal: Idioma,
): DataBroken | null {
  if (!iso) return null;
  const instantLocal = Date.parse(iso);
  if (!Number.isFinite(instantLocal)) return null;
  try {
    return breakData(instantLocal, timezoneLocal2, languageLocal);
  } catch {
    return breakData(instantLocal, TIMEZONE_DEFAULT, languageLocal);
  }
}

function formatDataTime(iso: string | null | undefined, timezoneLocal3: string, languageLocal2: Idioma): string {
  const d = breakLocal(iso, timezoneLocal3, languageLocal2);
  return d ? `${d.dia}/${d.mes}/${d.ano} ${d.hora}:${d.minuto}` : "—";
}

function nameOfFile(
  conversation: ConversaParaPdf,
  generatedIn: string,
  timezoneLocal4: string,
  languageLocal3: Idioma,
): string {
  const label = rotuloDoContato(conversation.contato, (textLocal) => textLocal);
  const slug = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  const d = breakLocal(generatedIn, timezoneLocal4, languageLocal3);
  const dayLocal = d ? `${d.ano}-${d.mes}-${d.dia}` : "sem-data";
  return `historico-conversa-${slug || conversation.id.slice(0, 8)}-${dayLocal}.pdf`;
}

function authorOfMessage(
  m: MensagemParaPdf,
  conversationLocal: ConversaParaPdf,
  options: { t: (textLocal2: string) => string; nomesDosUsuarios?: Map<string, string | null> },
): string {
  const { t } = options;
  if (m.direction !== "outbound") {
    const sender = lerRemetenteDeGrupo(m.metadata);
    if (sender) return rotuloDoRemetente(sender);
    return rotuloDoContato(conversationLocal.contato, t);
  }
  const inNameOf = m.sent_on_behalf_of_user_id
    ? ((m.metadata?.sent_on_behalf ?? undefined) as
        | { user_name?: string | null; token_name?: string | null }
        | undefined)
    : undefined;
  if (inNameOf) {
    const name = inNameOf.user_name?.trim() || t("Agent");
    return inNameOf.token_name ? `${name} · ${t("via")} ${inNameOf.token_name}` : name;
  }
  if (m.sent_via === "ai") return t("AI");
  if (m.sent_via === "automation") return t("Automation");
  if (m.sent_via === "system") return t("System");
  if (m.sent_via === "external_device") return t("Mobile");
  return (m.sent_by_user_id ? options.nomesDosUsuarios?.get(m.sent_by_user_id) : null) || t("Agent");
}

function textOfMessage(m: MensagemParaPdf, t: (textLocal3: string) => string): string {
  if (m.revoked_at) return t("Message deleted by the author.");
  const bodyLocal = (m.body ?? "").trim() || (m.media_derived_text ?? "").trim();
  if (bodyLocal === "") return `[${m.type}]`;
  return m.edited_at ? `${bodyLocal} ${t("(edited)")}` : bodyLocal;
}

function instantOf(m: MensagemParaPdf): number {
  const raw = m.sent_at ?? m.created_at;
  const instantLocal2 = Date.parse(raw ?? "");
  return Number.isFinite(instantLocal2) ? instantLocal2 : 0;
}

export function mensagensEmOrdemCronologica(
  messages: readonly MensagemParaPdf[],
): MensagemParaPdf[] {
  return [...messages].sort((a, b) => instantOf(a) - instantOf(b) || a.id.localeCompare(b.id));
}

export function linhasDoHistorico(
  conversationLocal2: ConversaParaPdf,
  messagesLocal: MensagemParaPdf[],
  optionsLocal: {
    t: (textLocal4: string) => string;
    nomesDosUsuarios?: Map<string, string | null>;
    fuso?: string;
    idioma?: Idioma;
  },
): LinhaDoHistorico[] {
  const { t } = optionsLocal;
  const timezoneLocal5 = optionsLocal.fuso ?? TIMEZONE_DEFAULT;
  const languageLocal4 = optionsLocal.idioma ?? IDIOMA_PADRAO;
  const sorted = mensagensEmOrdemCronologica(messagesLocal);
  return sorted.map((m) => ({
    id: m.id,
    direcao: m.direction,
    autor: authorOfMessage(m, conversationLocal2, optionsLocal),
    horario: formatDataTime(m.sent_at ?? m.created_at, timezoneLocal5, languageLocal4),
    texto: textOfMessage(m, t),
  }));
}

interface OrganizationOfPdf {
  legal_name: string | null;
  display_name: string | null;
  timezone: string | null;
}

async function readOrganization(db: SupabaseClient, orgId: string): Promise<OrganizationOfPdf> {
  const { data } = await db
    .from("organizations")
    .select("legal_name, display_name, timezone")
    .eq("id", orgId)
    .maybeSingle();
  return (
    (data as Partial<OrganizationOfPdf> | null) ?? {
      legal_name: null,
      display_name: null,
      timezone: null,
    }
  ) as OrganizationOfPdf;
}

const styles = StyleSheet.create({
  page: { padding: 32, paddingBottom: 48, fontSize: 10 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 },
  cabecalhoTexto: { flex: 1, paddingRight: 12 },
  titulo: { fontSize: 16, fontWeight: 700 },
  subtitulo: { fontSize: 10, color: "#4b5563", marginTop: 2 },
  logo: { width: 96, height: 40, objectFit: "contain" },
  meta: { fontSize: 9, color: "#4b5563", marginTop: 1 },
  aviso: {
    fontSize: 9,
    color: "#92400e",
    border: "1pt solid #f59e0b",
    backgroundColor: "#fffbeb",
    padding: 4,
    marginTop: 8,
    marginBottom: 4,
  },
  secao: { fontSize: 11, fontWeight: 700, marginTop: 12, marginBottom: 6 },
  linha: { marginBottom: 8, paddingBottom: 4, borderBottomWidth: 0.5, borderBottomColor: "#e5e7eb" },
  linhaCabecalho: { fontSize: 9, fontWeight: 700 },
  linhaCorpo: { fontSize: 10, lineHeight: 1.4, marginTop: 2 },
  vazio: { fontSize: 10, color: "#6b7280", fontStyle: "italic" },
  footer: { position: "absolute", bottom: 24, left: 32, right: 32, fontSize: 8, color: "#666666" },
});

interface DataOfPdf {
  titulo: string;
  subtitulo: string;
  metadados: string[];
  aviso: string | null;
  tituloDasMensagens: string;
  vazio: string;
  linhas: LinhaDoHistorico[];
  rotuloDeDirecao: (directionLocal: "inbound" | "outbound") => string;
  rotuloDePagina: string;
  controlador: string | null;
  marca: MarcaDaOrganizacaoParaPdf;
}

function mountDocument(d: DataOfPdf): React.ReactElement<React.ComponentProps<typeof Document>> {
  const accent = d.marca.accentHex ?? undefined;
  return React.createElement(
    Document,
    null,
    React.createElement(
      Page,
      { size: "A4", style: styles.page },
      React.createElement(
        View,
        { style: styles.header },
        React.createElement(
          View,
          { style: styles.cabecalhoTexto },
          React.createElement(Text, { style: [styles.titulo, accent ? { color: accent } : {}] }, d.titulo),
          React.createElement(Text, { style: styles.subtitulo }, d.subtitulo),
        ),
        d.marca.logoUrl
          ? React.createElement(Image, { src: d.marca.logoUrl, style: styles.logo })
          : React.createElement(Text, { style: styles.subtitulo }, d.marca.appName ?? ""),
      ),
      ...d.metadados.map((m) => React.createElement(Text, { key: m, style: styles.meta }, m)),
      d.aviso ? React.createElement(Text, { style: styles.aviso }, d.aviso) : null,
      React.createElement(Text, { style: styles.secao }, d.tituloDasMensagens),
      d.linhas.length === 0
        ? React.createElement(Text, { style: styles.vazio }, d.vazio)
        : d.linhas.map((l) =>
            React.createElement(
              View,
              { key: l.id, style: styles.linha, wrap: true },
              React.createElement(
                Text,
                { style: styles.linhaCabecalho },
                `${l.autor} · ${l.horario} · ${d.rotuloDeDirecao(l.direcao)}`,
              ),
              React.createElement(Text, { style: styles.linhaCorpo }, l.texto),
            ),
          ),
      React.createElement(Text, {
        style: styles.footer,
        fixed: true,
        render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
          `${d.controlador ?? d.titulo} — ${d.rotuloDePagina
            .replace("{atual}", String(pageNumber))
            .replace("{total}", String(totalPages))}`,
      }),
    ),
  );
}

export async function montarPdfDaConversa(
  db: SupabaseClient,
  orgId: string,
  conversationLocal3: ConversaParaPdf,
  messagesLocal2: MensagemParaPdf[],
  optionsLocal2: OpcoesDoPdfDaConversa,
): Promise<PdfDaConversa> {
  const t = optionsLocal2.t;
  const [brand, org] = await Promise.all([
    marcaDaOrganizacaoParaPdf(db, orgId),
    readOrganization(db, orgId),
  ]);
  const timezoneLocal6 = optionsLocal2.fuso ?? org.timezone ?? TIMEZONE_DEFAULT;
  const languageLocal5 = optionsLocal2.idioma ?? IDIOMA_PADRAO;
  const rows = linhasDoHistorico(conversationLocal3, messagesLocal2, {
    t,
    nomesDosUsuarios: optionsLocal2.nomesDosUsuarios,
    fuso: timezoneLocal6,
    idioma: languageLocal5,
  });
  const generatedInLocal = optionsLocal2.geradoEm ?? new Date().toISOString();
  const controller = org.legal_name?.trim() || org.display_name?.trim() || brand.appName || null;

  const dataLocal: DataOfPdf = {
    titulo: t("Conversation history"),
    subtitulo: `${rotuloDoContato(conversationLocal3.contato, t)} · ${conversationLocal3.channel ?? "—"}`,
    metadados: [
      `${t("Conversation")}: ${conversationLocal3.id}`,
      `${t("Status")}: ${conversationLocal3.status ?? "—"}`,
      `${t("Opened on")}: ${formatDataTime(conversationLocal3.created_at, timezoneLocal6, languageLocal5)}`,
      `${t("Messages")}: ${rows.length}`,
      ...(optionsLocal2.exportadoPor
        ? [
            `${t("Exported by")}: ${t("{quem} on {quando}")
              .replace("{quem}", optionsLocal2.exportadoPor)
              .replace("{quando}", formatDataTime(generatedInLocal, timezoneLocal6, languageLocal5))}`,
          ]
        : []),
    ],
    aviso: optionsLocal2.truncada
      ? t(
          "Note: this conversation exceeds the message limit per file — only the most recent ones are included in this history.",
        )
      : null,
    tituloDasMensagens: t("Messages"),
    vazio: t("No messages in this conversation."),
    linhas: rows,
    rotuloDeDirecao: (directionLocal2) => (directionLocal2 === "inbound" ? t("received") : t("sent")),
    rotuloDePagina: t("page {atual} of {total}"),
    controlador: controller,
    marca: brand,
  };

  let buffer: Buffer;
  try {
    buffer = (await renderToBuffer(mountDocument(dataLocal))) as Buffer;
  } catch (error) {
    logger.warn("[exporta-pdf] falha ao renderizar", {
      organizationId: orgId,
      conversationId: conversationLocal3.id,
      erro: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, motivo: t("We couldn't generate this conversation's PDF.") };
  }

  return { ok: true, buffer, nomeDoArquivo: nameOfFile(conversationLocal3, generatedInLocal, timezoneLocal6, languageLocal5) };
}
