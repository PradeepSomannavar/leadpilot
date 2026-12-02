import { lerSmtp } from "@/lib/email/config";
import { isEmailConfigured } from "@/lib/email/resend";
import { isSmtpConfigured } from "@/lib/email/smtp";

async function withoutSmtpAnswered(): Promise<boolean> {
  const { config, bancoRespondeu: databaseResponded } = await lerSmtp();
  return databaseResponded && !isSmtpConfigured(config);
}

export async function semSmtpNaInstalacao(): Promise<boolean> {
  if (process.env.SINGLE_SERVER !== "1") return false;
  return instalacaoSemSmtp();
}

export async function instalacaoSemSmtp(): Promise<boolean> {
  if (!(await withoutSmtpAnswered())) return false;
  return !(await isEmailConfigured());
}
