"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { loadAuthUser } from "@/lib/auth/server";
import {
  CHAVE_TEMA_DA_PLATAFORMA,
  conferirTemaDaPlataforma,
  invalidarTemaDaPlataforma,
} from "@/lib/extensions/tema-da-plataforma";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { gravarPelaTela, voltarAoAmbiente } from "@/lib/instalacao/config";

export type UpdatePlatformThemeResult = { ok: true } | { ok: false; error: string };

/** Grava (ou apaga) o TEMA DA PLATAFORMA (#3790). */
export async function updatePlatformTheme(input: unknown): Promise<UpdatePlatformThemeResult> {
  // Permissão ANTES de olhar a entrada: quem não pode gravar recebe a recusa,
  // nunca as mensagens do validador.
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) {
    return {
      ok: false,
      error:
        escrita.error === "mfa_required"
          ? "Confirm two-step verification."
          : "This action requires full access to the installation.",
    };
  }
  const { user } = escrita.ctx;
  const usuarioAtual = await loadAuthUser();
  if (usuarioAtual?.support) {
    return { ok: false, error: "Leave administrative monitoring before changing the brand." };
  }

  // `null` é escolha legítima ("Nenhum") e APAGA a linha; por isso `undefined`
  // NÃO cai em "Nenhum":
  const parsed = z.union([z.string().min(1).max(200), z.null()]).safeParse(input);
  if (!parsed.success)
    return { ok: false, error: "Choose a theme from the list of installed extensions." };
  const escolhido = parsed.data;

  let paleta: string | null = null;
  if (escolhido !== null) {
    const conferencia = await conferirTemaDaPlataforma(escolhido);
    if (!conferencia.ok) {
      if (conferencia.motivo === "banco_indisponivel") {
        return { ok: false, error: "We couldn't check the extension right now. Try again." };
      }
      return {
        ok: false,
        error:
          conferencia.motivo === "nao_instalada"
            ? "That extension is no longer installed in this installation."
            : "The chosen extension doesn't offer a valid theme.",
      };
    }
    paleta = conferencia.tema.palette;
  }

  const resultado =
    escolhido === null
      ? await voltarAoAmbiente(CHAVE_TEMA_DA_PLATAFORMA)
      : await gravarPelaTela(CHAVE_TEMA_DA_PLATAFORMA, escolhido, {
          ehSegredo: false,
          ator: user.id,
        });
  if (!resultado.ok) {
    return { ok: false, error: "We couldn't save the theme to the installation database." };
  }

  invalidarTemaDaPlataforma();
  const hdrs = await headers();
  await audit({
    action: "platform_branding.updated",
    actorUserId: user.id,
    resourceType: "platform_branding",
    resourceId: null,
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
    actingAsPlatformAdmin: true,
    metadata: {
      fields_changed: ["platform_theme"],
      // O id da INSTALAÇÃO é o que a operação grava; a paleta é o que a tela
      // humana consegue conferir depois. Nenhum dos dois é dado de cliente.
      platform_theme: escolhido === null ? "nenhum" : escolhido,
      platform_theme_palette: paleta,
    },
  });

  return { ok: true };
}
