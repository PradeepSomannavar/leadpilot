"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA } from "@/lib/auth/recusa-de-escrita-de-admin";
import { acharChave } from "@/lib/instalacao/catalogo";
import { estadoParaTela, gravarPelaTela, voltarAoAmbiente, type EstadoParaTela } from "@/lib/instalacao/config";

/** `ok: true` carries the NEW STATE of the key, read back after the write. */
export type ResultadoDaGravacao =
  | { ok: true; estado: EstadoParaTela }
  | { ok: false; erro: string };

/** Saves an installation key from the settings screen. */
export async function salvarConfiguracaoDaInstalacao(
  key: string,
  value: string,
): Promise<ResultadoDaGravacao> {
  const writeAccess = await escritaDeAdminOuRecusa();
  if (!writeAccess.ok) return { ok: false, erro: MENSAGEM_DA_RECUSA_DE_ESCRITA[writeAccess.error] };
  const { user } = writeAccess.ctx;

  const catalogEntry = acharChave(key);
  if (!catalogEntry || catalogEntry.controle !== "edita" || catalogEntry.telaDona === "cobranca") {
    // Fail closed: a key outside the catalog, or shown only for diagnostics,
    // cannot be edited even through an alternate path.
    return { ok: false, erro: "This setting can't be changed here." };
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: false, erro: "Enter a value, or use “Back to default” to clear it." };
  }

  const r = await gravarPelaTela(key, trimmed, {
    ehSegredo: catalogEntry.natureza === "segredo",
    ator: user.id,
  });

  if (!r.ok) {
    if (r.motivo === "sem_chave_de_cifra") {
      // Fail closed for the ACTION and open for INFORMATION: do not save plaintext;
      // explain what is missing in Portuguese instead of returning the underlying encryption error.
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
      chave: key,
      // NEVER the value. The last 4 characters show WHICH credential was saved
      // without revealing it — the same decision as in `ai_provider_credentials`.
      last4: catalogEntry.natureza === "segredo" ? trimmed.slice(-4) : undefined,
      natureza: catalogEntry.natureza,
    },
  });

  revalidatePath("/admin/configuracao");
  return { ok: true, estado: await estadoParaTela(key, catalogEntry.natureza === "segredo") };
}

/**
 * Deletes the row and falls back to the installation file — "restore
 * default." With no row, the resolver reads `.env` again and can reseed the key.
 */
export async function voltarConfiguracaoAoPadrao(key: string): Promise<ResultadoDaGravacao> {
  const writeAccess = await escritaDeAdminOuRecusa();
  if (!writeAccess.ok) return { ok: false, erro: MENSAGEM_DA_RECUSA_DE_ESCRITA[writeAccess.error] };
  const { user } = writeAccess.ctx;

  const catalogEntry = acharChave(key);
  if (!catalogEntry || catalogEntry.controle !== "edita" || catalogEntry.telaDona === "cobranca") {
    return { ok: false, erro: "This setting can't be changed here." };
  }

  const r = await voltarAoAmbiente(key);
  if (!r.ok) return { ok: false, erro: "Couldn't clear right now. Try again in a moment." };

  await audit({
    action: "platform.config_reset",
    actorUserId: user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_config",
    resourceId: null,
    metadata: { chave: key },
  });

  revalidatePath("/admin/configuracao");
  return { ok: true, estado: await estadoParaTela(key, catalogEntry.natureza === "segredo") };
}
