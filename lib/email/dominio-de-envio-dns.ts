import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import type { OfficialResendAccountDomain } from "./resend-da-organizacao";
import {
  diagnoseSendingDomain,
  domainFromAddress,
  dmarcName,
  officialSendingRecords,
  recordTexts,
  type DnsQuery,
  type SendingDomainDiagnosis,
  type DnsResponses,
} from "./dominio-de-envio";

export interface DnsResolver {
  readonly txt: (nameLocal: string) => Promise<readonly (readonly string[])[]>;
  readonly mx: (
    nameLocal2: string,
  ) => Promise<readonly { readonly exchange: string; readonly priority: number }[]>;
  readonly cname: (nameLocal3: string) => Promise<readonly string[]>;
}
export const SYSTEM_RESOLVER: DnsResolver = {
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

export async function domainDnsResponses(
  account: OfficialResendAccountDomain,
  resolver: DnsResolver = SYSTEM_RESOLVER,
): Promise<DnsResponses | null> {
  const domain = domainFromAddress(account.name);
  if (!domain) return null;
  const queries = await Promise.all(
    officialSendingRecords(account).map(async (record): Promise<DnsQuery> => {
      if (!record.consultavel) return { registro: record, valores: [], indisponivel: true };
      const response = await query(async () => {
        if (record.tipoDns === "TXT")
          return recordTexts(await resolver.txt(record.nome));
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
    () => resolver.txt(dmarcName(domain)),
    [] as readonly (readonly string[])[],
  );
  return { consultas: queries, dmarcTxt: dmarc.dados, dmarcIndisponivel: dmarc.indisponivel };
}

export type SendingDomainCheck =
  | { readonly ok: true; readonly diagnostico: SendingDomainDiagnosis }
  | {
      readonly ok: false;
      readonly motivo: "dominio_invalido";
      readonly bloqueios: readonly string[];
    };

export async function checkSendingDomain(
  accountLocal: OfficialResendAccountDomain,
  options: { readonly resolvedor?: DnsResolver; readonly agora?: () => Date } = {},
): Promise<SendingDomainCheck> {
  const responses = await domainDnsResponses(accountLocal, options.resolvedor ?? SYSTEM_RESOLVER);
  const diagnosis =
    responses &&
    diagnoseSendingDomain(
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
