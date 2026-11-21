/** A marca da instalação, no BANCO — leitura, semeadura e o estado da falha. */

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

import { ehHexValido, normalizarHex } from "./rampa";
import type { LinhaDaInstalacao } from "./resolve";

/** A linha inteira de `platform_branding`. O resolvedor só conhece três campos. */
export type LinhaDaMarca = LinhaDaInstalacao & {
  readonly show_powered_by: boolean;
  readonly seeded_from_env: boolean;
  readonly fallback_at: string | null;
  readonly fallback_reason: string | null;
};

/** O que o `.env` tem a promover. `null` = o ambiente não fala de marca. */
export type SementeDoAmbiente = {
  readonly app_name: string | null;
  readonly logo_url: string | null;
  readonly accent_hex: string | null;
  /** A cor do TEMA ESCURO (#2482, migration 0627). Opcional: linha antiga não a tem. */
  readonly accent_dark_hex?: string | null;
};

/** ⚠️ Coluna nova aqui é TUDO OU NADA por construção, e isso é escolha declarada. */
const COLUNAS =
  "app_name, logo_url, logo_path, logo_dark_path, favicon_path, accent_hex, accent_dark_hex, show_powered_by, seeded_from_env, fallback_at, fallback_reason";

/** Códigos de recusa — os que significam "a cor configurada NÃO pintou". */
const CODIGOS_DE_RECUSA: ReadonlySet<string> = new Set([
  "envelope_malformado",
  "semente_invalida",
  "formato_desconhecido",
  "papel_desconhecido",
  "derivacao_falhou",
  "nome_de_token_invalido",
  "valor_fora_da_allowlist",
  "saida_suspeita",
]);

/** O que o `.env` promove na primeira leitura. */
export function sementeDoAmbiente(fonte: {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
}): SementeDoAmbiente | null {
  const texto = (v: string | undefined) => {
    const t = (v ?? "").trim();
    return t.length > 0 ? t : null;
  };
  const hexCru = (fonte.APP_ACCENT_HEX ?? "").trim();
  const semente: SementeDoAmbiente = {
    app_name: texto(fonte.APP_NAME),
    logo_url: texto(fonte.APP_LOGO_URL),
    accent_hex: ehHexValido(hexCru) ? normalizarHex(hexCru) : null,
  };
  const temAlgo =
    semente.app_name !== null || semente.logo_url !== null || semente.accent_hex !== null;
  return temAlgo ? semente : null;
}

export type Semeadura = "inserir" | "completar" | "nao";

/** Decide se o `.env` promove — e é aqui que mora a regra que protege o operador. */
export function precisaSemear(
  linha: LinhaDaMarca | null,
  semente: SementeDoAmbiente | null,
): Semeadura {
  if (!semente) return "nao";
  if (!linha) return "inserir";
  if (!linha.seeded_from_env) return "nao";
  const vazia =
    !(linha.app_name ?? "").trim() &&
    !(linha.logo_url ?? "").trim() &&
    !(linha.accent_hex ?? "").trim();
  return vazia ? "completar" : "nao";
}

/** O motivo do fallback, ou `null` quando não houve recusa. */
export function motivoDoFallback(
  motivos: readonly { readonly codigo: string; readonly alvo?: string | null }[],
): string | null {
  const recusas = motivos.filter((m) => CODIGOS_DE_RECUSA.has(m.codigo));
  if (recusas.length === 0) return null;
  const rotulos = [
    ...new Set(recusas.map((m) => (m.alvo ? `${m.codigo}@${m.alvo}` : m.codigo))),
  ].sort();
  // Corte defensivo: `fallback_reason` é `text` e não tem limite no banco, mas
  // uma string sem teto num campo que a tela vai mostrar é como se cria um …
  const texto = rotulos.join(", ");
  return texto.length > 500 ? `${texto.slice(0, 497)}…` : texto;
}

// ── I/O ──────────────────────────────────────────────────────────────────────

/**
 * Curto de propósito. O que a invalidação da escrita já cobre (o processo do
 * app) não precisa de TTL nenhum;
 */
