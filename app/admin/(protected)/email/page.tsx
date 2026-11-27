import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import { getSmtpConfig } from "@/lib/email/config";
import { transporteEmVigor } from "@/lib/email/roteador";
import { CATALOGO_DA_INSTALACAO } from "@/lib/instalacao/catalogo";
import { estadoParaTela } from "@/lib/instalacao/config";
import { normalizarIdioma } from "@/lib/i18n/idiomas";

import { FormularioDeSmtp } from "./_form";

export const metadata = { title: "Installation email server" };
export const dynamic = "force-dynamic";

/**
 * The screen where the installation owner configures the SMTP server that sends
 * product email — team invitations, LGPD export delivery, and alerts …
 */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();

  const config = await getSmtpConfig();
  const transport = await transporteEmVigor();

  /** The EXTERNAL SERVICE has lived here since DEC-009 (option A). */
  const externalServiceRows = await Promise.all(
    CATALOGO_DA_INSTALACAO.filter((d) => d.telaDona === "email").map(async (definition) => ({
      definicao: definition,
      estado: await estadoParaTela(definition.chave, definition.natureza === "segredo"),
    })),
  );

  return (
    <FormularioDeSmtp
      host={config.host}
      porta={config.port}
      seguranca={config.security}
      usuario={config.username}
      remetente={config.fromEmail}
      nomeDoRemetente={config.fromName}
      temSenhaSalva={Boolean(config.password)}
      // Where the effective values came from. Without this, someone who set `SMTP_*`
      // in `.env` sees prefilled fields and cannot tell that …
      origem={config.source}
      // WHO IS DELIVERING. Without this, an installation sending email through
      // Resend opens the product's only email screen and sees "not in use" …
      transporte={transport}
      servicoExterno={externalServiceRows}
      // Same wording as the Credentials screen for matching fields:
      idioma={normalizarIdioma(user.locale)}
    />
  );
}
