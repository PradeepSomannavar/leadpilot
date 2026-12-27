
import { shortCode, authenticityCode, type AlgoritmoDoCodigo, type CertificateData } from "@/lib/lgpd/anonymization-certificate";
import { renderCertificatePdf } from "@/lib/lgpd/certificate-renderer";
import { signPdfPades } from "@/lib/lgpd/pades-signer";


export const CERTIFICATE_BUCKET = "lgpd-exports";


function signingKey(): string | null {
  return process.env.LGPD_SIGNING_KEY ?? null;
}

export interface IssuedCertificate {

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


export async function issueAnonymizationCertificate(
  admin: ClientWithStorage,
  data: CertificateData,
): Promise<IssuedCertificate> {
  const { codigo: code, algoritmo: algorithm } = authenticityCode(data, signingKey());
  const pdf = await renderCertificatePdf({ dados: data, codigo: shortCode(code), algoritmo: algorithm });
  const signed = await signPdfPades(pdf);



  const path = `${data.organization_id}/${data.request_id}/atestado.pdf`;
  const { error } = await admin.storage.from(CERTIFICATE_BUCKET).upload(path, signed.signed, {
    contentType: "application/pdf",


    upsert: true,
  });
  if (error) throw new Error(`atestado_upload_failed: ${error.message}`);

  return {
    path,
    codigo: code,
    codigo_curto: shortCode(code),
    algoritmo: algorithm,
    sha256: signed.sha256,
    pades: signed.signed_pades,
    emitido_em: new Date().toISOString(),
    bytes: signed.signed.length,
  };
}