const TTL_MS = 30_000;

type Memoria = { readonly linha: LinhaDaMarca | null; readonly expiraEm: number };

/**
 * O memo mora no PROCESSO, e não num `let` deste módulo. A diferença não é
 * estilo:
 */
declare global {
  var __memoDaMarcaDaInstalacao: Memoria | null | undefined;
  /**
   * Contador de escritas. Mora em `globalThis` pelo MESMO motivo que o memo — e
   * o motivo está escrito acima:
   */
  var __geracaoDaMarcaDaInstalacao: number | undefined;
}

function memoEmVigor(): Memoria | null {
  return globalThis.__memoDaMarcaDaInstalacao ?? null;
}

function guardarMemo(valor: Memoria | null): void {
  globalThis.__memoDaMarcaDaInstalacao = valor;
}

/** Chamada por quem ESCREVE a marca — server action ou rota. */
export function invalidarMarcaDaInstalacao(): void {
  // A geração sobe ANTES de zerar: quem estiver lendo agora fica marcado como
  // anterior a esta escrita e não poderá reinstalar o que leu.
  globalThis.__geracaoDaMarcaDaInstalacao = (globalThis.__geracaoDaMarcaDaInstalacao ?? 0) + 1;
  guardarMemo(null);
}

/**
 * Avisos já registrados neste processo, para o log não repetir a cada render.
 * Mesmo desenho do `motivosRegistrados` de `app/layout.tsx`.
 */
const avisosRegistrados = new Set<string>();

function avisarUmaVez(chave: string, mensagem: string, contexto: Record<string, unknown>): void {
  if (avisosRegistrados.has(chave)) return;
  avisosRegistrados.add(chave);
  logger.warn(mensagem, contexto);
}

/** Lê (e, na primeira vez, semeia) a marca da instalação. */
export async function marcaDaInstalacao(
  opcoes: { semMemo?: boolean } = {},
): Promise<LinhaDaMarca | null> {
  // Saída enviada é irreversível: deve ler a marca atual, inclusive se outro
  // processo a alterou. A fachada mantém o cache; envio não o lê nem o grava.
  if (opcoes.semMemo) {
    const lido = await lerOuSemear();
    return lido === "erro" ? null : lido;
  }
  const memoria = memoEmVigor();
  if (memoria && memoria.expiraEm > Date.now()) return memoria.linha;

  // A geração é lida ANTES do await, e conferida depois. Sem isso o memo sofre
  // lost-update:
  const geracao = globalThis.__geracaoDaMarcaDaInstalacao ?? 0;
  const lido = await lerOuSemear();
  // ⚠️ `"erro"` fica FORA do memo, e é a razão de `lerOuSemear` ter três saídas.
  if (lido !== "erro" && (globalThis.__geracaoDaMarcaDaInstalacao ?? 0) === geracao) {
    guardarMemo({ linha: lido, expiraEm: Date.now() + TTL_MS });
  }
  return lido === "erro" ? null : lido;
}

async function lerOuSemear(): Promise<LinhaDaMarca | null | "erro"> {
  const atual = await lerLinha();
  if (atual === "erro") return "erro";

  // `env` e não `process.env` cru: é a mesma fonte que `app/layout.tsx` passa
  // para `camadaDoAmbiente`, já validada por Zod.
  const semente = sementeDoAmbiente(env);
  const acao = precisaSemear(atual, semente);
  if (acao === "nao" || !semente) return atual;

  const semeada = await semear(acao, semente);
  // A semeadura pode perder uma corrida com outro processo (dois renders
  // simultâneos no primeiro acesso).
  if (semeada) return semeada;
  const relida = await lerLinha();
  return relida === "erro" ? null : relida;
}

