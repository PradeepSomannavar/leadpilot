/** A EMISSÃO do atestado: renderiza, assina e guarda — devolvendo os metadados. */
import { codigoCurto, codigoDeAutenticidade, type AlgoritmoDoCodigo, type DadosDoAtestado } from "@/lib/lgpd/atestado-de-anonimizacao";
import { renderAtestadoPdf } from "@/lib/lgpd/atestado-renderer";
import { signPdfPades } from "@/lib/lgpd/pades-signer";

/** O mesmo bucket do relatório do art. 18, II — um lugar só para o que é do titular. */
export const BUCKET_DO_ATESTADO = "lgpd-exports";

/**
 * A chave é a MESMA do `pades-signer` (`LGPD_SIGNING_KEY`), lida do ambiente do
 * processo — não de configuração por organização:
 */
function chaveDeAssinatura(): string | null {
  return process.env.LGPD_SIGNING_KEY ?? null;
}

export interface AtestadoEmitido {
  /** Caminho no bucket — é por ele que a rota de download assina a URL. */
  path: string;
  /** Código completo (64 hex), para reconferência. */
  codigo: string;
  /** O recorte citável impresso no papel e lido ao telefone. */
  codigo_curto: string;
  algoritmo: AlgoritmoDoCodigo;
  /** SHA-256 do PDF GRAVADO (assinado). */
  sha256: string;
  /** PAdES de verdade? `false` = assinatura degradada, como no resto do produto. */
  pades: boolean;
  emitido_em: string;
  bytes: number;
}

/** O mínimo do cliente admin que a emissão usa (o teste passa um dublê). */
type ClienteComStorage = {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        corpo: Buffer,
        opcoes?: { contentType?: string; upsert?: boolean },
      ): Promise<{ error: { message: string } | null }>;
    };
  };
};

/** Emite o atestado de um pedido já executado. */
export async function emitirAtestadoDeAnonimizacao(
  admin: ClienteComStorage,
  dados: DadosDoAtestado,
): Promise<AtestadoEmitido> {
  const { codigo, algoritmo } = codigoDeAutenticidade(dados, chaveDeAssinatura());
  const pdf = await renderAtestadoPdf({ dados, codigo: codigoCurto(codigo), algoritmo });
  const assinado = await signPdfPades(pdf);

  // A org vem PRIMEIRO no caminho, como no relatório do art. 18, II
  // (`{org}/{pedido}/report.pdf`):
  const path = `${dados.organization_id}/${dados.request_id}/atestado.pdf`;
  const { error } = await admin.storage.from(BUCKET_DO_ATESTADO).upload(path, assinado.signed, {
    contentType: "application/pdf",
    // Regravar o mesmo caminho é o que torna a retomada do pedido idempotente
    // em vez de acumular `atestado(1).pdf` no bucket.
    upsert: true,
  });
  if (error) throw new Error(`atestado_upload_failed: ${error.message}`);

  return {
    path,
    codigo,
    codigo_curto: codigoCurto(codigo),
    algoritmo,
    sha256: assinado.sha256,
    pades: assinado.signed_pades,
    emitido_em: new Date().toISOString(),
    bytes: assinado.signed.length,
  };
}
