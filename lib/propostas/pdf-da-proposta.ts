// lib/propostas/pdf-da-proposta.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  montarDocumentoDaProposta,
  type PropostaParaDocumento,
} from "./documento/documento-da-proposta";
import { renderDocumentoPdf } from "./documento/pdf-do-documento";
import { marcaDaOrganizacaoParaPdf } from "./marca-da-organizacao-para-pdf";

/** A proposta como o PDF a lê — as colunas que `crm_proposals` precisa entregar. */
export interface PropostaParaPdf extends PropostaParaDocumento {
  id: string;
  contact_id: string | null;
  titulo: string;
  versao: number;
  condicoes: string | null;
}

export interface OpcoesDoPdfDaProposta {
  /** `null` em rascunho: é a prévia que mostra "sem número" no lugar dele. */
  numero: number | null;
  ano: number | null;
  t: (text: string) => string;
  /** Prévia de tela — o número ainda não existe e o PDF diz isso no lugar dele. */
  previa?: boolean;
  /** Quando true, a recusa por campo do documento sem preencher NÃO acontece: */
  permitirPendencias?: boolean;
}

/** `ok: false` traz o motivo JÁ TRADUZIDO: quem chama só o escreve no 422. */
export type PdfDaProposta = { ok: true; buffer: Buffer } | { ok: false; motivo: string };

interface proposalItemForPdf {
  descricao: string;
  quantidade: number;
  preco_unitario_cents: number | null;
  desconto_cents: number;
  product_id: string | null;
}

/** Monta o PDF de uma proposta — o mesmo arquivo para o envio e para a prévia. */
export async function montarPdfDaProposta(
  admin: SupabaseClient,
  orgId: string,
  proposal: PropostaParaPdf,
  options: OpcoesDoPdfDaProposta,
): Promise<PdfDaProposta> {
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
  const document = await montarDocumentoDaProposta(admin, orgId, proposal, contactToDoc ?? null);
  // Sem `template_slug` não há documento, e o que o cliente recebia nesse caso
  // era o PDF legado — sem as seções do modelo.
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

  // A imagem do item de catálogo (primeira foto/capa) viaja para o PDF.
  // Só leitura, filtrada pela organização;
  const idsOfProduct = listOfItems.map((it) => it.product_id).filter((id): id is string => id !== null);
  const imagesByProduct = new Map<string, string | null>();
  if (idsOfProduct.length > 0) {
    const { data: products } = await admin
      .from("catalog_products")
      .select("id, imagem_url")
      .eq("organization_id", orgId)
      .in("id", idsOfProduct);
    // Achado Importante da revisão C4: `imagem_url` é gravável por qualquer
    // manager+ da organização (rota de produto) e o schema só exige "é uma …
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
  const brand = await marcaDaOrganizacaoParaPdf(admin, orgId);

  const itemsOfPdf = listOfItems.map((it) => ({
    descricao: it.descricao,
    quantidade: it.quantidade,
    // `?? 0` só fecha o tipo: no `@react-pdf` a conta é a mesma com `null`
    // (a trava de `pricing_status` já recusou o item sem preço antes daqui).
    precoUnitarioCents: it.preco_unitario_cents ?? 0,
    descontoCents: it.desconto_cents,
    imagemUrl: it.product_id ? (imagesByProduct.get(it.product_id) ?? null) : null,
  }));

  const buffer = await renderDocumentoPdf({
    titulo: proposal.titulo,
    numero: options.numero,
    ano: options.ano,
    versao: proposal.versao,
    destinatario: { nome: rotuloDoContato(contact, t) },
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
