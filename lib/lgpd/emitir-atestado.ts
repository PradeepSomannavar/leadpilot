
import { codigoCurto, codigoDeAutenticidade, type AlgoritmoDoCodigo, type DadosDoAtestado } from "@/lib/lgpd/atestado-de-anonimizacao";
import { renderAtestadoPdf } from "@/lib/lgpd/atestado-renderer";
import { signPdfPades } from "@/lib/lgpd/pades-signer";


export const BUCKET_DO_ATESTADO = "lgpd-exports";


function signingKey(): string | null {
  return process.env.LGPD_SIGNING_KEY ?? null;
}

export interface AtestadoEmitido {

  path: string;

  codigo: string;

  codigo_curto: string;
  algoritmo: AlgoritmoDoCodigo;
  sha256: string;

  pades: boolean;
  emitido_em: string;
  bytes: number;
}


type ClientWithStorage = {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Buffer,
        options?: { contentType?: string; upsert?: boolean },
      ): Promise<{ error: { message: string } | null }>;
    };
  };
};


export async function emitirAtestadoDeAnonimizacao(
  admin: ClientWithStorage,
  data: DadosDoAtestado,
): Promise<AtestadoEmitido> {
  const { codigo: code, algoritmo: algorithm } = codigoDeAutenticidade(data, signingKey());
  const pdf = await renderAtestadoPdf({ dados: data, codigo: codigoCurto(code), algoritmo: algorithm });
  const signed = await signPdfPades(pdf);



  const path = `${data.organization_id}/${data.request_id}/atestado.pdf`;
  const { error } = await admin.storage.from(BUCKET_DO_ATESTADO).upload(path, signed.signed, {
    contentType: "application/pdf",


    upsert: true,
  });
  if (error) throw new Error(`atestado_upload_failed: ${error.message}`);

  return {
    path,
    codigo: code,
    codigo_curto: codigoCurto(code),
    algoritmo: algorithm,
    sha256: signed.sha256,
    pades: signed.signed_pades,
    emitido_em: new Date().toISOString(),
    bytes: signed.signed.length,
  };
}
