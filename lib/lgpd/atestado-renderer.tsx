/**
 * O PDF do atestado de anonimização.
 *
 * ─── ESTE DOCUMENTO NÃO LEVA MARCA — é decisão, não esquecimento ────────────
 *
 * Mesma régua do relatório do art. 18, II (`lib/lgpd/pdf-renderer.tsx`): o
 * papel imprime o CONTROLADOR e o encarregado; não imprime a marca de quem
 * licenciou o software, não leva logo e não leva cor. Quem responde pelos dados
 * é quem executou o apagamento, e nomear o revendedor (operador) num documento
 * jurídico inverteria os papéis.
 *
 * ─── O QUE ESTE PAPEL NÃO IMPRIME (CR do PR #3321, itens 1 e 2) ────────────
 *
 * (1) Não imprime a identidade do titular — nem o nome, nem o documento, nem os
 * contatos, nem mascarados. O que o documento atesta é o apagamento; reimprimir
 * aqui o dado apagado criaria uma cópia nova, sem prazo e fora do alcance da
 * cascata de exclusão. O requerente é identificado pelo PROTOCOLO do pedido.
 * (2) Não cita lei: a citação do perfil do país (`citacaoDaLei`) é a do direito
 * de ACESSO (`LGPD Art. 18, II` no Brasil, `RGPD art. 15.º` em Portugal), e num
 * atestado de eliminação ela afirmaria um direito que o titular não exerceu
 * neste pedido. Cabeçalho sem lei é melhor que cabeçalho com o artigo errado.
 *
 * Consequência prática: `Stylesheet` de módulo, sem `oklch()`/`var(--x)` — que o
 * @react-pdf descarta em silêncio, gerando PDF válido com a cor perdida.
 *
 * O CONTEÚDO vem pronto de `atestado-de-anonimizacao.ts` (declaração, campos e
 * código): este arquivo só desenha. É o que permite testar o texto sem abrir
 * PDF, e o PDF sem redigitar texto.
 */
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import React from "react";

import {
  VERSAO_DO_ATESTADO,
  dataHoraNoFuso,
  textoDaDeclaracao,
  type AlgoritmoDoCodigo,
  type DadosDoAtestado,
} from "@/lib/lgpd/atestado-de-anonimizacao";

export interface PropsDoAtestado {
  dados: DadosDoAtestado;
  /** O código já calculado (16 hex citáveis) e o que de fato o produziu. */
  codigo: string;
  algoritmo: AlgoritmoDoCodigo;
}

const styles = StyleSheet.create({
  page: { paddingVertical: 44, paddingHorizontal: 44, fontSize: 9.5, fontFamily: "Helvetica", color: "#111111" },
  header: { borderBottomWidth: 1, borderBottomColor: "#111111", paddingBottom: 10, marginBottom: 14 },
  title: { fontSize: 15, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  subtitle: { fontSize: 8.5, color: "#444444" },
  section: { marginBottom: 12 },
  sectionTitle: { fontSize: 10, fontFamily: "Helvetica-Bold", marginBottom: 5, textTransform: "uppercase" },
  row: { flexDirection: "row", marginBottom: 2.5 },
  label: { width: 132, color: "#444444" },
  value: { flex: 1 },
  declaracao: { lineHeight: 1.5, textAlign: "justify" },
  destaque: { fontFamily: "Helvetica-Bold" },
  caixa: { borderWidth: 1, borderColor: "#111111", padding: 8, marginTop: 4 },
  caixaTitulo: { fontSize: 8, color: "#444444", marginBottom: 3, textTransform: "uppercase" },
  codigo: { fontSize: 13, fontFamily: "Courier-Bold", letterSpacing: 1, marginBottom: 3 },
  notaFina: { fontSize: 7.5, color: "#444444", lineHeight: 1.35 },
  footer: { position: "absolute", bottom: 22, left: 44, right: 44, fontSize: 7, color: "#666666" },
});

export function AtestadoDeAnonimizacaoPdf({ dados, codigo, algoritmo }: PropsDoAtestado): React.ReactElement {
  const e = dados.evidencia;
  const executor = e.executor
    ? `${e.executor.nome}${e.executor.papel ? ` — ${e.executor.papel}` : ""}${e.executor.email ? ` <${e.executor.email}>` : ""}`
    : "automatic system execution";
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>Personal Data Anonymization Certificate</Text>
          <Text style={styles.subtitle}>{`Protocolo #${dados.request_id.slice(0, 8)}`}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Controlador</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Legal name:</Text>
            <Text style={styles.value}>{dados.organization_name}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>CNPJ:</Text>
            <Text style={styles.value}>{dados.organization_document ?? "not registered"}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Encarregado (DPO):</Text>
            <Text style={styles.value}>{dados.organization_email ?? "not registered"}</Text>
          </View>
        </View>

        {/*
          O requerente entra pelo PROTOCOLO, e só por ele: o papel atesta o
          apagamento, e reimprimir nome/documento/contato — mesmo mascarados —
          guardaria numa cópia nova o dado que a cascata acabou de apagar.
        */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Requerente</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Protocolo:</Text>
            <Text style={styles.value}>{dados.request_id}</Text>
          </View>
          <Text style={styles.notaFina}>
            The requester is identified only by the request's reference number: this document doesn't reproduce the data subject's name, document or contact — not even masked. It's the audit trail that keeps the link to the request.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Declaration</Text>
          <Text style={styles.declaracao}>{textoDaDeclaracao(dados)}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Execution</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Data e hora:</Text>
            <Text style={styles.value}>{dataHoraNoFuso(e.em, dados.fuso)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Executado por:</Text>
            <Text style={styles.value}>{executor}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>IP de origem:</Text>
            <Text style={styles.value}>{e.ip ?? "without a human act (automatic execution)"}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Origin of the request:</Text>
            <Text style={styles.value}>{e.origem === "aprovacao_manual" ? "approval on the dashboard" : "automática"}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Escopo:</Text>
            <Text style={styles.value}>
              {dados.escopo === "tenant" ? "organization's complete base" : "data subject's data"}
            </Text>
          </View>
        </View>

        <View style={styles.caixa}>
          <Text style={styles.caixaTitulo}>
            {algoritmo === "hmac-sha256"
              ? "Authenticity code (HMAC-SHA256)"
              : "Integrity code (SHA-256 — installation without a signing key)"}
          </Text>
          <Text style={styles.codigo}>{codigo}</Text>
          <Text style={styles.notaFina}>
            {algoritmo === "hmac-sha256"
              ? "Produced with this installation's signing key over the fields declared in this document: only whoever has the key can reproduce the code, and any edit to any field invalidates it."
              : "This installation has no signing key set up: the code proves the declared fields weren't edited, but doesn't prove the document's origin."}
            {` Format ${VERSAO_DO_ATESTADO}. The code can be cited and rechecked by the controller.`}
          </Text>
        </View>

        <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) =>
          `Document generated automatically by the controller's system · page ${pageNumber} of ${totalPages}`
        } />
      </Page>
    </Document>
  );
}

export async function renderAtestadoPdf(props: PropsDoAtestado): Promise<Buffer> {
  const element = <AtestadoDeAnonimizacaoPdf {...props} />;
  return (await renderToBuffer(element)) as Buffer;
}
