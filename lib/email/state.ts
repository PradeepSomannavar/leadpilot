import { readSmtp } from "@/lib/email/config";
import { isEmailConfigured } from "@/lib/email/resend";
import { isSmtpConfigured } from "@/lib/email/smtp";

async function withoutSmtpAnswered(): Promise<boolean> {
  const { config, bancoRespondeu: databaseResponded } = await readSmtp();
  return databaseResponded && !isSmtpConfigured(config);
}

export async function withoutSmtpInInstallation(): Promise<boolean> {
  if (process.env.SINGLE_SERVER !== "1") return false;
  return installationWithoutSmtp();
}

export async function installationWithoutSmtp(): Promise<boolean> {
  if (!(await withoutSmtpAnswered())) return false;
  return !(await isEmailConfigured());
}
