/** A ORIGEM DA PÁGINA, QUANDO A PESSOA CHEGA PELO WHATSAPP. */
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** Versão do formato. O parser ignora qualquer outra, em vez de chutar. */
export const VERSAO_DO_CODIGO = "dk1";

/** As chaves aceitas, e nada mais. */
export const CHAVES_DE_UTM = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  // Os três níveis abaixo da campanha. Quem opera tráfego lê "de onde veio" em
  // quatro níveis (campanha, conjunto, anúncio, posicionamento), e até aqui só o …
  "utm_adset",
  "utm_ad",
  "utm_placement",
  "gclid",
  "fbclid",
] as const;

/** Teto por valor. Nada legítimo chega perto disso; colagem aleatória chega. */
const TAMANHO_MAXIMO_DO_VALOR = 200;

/** Teto do código INTEIRO — o "tamanho máximo" do contrato, com um número só. */
export const TAMANHO_MAXIMO_DO_CODIGO = 3000;

export interface OrigemDaPagina {
  /** Só chaves de `CHAVES_DE_UTM`, já normalizadas, e nunca vazio. */
  utm: Record<string, string>;
  /** Quando o marcador foi lido — do relógio de quem INGERE, não da página. */
  capturadaEm: string | null;
}

const RE_DO_CODIGO = new RegExp(
  `\\[${VERSAO_DO_CODIGO}:([A-Za-z0-9_-]{1,${TAMANHO_MAXIMO_DO_CODIGO}})\\]`,
);

/** Normaliza `{"  UTM_SOURCE  ": " ig "}` → `{ utm_source: "ig" }`. */
export function normalizarUtm(carga: unknown): Record<string, string> {
  if (!carga || typeof carga !== "object" || Array.isArray(carga)) return {};
  const utm: Record<string, string> = {};
  for (const [bruta, valor] of Object.entries(carga as Record<string, unknown>)) {
    const chave = bruta.trim().toLowerCase();
    if (!(CHAVES_DE_UTM as readonly string[]).includes(chave)) continue;
    if (typeof valor !== "string") continue;
    const limpo = valor.trim().slice(0, TAMANHO_MAXIMO_DO_VALOR);
    if (limpo === "") continue;
    utm[chave] = limpo;
  }
  return utm;
}

/** O código que a página embute no `?text=` do `wa.me`. */
export function montarCodigoDeOrigemDoSite(utm: Record<string, string>): string | null {
  const normalizado = normalizarUtm(utm);
  if (Object.keys(normalizado).length === 0) return null;
  const ordenado: Record<string, string> = {};
  for (const chave of [...Object.keys(normalizado)].sort()) ordenado[chave] = normalizado[chave]!;
  const carga = Buffer.from(JSON.stringify(ordenado), "utf8").toString("base64url");
  // O teto é conferido AQUI também, e não só no parser: sem isto a página monta
  // um link que a ingestão recusa calada, e quem montou não tem como descobrir.
  if (carga.length > TAMANHO_MAXIMO_DO_CODIGO) return null;
  return `[dk${VERSAO_DO_CODIGO.slice(2)}:${carga}]`;
}

/** Procura o código no texto e devolve a origem — ou `null`. */
export function extrairOrigemDaPagina(texto: string | null | undefined): OrigemDaPagina | null {
  if (!texto) return null;
  const achado = RE_DO_CODIGO.exec(texto);
  if (!achado?.[1]) return null;
  try {
    const json = Buffer.from(achado[1], "base64url").toString("utf8");
    const utm = normalizarUtm(JSON.parse(json));
    if (Object.keys(utm).length === 0) return null;
    return { utm, capturadaEm: null };
  } catch {
    // Marcador truncado, carga que não é JSON, base64 que não decodifica:
    // tudo isso é "não há origem nesta mensagem", e não um erro.
    return null;
  }
}

/** Grava a origem da página no contato, pela função que já existe. */
export async function estamparOrigemDaPagina(
  admin: Admin,
  organizationId: string,
  contactId: string,
  origem: OrigemDaPagina,
  inferencia?: { inferidaPor: "horario"; sourceAnterior: string | null },
): Promise<boolean> {
  const { error } = await admin.rpc("fn_estampar_atribuicao_de_anuncio", {
    p_org: organizationId,
    p_contact: contactId,
    p_platform: "site",
    p_metadata: {
      ad_platform: "site",
      ad_source_id: null,
      origem: "site",
      origem_capturada_em: origem.capturadaEm,
      // `origem_inferida_source_anterior` é o que a origem deduzida desfeita devolve ao contato
      // (`desfazerOrigemDeduzida`): a estampa troca `source` para "site".
      ...(inferencia
        ? {
            origem_inferida_por: inferencia.inferidaPor,
            origem_inferida_source_anterior: inferencia.sourceAnterior,
          }
        : {}),
      ...origem.utm,
    },
  });
  return !error;
}

/** A origem só vale na PRIMEIRA mensagem do contato. */
export async function ehAPrimeiraMensagemDoContato(
  admin: Admin,
  organizationId: string,
  contactId: string,
  messageId: string | null,
): Promise<boolean> {
  const { data, count, error } = await admin
    .from("messages")
    .select("id", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("direction", "inbound")
    .order("sent_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !data) return false;
  if (messageId) return data.id === messageId;
  return (count ?? 0) === 1;
}
