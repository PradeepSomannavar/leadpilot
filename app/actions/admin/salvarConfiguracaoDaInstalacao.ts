"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA } from "@/lib/auth/recusa-de-escrita-de-admin";
import { acharChave } from "@/lib/instalacao/catalogo";
import { estadoParaTela, gravarPelaTela, voltarAoAmbiente, type EstadoParaTela } from "@/lib/instalacao/config";

/** `ok: true` carrega o ESTADO NOVO da chave, relido depois da escrita. */
export type ResultadoDaGravacao =
  | { ok: true; estado: EstadoParaTela }
  | { ok: false; erro: string };

/** Grava uma chave da instalação pela tela. */
export async function salvarConfiguracaoDaInstalacao(
  chave: string,
  valor: string,
): Promise<ResultadoDaGravacao> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return { ok: false, erro: MENSAGEM_DA_RECUSA_DE_ESCRITA[escrita.error] };
  const { user } = escrita.ctx;

  const doCatalogo = acharChave(chave);
  if (!doCatalogo || doCatalogo.controle !== "edita" || doCatalogo.telaDona === "cobranca") {
    // Falha fechada: chave fora do catálogo, ou que a tela mostra só como
    // diagnóstico, não é editável nem por caminho alternativo.
    return { ok: false, erro: "This setting can't be changed here." };
  }

  const limpo = valor.trim();
  if (limpo.length === 0) {
    return { ok: false, erro: "Enter a value, or use “Back to default” to clear it." };
  }

  const r = await gravarPelaTela(chave, limpo, {
    ehSegredo: doCatalogo.natureza === "segredo",
    ator: user.id,
  });

  if (!r.ok) {
    if (r.motivo === "sem_chave_de_cifra") {
      // Falha fechada na AÇÃO, aberta na INFORMAÇÃO: não grava em claro, e diz
      // em português o que falta em vez de devolver o erro técnico da cifra.
      return {
        ok: false,
        erro:
          "This installation is missing the key that protects stored secrets, so nothing was saved. Ask whoever runs the server to check the encryption key in the installation file.",
      };
    }
    return { ok: false, erro: "Couldn't save right now. Try again in a moment." };
  }

  await audit({
    action: "platform.config_changed",
    actorUserId: user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_config",
    resourceId: null,
    metadata: {
      chave,
      // NUNCA o valor. Os últimos 4 caracteres identificam QUAL credencial ficou
      // lá sem revelá-la — mesma decisão de `ai_provider_credentials`.
      last4: doCatalogo.natureza === "segredo" ? limpo.slice(-4) : undefined,
      natureza: doCatalogo.natureza,
    },
  });

  revalidatePath("/admin/configuracao");
  return { ok: true, estado: await estadoParaTela(chave, doCatalogo.natureza === "segredo") };
}

/**
 * Apaga a linha e devolve a palavra ao arquivo de instalação — o "voltar ao
 * padrão". Sem linha, o resolvedor lê o `.env` de novo e pode semear outra vez.
 */
export async function voltarConfiguracaoAoPadrao(chave: string): Promise<ResultadoDaGravacao> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return { ok: false, erro: MENSAGEM_DA_RECUSA_DE_ESCRITA[escrita.error] };
  const { user } = escrita.ctx;

  const doCatalogo = acharChave(chave);
  if (!doCatalogo || doCatalogo.controle !== "edita" || doCatalogo.telaDona === "cobranca") {
    return { ok: false, erro: "This setting can't be changed here." };
  }

  const r = await voltarAoAmbiente(chave);
  if (!r.ok) return { ok: false, erro: "Couldn't clear right now. Try again in a moment." };

  await audit({
    action: "platform.config_reset",
    actorUserId: user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_config",
    resourceId: null,
    metadata: { chave },
  });

  revalidatePath("/admin/configuracao");
  return { ok: true, estado: await estadoParaTela(chave, doCatalogo.natureza === "segredo") };
}
