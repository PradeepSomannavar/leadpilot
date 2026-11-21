/** OUVIDORIA — O REGISTRO DA MANIFESTAÇÃO (#3611, fatia 1). */
import { randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { ouvidoriaLigada } from "@/lib/schemas/settings";

/** Os canais que a fatia 1 aceita — os mesmos do CHECK da migration 9040. */
export const CANAIS_DA_OUVIDORIA = [
  "whatsapp",
  "web",
  "email",
  "telefone",
  "presencial",
  "outro",
] as const;

export type CanalDaOuvidoria = (typeof CANAIS_DA_OUVIDORIA)[number];

/** Os estados da manifestação — os mesmos do CHECK da migration 9040. */
export const STATUS_DA_OUVIDORIA = ["recebida", "em_analise", "concluida"] as const;

export type StatusDaOuvidoria = (typeof STATUS_DA_OUVIDORIA)[number];

/** O piso e o teto do relato; os mesmos da CHECK `texto` da 9040. */
export const TEXTO_MINIMO = 1;
export const TEXTO_MAXIMO = 20000;

/** O que o registro aceita — e o que ele NÃO aceita. */
export const manifestacaoSchema = z.strictObject({
  texto: z.string().trim().min(TEXTO_MINIMO).max(TEXTO_MAXIMO),
  canal: z.enum(CANAIS_DA_OUVIDORIA),
  /** Opcional: o contato do CRM que relatou. `null`/ausente = relato anônimo. */
  contactId: z.uuid().nullable().optional(),
});

export type NovaManifestacao = z.infer<typeof manifestacaoSchema>;

export interface ManifestacaoRegistrada {
  id: string;
  protocolo: string;
  status: StatusDaOuvidoria;
  createdAt: string;
}

export type ResultadoDoRegistro =
  | { ok: true; manifestacao: ManifestacaoRegistrada }
  | {
      ok: false;
      erro: "validacao" | "modulo_desligado" | "contato_invalido" | "erro_ao_gravar";
    };

export interface DepsDaOuvidoria {
  supabase: SupabaseClient;
  /** A organização do canal que recebeu o relato — NUNCA de argumento do pedido. */
  organizationId: string;
}

/** Gera o protocolo da manifestação. `OUV-AAAAMMDD-XXXXXXXX`. */
export function gerarProtocolo(
  agora: Date = new Date(),
  bytes: () => Buffer = () => randomBytes(4),
): string {
  const dia = [
    agora.getUTCFullYear().toString().padStart(4, "0"),
    (agora.getUTCMonth() + 1).toString().padStart(2, "0"),
    agora.getUTCDate().toString().padStart(2, "0"),
  ].join("");
  return `OUV-${dia}-${bytes().toString("hex").toUpperCase()}`;
}

/** O erro do PostgREST para violação de unicidade. */
const UNICIDADE_VIOLADA = "23505";

function objeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * A organização aceita manifestações agora? `false` também quando a leitura
 * falhou — falha fechada, como `capacidadesDaOrganizacao`:
 */
async function moduloAceitaRegistro(
  deps: DepsDaOuvidoria,
): Promise<{ aceita: boolean; falhou: boolean }> {
  const { data, error } = await deps.supabase
    .from("organizations")
    .select("settings")
    .eq("id", deps.organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] leitura da ativação falhou — tratando o módulo como desligado", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { aceita: false, falhou: true };
  }

  return { aceita: ouvidoriaLigada(objeto(data)?.settings), falhou: false };
}

/** O contato, se veio, tem de ser DESTA organização. */
async function contatoDaOrganizacao(
  deps: DepsDaOuvidoria,
  contactId: string,
): Promise<{ existe: boolean; falhou: boolean }> {
  const { data, error } = await deps.supabase
    .from("contacts")
    .select("id")
    .eq("organization_id", deps.organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] conferência do contato falhou no registro", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { existe: false, falhou: true };
  }

  return { existe: data !== null && data !== undefined, falhou: false };
}

/** Registra a manifestação e devolve o protocolo. */
export async function registrarManifestacao(
  deps: DepsDaOuvidoria,
  entrada: unknown,
): Promise<ResultadoDoRegistro> {
  // O tipo do parâmetro não chega ao servidor quando a chamada vem de fora; a
  // validação que vale é esta, e ela recusa `protocolo`/`status` de fora.
  const lido = manifestacaoSchema.safeParse(entrada);
  if (!lido.success) return { ok: false, erro: "validacao" };

  // O módulo da INSTALAÇÃO antes da chave da EMPRESA: sem `fn_ouvidoria_provisionar`
  // a tabela não existe, e a chave ligada levaria o insert a um erro de banco.
  if (!(await moduloLigado(deps.supabase, "ouvidoria"))) return { ok: false, erro: "modulo_desligado" };

  const ativacao = await moduloAceitaRegistro(deps);
  if (ativacao.falhou) return { ok: false, erro: "erro_ao_gravar" };
  if (!ativacao.aceita) return { ok: false, erro: "modulo_desligado" };

  const contactId = lido.data.contactId ?? null;
  if (contactId) {
    const contato = await contatoDaOrganizacao(deps, contactId);
    if (contato.falhou) return { ok: false, erro: "erro_ao_gravar" };
    if (!contato.existe) return { ok: false, erro: "contato_invalido" };
  }

  // Uma tentativa, e uma repetição SÓ para colisão de protocolo: o índice único
  // é por organização e a chance de repetir 4 bytes é 1 em 4 bilhões, mas um …
  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    const protocolo = gerarProtocolo();
    const { data, error } = await deps.supabase
      .from("ouvidoria_manifestacoes")
      .insert({
        organization_id: deps.organizationId,
        protocolo,
        canal: lido.data.canal,
        texto: lido.data.texto,
        contact_id: contactId,
        status: "recebida",
      })
      .select("id, protocolo, status, created_at")
      .single();

    if (!error) {
      const linha = objeto(data);
      if (!linha) return { ok: false, erro: "erro_ao_gravar" };
      return {
        ok: true,
        manifestacao: {
          id: String(linha.id),
          protocolo: String(linha.protocolo),
          status: linha.status as StatusDaOuvidoria,
          createdAt: String(linha.created_at),
        },
      };
    }

    if (error.code === UNICIDADE_VIOLADA && tentativa === 0) continue;

    logger.error("[ouvidoria] a gravação da manifestação falhou", {
      organization_id: deps.organizationId,
      code: error.code,
      error: error.message.slice(0, 120),
    });
    return { ok: false, erro: "erro_ao_gravar" };
  }

  return { ok: false, erro: "erro_ao_gravar" };
}
