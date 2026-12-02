import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import type { DominioOficialDaContaResend } from "./resend-da-organizacao";
import {
  diagnosticarDominioDeEnvio,
  dominioDeEndereco,
  nomeDoDmarc,
  registrosOficiaisDeEnvio,
  textosDosRegistros,
  type ConsultaDns,
  type DiagnosticoDoDominioDeEnvio,
  type RespostasDns,
} from "./dominio-de-envio";

export interface ResolvedorDns {
  readonly txt: (nameLocal: string) => Promise<readonly (readonly string[])[]>;
  readonly mx: (
    nameLocal2: string,
  ) => Promise<readonly { readonly exchange: string; readonly priority: number }[]>;
  readonly cname: (nameLocal3: string) => Promise<readonly string[]>;
}
export const RESOLVEDOR_DO_SISTEMA: ResolvedorDns = {
  txt: (nameLocal4) => resolveTxt(nameLocal4),
  mx: (nameLocal5) => resolveMx(nameLocal5),
  cname: (nameLocal6) => resolveCname(nameLocal6),
};

async function query<T>(
  question: () => Promise<T>,
  empty: T,
): Promise<{ dados: T; indisponivel: boolean }> {
  try {
    return { dados: await question(), indisponivel: false };
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
    return { dados: empty, indisponivel: code !== "ENOTFOUND" && code !== "ENODATA" };
  }
}

export async function respostasDnsDoDominio(
  account: DominioOficialDaContaResend,
  resolver: ResolvedorDns = RESOLVEDOR_DO_SISTEMA,
): Promise<RespostasDns | null> {
  const domain = dominioDeEndereco(account.name);
  if (!domain) return null;
  const queries = await Promise.all(
    registrosOficiaisDeEnvio(account).map(async (record): Promise<ConsultaDns> => {
      if (!record.consultavel) return { registro: record, valores: [], indisponivel: true };
      const response = await query(async () => {
        if (record.tipoDns === "TXT")
          return textosDosRegistros(await resolver.txt(record.nome));
        if (record.tipoDns === "CNAME") return [...(await resolver.cname(record.nome))];
        return (await resolver.mx(record.nome)).map(
          (r) =>
            `${r.priority} ${r.exchange === "." ? "." : r.exchange.trim().replace(/\.$/, "")}`,
        );
      }, [] as string[]);
      return { registro: record, valores: response.dados, indisponivel: response.indisponivel };
    }),
  );
  const dmarc = await query(
    () => resolver.txt(nomeDoDmarc(domain)),
    [] as readonly (readonly string[])[],
  );
  return { consultas: queries, dmarcTxt: dmarc.dados, dmarcIndisponivel: dmarc.indisponivel };
}

export type ConferenciaDoDominioDeEnvio =
  | { readonly ok: true; readonly diagnostico: DiagnosticoDoDominioDeEnvio }
  | {
      readonly ok: false;
      readonly motivo: "dominio_invalido";
      readonly bloqueios: readonly string[];
    };

export async function conferirDominioDeEnvio(
  accountLocal: DominioOficialDaContaResend,
  options: { readonly resolvedor?: ResolvedorDns; readonly agora?: () => Date } = {},
): Promise<ConferenciaDoDominioDeEnvio> {
  const responses = await respostasDnsDoDominio(accountLocal, options.resolvedor ?? RESOLVEDOR_DO_SISTEMA);
  const diagnosis =
    responses &&
    diagnosticarDominioDeEnvio(
      accountLocal,
      responses,
      (options.agora ?? (() => new Date()))().toISOString(),
    );
  return diagnosis
    ? { ok: true, diagnostico: diagnosis }
    : {
        ok: false,
        motivo: "dominio_invalido",
        bloqueios: ["The domain reported by the account couldn't be checked."],
      };
}
