/**
 * O app OAuth do Google desta INSTALAÇÃO — e o único lugar que monta o
 * endereço de retorno.
 */

import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

/** O caminho da rota de callback. Tem de estar registrado no console do Google. */
export const CAMINHO_DO_CALLBACK = "/api/v1/agenda/google/callback";

/** Os nomes das variáveis, para a tela poder dizer exatamente o que falta. */
export const VARIAVEIS_DO_GOOGLE = ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET"] as const;

export interface AppDoGoogleConfigurado {
  clientId: string;
  clientSecret: string;
  /** Absoluto, e idêntico nos dois lados do fluxo. */
  redirectUri: string;
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** O endereço de retorno, derivado da URL pública da instalação. */
export function enderecoDeRetorno(urlDaAplicacao: string = env.NEXT_PUBLIC_APP_URL): string {
  const base = texto(urlDaAplicacao).replace(/\/+$/, "");
  return `${base}${CAMINHO_DO_CALLBACK}`;
}

/**
 * A URL canônica continua sendo a do ambiente, mas uma pessoa desenvolvendo
 * no próprio computador pode abrir o mesmo processo por `localhost` enquanto …
 */
export function origemLocalDoNavegador(origem: string | null | undefined): string | null {
  if (!origem) return null;
  try {
    const url = new URL(origem);
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return url.origin;
  } catch {
    // Cabeçalho ausente ou inválido: a URL canônica segue sendo o piso seguro.
  }
  return null;
}

/**
 * A URL montada pelo runtime pode refletir a URL canônica da instalação mesmo
 * quando o navegador abriu o Docker por localhost.
 */
export function origemLocalDosCabecalhos(cabecalhos: Pick<Headers, "get">): string | null {
  const host = cabecalhos.get("x-forwarded-host") ?? cabecalhos.get("host");
  const protocolo = (cabecalhos.get("x-forwarded-proto") ?? "http").split(",")[0]?.trim() || "http";
  return origemLocalDoNavegador(host ? `${protocolo}://${host}` : null);
}

/** O que o AMBIENTE traz — puro, síncrono, sem banco. */
export function configuracaoDoAmbiente(urlDaAplicacao?: string): AppDoGoogleConfigurado | null {
  const clientId = texto(env.GOOGLE_CALENDAR_CLIENT_ID);
  const clientSecret = texto(env.GOOGLE_CALENDAR_CLIENT_SECRET);
  if (!clientId || !clientSecret) return null;

  // ⚠️ NÃO há guarda para `NEXT_PUBLIC_APP_URL` vazia aqui, e a ausência é
  // deliberada:
  return { clientId, clientSecret, redirectUri: enderecoDeRetorno(urlDaAplicacao) };
}

/** Memo de processo com TTL, cópia declarada de `lib/branding/instalacao.ts`. */
const TTL_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var __memoDoAppDoGoogle: { readonly valor: LinhaDoApp | null; readonly expiraEm: number } | null | undefined;
  /**
   * Contador de escritas. Mora no `globalThis` pelo mesmo motivo que o memo — a
   * rota que grava e a tela que renderiza são duas instâncias do módulo, e um …
   */
  // eslint-disable-next-line no-var
  var __geracaoDoAppDoGoogle: number | undefined;
}

interface LinhaDoApp {
  client_id: string | null;
  client_secret_encrypted: string | null;
}

/** Chamada por quem ESCREVE a credencial — a server action do /admin. */
export function invalidarCredencialDoGoogle(): void {
  // A geração sobe ANTES de zerar: quem estiver lendo agora fica marcado como
  // anterior a esta escrita e não poderá reinstalar o que leu.
  globalThis.__geracaoDoAppDoGoogle = (globalThis.__geracaoDoAppDoGoogle ?? 0) + 1;
  globalThis.__memoDoAppDoGoogle = null;
}

async function linhaDoBanco(): Promise<LinhaDoApp | null> {
  const memo = globalThis.__memoDoAppDoGoogle;
  if (memo && memo.expiraEm > Date.now()) return memo.valor;

  // A geração é lida ANTES da ida ao banco, e conferida depois. Sem isso o memo
  // sofre lost-update:
  const geracao = globalThis.__geracaoDoAppDoGoogle ?? 0;
  let valor: LinhaDoApp | null = null;
  try {
    const { data, error } = await createAdminClient()
      .from("platform_google_oauth")
      .select("client_id, client_secret_encrypted")
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next dentro de um render: sem o `signal`,
      // uma 2ª leitura do MESMO render, feita depois de uma escrita ter invalidado o
      // memo, recebe a resposta de ANTES dela e a memoiza. O porquê inteiro está em
      // `lerLinha` de `lib/branding/instalacao.ts` (#1218). Nunca é abortado.
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    // Clone que ainda não aplicou a 0201 devolve 42P01 aqui. Isso NÃO é erro
    // desta instalação — é o piso de rollback funcionando, e o `.env` assume.
    if (error) {
      logger.info("[agenda.google.config] sem credencial no banco; vale o .env", {
        codigo: error.code,
      });
    } else {
      valor = (data as LinhaDoApp | null) ?? null;
    }
  } catch (err) {
    // NUNCA LANÇA: esta função é chamada no render da Agenda, e um throw aqui é
    // 500 na tela inteira. Mesma disciplina do resolvedor de marca.
    logger.warn("[agenda.google.config] leitura falhou; vale o .env", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  // Só memoiza quem não perdeu uma escrita no meio do caminho — a leitura em
  // voo devolve o valor velho a quem a chamou, mas não o reinstala no memo.
  if ((globalThis.__geracaoDoAppDoGoogle ?? 0) === geracao) {
    globalThis.__memoDoAppDoGoogle = { valor, expiraEm: Date.now() + TTL_MS };
  }
  return valor;
}

/** A configuração em vigor, ou `null` quando a instalação não tem app OAuth. */
export async function configuracaoDoGoogle(urlDaAplicacao?: string): Promise<AppDoGoogleConfigurado | null> {
  const linha = await linhaDoBanco();
  const clientId = texto(linha?.client_id);
  const cifrado = texto(linha?.client_secret_encrypted);

  if (clientId && cifrado) {
    const segredo = await decryptWebhookSecret(createAdminClient(), cifrado);
    // Decifra falhou (chave mestra trocada, linha corrompida): NÃO usa o
    // client_id do banco com o secret do .env — misturar as duas fontes daria um …
    if (segredo) {
      return { clientId, clientSecret: segredo, redirectUri: enderecoDeRetorno(urlDaAplicacao) };
    }
    logger.warn("[agenda.google.config] segredo do banco não decifrou; vale o .env inteiro");
  }

  return configuracaoDoAmbiente(urlDaAplicacao);
}

/** Conectar o Google está disponível nesta instalação? */
export async function googleEstaConfigurado(): Promise<boolean> {
  return (await configuracaoDoGoogle()) !== null;
}

/** O que falta, pelo nome — para a tela dizer em vez de só desabilitar o botão. */
export async function faltaParaConectarOGoogle(): Promise<string[]> {
  if (await configuracaoDoGoogle()) return [];
  const faltando: string[] = [];
  if (!texto(env.GOOGLE_CALENDAR_CLIENT_ID)) faltando.push("GOOGLE_CALENDAR_CLIENT_ID");
  if (!texto(env.GOOGLE_CALENDAR_CLIENT_SECRET)) faltando.push("GOOGLE_CALENDAR_CLIENT_SECRET");
  // `NEXT_PUBLIC_APP_URL` não entra: ela tem default e validação de URL em
  // `lib/env.ts`, então nunca falta.
  return faltando;
}