async function lerLinha(): Promise<LinhaDaMarca | null | "erro"> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_branding")
      .select(COLUNAS)
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next. Dentro de um render, o `fetch`
      // do servidor (`createDedupeFetch`, aplicado por `patchFetch`) devolve a
      // QUALQUER GET repetido a resposta guardada da primeira ida — e um render
      // chama `marcaDaInstalacao()` várias vezes. Quando uma escrita invalida o
      // memo entre duas dessas chamadas, a segunda captura a geração NOVA,
      // recebe a linha de ANTES da escrita, passa pela guarda de geração e a
      // memoiza por um TTL inteiro: a barra lateral sem o logo recém-subido,
      // atrás do toast "Logo atualizado." (#1218). Levar um `signal` é o opt-out
      // que o próprio `dedupe-fetch.js` documenta; este nunca é abortado.
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {
      avisarUmaVez(
        `leitura|${error.code ?? "?"}`,
        "installation branding: couldn't read it from the database; the .env applies",
        { codigo: error.code, detalhe: error.message },
      );
      return "erro";
    }
    return (data as LinhaDaMarca | null) ?? null;
  } catch (erro) {
    avisarUmaVez("leitura|excecao", "installation branding: read failed; the .env applies", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return "erro";
  }
}

async function semear(
  acao: Exclude<Semeadura, "nao">,
  semente: SementeDoAmbiente,
): Promise<LinhaDaMarca | null> {
  const valores = { ...semente, seeded_from_env: true };
  try {
    const cliente = createAdminClient();
    const consulta =
      acao === "inserir"
        ? cliente.from("platform_branding").insert({ id: 1, ...valores })
        : // As três condições de `is null` vão no WHERE do UPDATE, e não num `if`
        // do TypeScript:
          cliente
            .from("platform_branding")
            .update(valores)
            .eq("id", 1)
            .eq("seeded_from_env", true)
            .is("app_name", null)
            .is("logo_url", null)
            .is("accent_hex", null);

    const { data, error } = await consulta.select(COLUNAS).maybeSingle();
    if (error) {
      // `23505` é a corrida do INSERT (outro render semeou primeiro) e não é
      // defeito: quem chama relê. Qualquer outro código é.
      if (error.code !== "23505") {
        avisarUmaVez(
          `semeadura|${error.code ?? "?"}`,
          "installation branding: couldn't seed it from the .env; the .env applies at runtime",
          { acao, codigo: error.code, detalhe: error.message },
        );
      }
      return null;
    }
    return (data as LinhaDaMarca | null) ?? null;
  } catch (erro) {
    avisarUmaVez("semeadura|excecao", "installation branding: seeding failed", {
      acao,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return null;
  }
}

/** O último estado que este processo gravou — evita reescrever o mesmo a cada render. */
let ultimoEstadoGravado: string | null | undefined = undefined;

/** Grava (ou apaga) o estado de fallback. */
export async function registrarEstadoDaMarca(
  linha: LinhaDaMarca | null,
  motivo: string | null,
): Promise<void> {
  // Sem linha não há onde gravar — e criar uma só para registrar fallback
  // inventaria configuração que ninguém pediu.
  if (!linha) return;
  // Nada a fazer quando o estado desejado já é o que está no banco. Cobre os
  // dois lados: sem recusa e sem alarme aceso, ou recusa idêntica à gravada.
  const jaGravado = linha.fallback_at === null ? null : linha.fallback_reason;
  if (motivo === jaGravado) return;
  // A linha veio do memo, que pode ser mais velha que a última escrita deste
  // processo (dois renders concorrentes entram aqui antes de qualquer releitura). …
  if (ultimoEstadoGravado === motivo) return;

  try {
    const { error } = await createAdminClient()
      .from("platform_branding")
      .update({
        fallback_at: motivo === null ? null : new Date().toISOString(),
        fallback_reason: motivo,
      })
      .eq("id", 1);
    if (error) {
      avisarUmaVez(`estado|${error.code ?? "?"}`, "installation branding: state not saved", {
        codigo: error.code,
        detalhe: error.message,
      });
      return;
    }
    ultimoEstadoGravado = motivo;
    // A linha em memória ficou velha (o trigger mexeu no `updated_at`, e os dois
    // campos de estado mudaram).
    invalidarMarcaDaInstalacao();
  } catch (erro) {
    avisarUmaVez("estado|excecao", "installation branding: state not saved", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
  }
}
