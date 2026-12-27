// lib/proposals/proposal-pdf.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { contactLabel } from "@/lib/contacts/contact-label";
import {
  buildProposalDocument,
  type ProposalForDocument,
} from "./document/proposal-document";
import { renderPdfDocument } from "./document/document-pdf";
import { organizationBrandForPdf } from "./organization-branding-for-pdf";

export interface ProposalForPdf extends ProposalForDocument {
  id: string;
  contact_id: string | null;
  titulo: string;
  versao: number;
  condicoes: string | null;
}

export interface ProposalPdfOptions {
  numero: number | null;
  ano: number | null;
  t: (text: string) => string;
  previa?: boolean;
  permitirPendencias?: boolean;
}

export type ProposalPdf = { ok: true; buffer: Buffer } | { ok: false; motivo: string };

interface proposalItemForPdf {
  descricao: string;
  quantidade: number;
  preco_unitario_cents: number | null;
  desconto_cents: number;
  product_id: string | null;
}

export async function buildProposalPdf(
  admin: SupabaseClient,
  orgId: string,
  proposal: ProposalForPdf,
  options: ProposalPdfOptions,
): Promise<ProposalPdf> {
  const t = options.t;

  const { data: items } = await admin
    .from("crm_proposal_items")
    .select("*")
    .eq("organization_id", orgId)
    .eq("proposal_id", proposal.id)
    .order("position");
  const listOfItems = (items ?? []) as unknown as proposalItemForPdf[];

  const { data: contactToDoc } = proposal.template_slug && proposal.contact_id
    ? await admin
        .from("contacts")
        .select("name, display_name")
        .eq("organization_id", orgId)
        .eq("id", proposal.contact_id)
        .maybeSingle()
    : { data: null };
  const document = await buildProposalDocument(admin, orgId, proposal, contactToDoc ?? null);
  if (!document) {
    return { ok: false, motivo: t("Choose and confirm the proposal's template before sending.") };
  }
  if (!options.permitirPendencias && document.camposFaltando.length > 0) {
    return {
      ok: false,
      motivo: t("{n} document field(s) are missing before sending: {lista}. Open the proposal and fill them in.")
        .replace("{n}", String(document.camposFaltando.length))
        .replace("{lista}", document.camposFaltando.map((c) => t(c.rotulo)).join(", ")),
    };
  }

  const idsOfProduct = listOfItems.map((it) => it.product_id).filter((id): id is string => id !== null);
  const imagesByProduct = new Map<string, string | null>();
  if (idsOfProduct.length > 0) {
    const { data: products } = await admin
      .from("catalog_products")
      .select("id, imagem_url")
      .eq("organization_id", orgId)
      .in("id", idsOfProduct);
    for (const p of (products ?? []) as Array<{ id: string; imagem_url: string | null }>) {
      if (p.imagem_url === null) {
        imagesByProduct.set(p.id, null);
        continue;
      }
      try {
        assertSafeOutboundUrl(p.imagem_url);
        imagesByProduct.set(p.id, p.imagem_url);
      } catch {
        imagesByProduct.set(p.id, null);
      }
    }
  }

  const { data: contact } = await admin
    .from("contacts")
    .select("name, display_name, email, phone_number")
    .eq("organization_id", orgId)
    .eq("id", proposal.contact_id)
    .maybeSingle();
  const brand = await organizationBrandForPdf(admin, orgId);

  const itemsOfPdf = listOfItems.map((it) => ({
    descricao: it.descricao,
    quantidade: it.quantidade,
    precoUnitarioCents: it.preco_unitario_cents ?? 0,
    descontoCents: it.desconto_cents,
    imagemUrl: it.product_id ? (imagesByProduct.get(it.product_id) ?? null) : null,
  }));

  const buffer = await renderPdfDocument({
    titulo: proposal.titulo,
    numero: options.numero,
    ano: options.ano,
    versao: proposal.versao,
    destinatario: { nome: contactLabel(contact, t) },
    secoes: document.secoes,
    itens: itemsOfPdf,
    totalCents: proposal.total_cents,
    moeda: proposal.moeda,
    validUntil: proposal.valid_until,
    condicoes: proposal.condicoes,
    marca: { app_name: brand.appName, accent_hex: brand.accentHex, logoUrl: brand.logoUrl },
    ...(options.previa ? { previa: true } : {}),
  });
  return { ok: true, buffer };
}
