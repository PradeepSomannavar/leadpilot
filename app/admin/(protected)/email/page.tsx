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
 * A tela onde o dono da instalação cadastra o servidor SMTP que manda os
 * e-mails do produto — convite de equipe, entrega de export de LGPD e alarme …
 */
export default async function Page() {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();

  const config = await getSmtpConfig();
  const transporte = await transporteEmVigor();

  /** O SERVIÇO EXTERNO MORA AQUI DESDE O DEC-009 (opção A). */
  const doServicoExterno = await Promise.all(
    CATALOGO_DA_INSTALACAO.filter((d) => d.telaDona === "email").map(async (definicao) => ({
      definicao,
      estado: await estadoParaTela(definicao.chave, definicao.natureza === "segredo"),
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
      // Onde está o que vale. Sem isto, quem preencheu as `SMTP_*` no `.env`
      // abre a tela com os campos JÁ cheios e não tem como saber que o que …
      origem={config.source}
      // QUEM ESTÁ ENTREGANDO. Sem isto, a instalação que manda e-mail pela
      // Resend abre a única tela de e-mail do produto e lê "não está em uso" …
      transporte={transporte}
      servicoExterno={doServicoExterno}
      // O mesmo idioma que a tela de Credenciais usa nos campos iguais a estes:
      idioma={normalizarIdioma(usuario.locale)}
    />
  );
}
