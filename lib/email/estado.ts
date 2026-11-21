import { lerSmtp } from "@/lib/email/config";
import { isEmailConfigured } from "@/lib/email/resend";
import { isSmtpConfigured } from "@/lib/email/smtp";

/**
 * O CRM está SEM SMTP, com o banco tendo RESPONDIDO? A base das duas perguntas
 * abaixo. Régua: host E remetente. Um soluço do banco não vira "sem SMTP".
 */
async function semSmtpRespondido(): Promise<boolean> {
  const { config, bancoRespondeu } = await lerSmtp();
  return bancoRespondeu && !isSmtpConfigured(config);
}

/**
 * A INSTALAÇÃO NÃO TEM POR ONDE MANDAR E-MAIL DE LOGIN — a mesma resposta para
 * quem DECIDE e para quem AVISA.
 */
export async function semSmtpNaInstalacao(): Promise<boolean> {
  if (process.env.SINGLE_SERVER !== "1") return false;
  return instalacaoSemSmtp();
}

/**
 * A tarja "Sem SMTP configurado" do painel do admin (#2755, item 3) deve
 * aparecer? É uma pergunta mais larga que a de cima, sobre a mesma base:
 */
export async function instalacaoSemSmtp(): Promise<boolean> {
  if (!(await semSmtpRespondido())) return false;
  return !(await isEmailConfigured());
}
