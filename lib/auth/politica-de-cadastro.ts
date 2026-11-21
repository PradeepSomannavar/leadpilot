/** A instalação aceita cadastro aberto, ou só quem foi convidado? */

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

/**
 * `com_aprovacao` (migration 0383, recorte do PR #714): a conta é criada como
 * no `aberto`, mas a empresa só nasce quando o administrador da instalação …
 */
export type ModoDeCadastro = "aberto" | "com_aprovacao" | "so_convite";

export const MODOS_DE_CADASTRO: readonly ModoDeCadastro[] = [
  "aberto",
  "com_aprovacao",
  "so_convite",
];

/**
 * O PISO da instalação: o que vale quando o banco nunca respondeu nesta vida do
 * processo. Sai do `.env`, e o padrão dele é `aberto`.
 */
export function padraoDaInstalacao(): ModoDeCadastro {
  const declarado = (env.SIGNUP_MODE ?? "").trim();
  if (declarado === "") return "aberto";
  if (ehModoDeCadastro(declarado)) return declarado;
  avisarUmaVez(`env|${declarado}`, { SIGNUP_MODE: declarado }, "erro");
  return "aberto";
}

export function ehModoDeCadastro(valor: unknown): valor is ModoDeCadastro {
  return typeof valor === "string" && MODOS_DE_CADASTRO.includes(valor as ModoDeCadastro);
}

/**
 * Curto: cadastro é ação rara, e o custo de uma leitura a mais é irrelevante
 * perto de a tela demorar a refletir uma escolha de quem administra.
 */
const TTL_MS = 30_000;

type Memoria = { readonly modo: ModoDeCadastro; readonly expiraEm: number };

declare global {
  var __memoDoModoDeCadastro: Memoria | undefined;
  /** O último valor LIDO COM SUCESSO. Sobrevive à expiração do memo. */
  var __ultimoModoDeCadastroConhecido: ModoDeCadastro | undefined;
  /** Sobe a cada escrita; impede leitura em voo de reinstalar valor pré-escrita. */
  var __geracaoDoModoDeCadastro: number | undefined;
}

/** Chamada por quem ESCREVE o modo. */
export function invalidarModoDeCadastro(): void {
  globalThis.__geracaoDoModoDeCadastro = (globalThis.__geracaoDoModoDeCadastro ?? 0) + 1;
  globalThis.__memoDoModoDeCadastro = undefined;
}

/** Só para os testes: devolve o processo ao estado de quem nunca leu nada. */
export function esquecerModoDeCadastro(): void {
  globalThis.__memoDoModoDeCadastro = undefined;
  globalThis.__ultimoModoDeCadastroConhecido = undefined;
  globalThis.__geracaoDoModoDeCadastro = undefined;
}

const avisado = new Set<string>();

function avisarUmaVez(
  chave: string,
  contexto: Record<string, unknown>,
  nivel: "warn" | "erro" = "warn",
): void {
  if (avisado.has(chave)) return;
  avisado.add(chave);
  if (nivel === "erro") {
    logger.error(
      "política de cadastro: SIGNUP_MODE no .env não é 'aberto', 'com_aprovacao' nem 'so_convite'; vale 'aberto'",
      contexto,
    );
    return;
  }
  logger.warn(
    "política de cadastro: não deu para ler do banco; vale o último valor conhecido",
    contexto,
  );
}

/**
 * NUNCA LANÇA. É lida no caminho de renderizar `/signup` e no de confirmar
 * e-mail; uma exceção aqui viraria 500 na porta de entrada do produto.
 */
export async function modoDeCadastro(): Promise<ModoDeCadastro> {
  const memoria = globalThis.__memoDoModoDeCadastro;
  if (memoria && memoria.expiraEm > Date.now()) return memoria.modo;

  // Lida ANTES do await e conferida depois: sem isto, uma leitura que entrou em
  // voo antes de `invalidarModoDeCadastro()` volta com o valor PRÉ-ESCRITA e o …
  const geracao = globalThis.__geracaoDoModoDeCadastro ?? 0;
  const lido = await lerModo();

  if (lido !== null) {
    globalThis.__ultimoModoDeCadastroConhecido = lido;
  }
  const valor = lido ?? globalThis.__ultimoModoDeCadastroConhecido ?? padraoDaInstalacao();

  if ((globalThis.__geracaoDoModoDeCadastro ?? 0) === geracao) {
    globalThis.__memoDoModoDeCadastro = { modo: valor, expiraEm: Date.now() + TTL_MS };
  }
  return valor;
}

/** `null` = o banco não falou. Linha ausente NÃO é isso: é o default, com sucesso. */
async function lerModo(): Promise<ModoDeCadastro | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select("signup_mode")
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next dentro de um render: sem o `signal`,
      // uma 2ª leitura do MESMO render, feita depois de uma escrita ter invalidado o
      // memo, recebe a resposta de ANTES dela e a memoiza. O porquê inteiro está em
      // `lerLinha` de `lib/branding/instalacao.ts` (#1218). Nunca é abortado.
      .abortSignal(new AbortController().signal)
      .maybeSingle();

    if (error) {
      avisarUmaVez(`leitura|${error.code ?? "?"}`, {
        codigo: error.code,
        detalhe: error.message,
      });
      return null;
    }
    // Sem linha = instalação que nunca configurou nada. É uma resposta, não uma
    // falha: vale o default, e ele fica sendo o "último conhecido".
    if (!data) return padraoDaInstalacao();

    const bruto = (data as { signup_mode?: unknown }).signup_mode;
    // O CHECK do banco já garante o vocabulário. Um valor fora dele só aparece
    // se alguém editou a coluna à mão depois de dropar a constraint — e aí a …
    return ehModoDeCadastro(bruto) ? bruto : null;
  } catch (erro) {
    avisarUmaVez("leitura|excecao", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return null;
  }
}

/** Garante que a linha da instalação exista ANTES de outra tela gravar nela. */
export async function semearLinhaDaInstalacao(): Promise<boolean> {
  try {
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert(
        { id: 1, signup_mode: await modoDeCadastro() },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (error) {
      logger.error("política de cadastro: não deu para semear a linha da instalação", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    return true;
  } catch (erro) {
    logger.error("política de cadastro: semear a linha da instalação falhou", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}

/**
 * Grava o modo. Devolve `false` quando o banco recusou — quem chama transforma
 * isso em mensagem na tela, nunca em silêncio.
 */
export async function gravarModoDeCadastro(
  modo: ModoDeCadastro,
  atorUserId: string,
): Promise<boolean> {
  try {
    // `upsert` e não `update`: a linha só passa a existir quando alguém
    // configura algo.
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert({ id: 1, signup_mode: modo, updated_by: atorUserId }, { onConflict: "id" });
    if (error) {
      logger.error("política de cadastro: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidarModoDeCadastro();
    return true;
  } catch (erro) {
    logger.error("política de cadastro: gravação falhou", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}
