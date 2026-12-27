import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { OutputBranding } from "@/lib/branding/exit";
import { idiomaDoEmail } from "@/lib/email/email-language";
import type { Idioma } from "@/lib/i18n/idiomas";

import { ACCESS_TEMPLATES, templateSubject, buildAccessTemplate } from "./access-gotrue";
import { buildBudgetAlarmEmail } from "./ai-budget-alarm";
import { buildInviteEmail } from "./invite";

const BRAND: OutputBranding = {
  nome: "Acme",
  logoUrl: null,
  accent: "#506d48",
  accentFg: "#ffffff",
  origens: { nome: "instalacao", cor: "instalacao" },
};

const INVITATION = {
  inviterName: "Ana",
  orgName: "Equipe Sintética",
  role: "agent" as const,
  acceptUrl: "https://crm.exemplo.test/team/accept-invite/tok",
  expiresAt: new Date("2026-11-01T12:00:00.000Z"),
  marca: BRAND,
};

const ALARM = {
  pct: 80,
  consumedCents: 800,
  limitCents: 1000,
  orgName: "Equipe Sintética",
  dashboardUrl: "https://crm.exemplo.test/app/ai",
};

function languageOf(tag: string): Idioma {
  return idiomaDoEmail({ destinatario: tag });
}


describe("(a) Access: subject and body use the same language", () => {
  it("falls back to English throughout confirmation for es-MX", () => {
    const language = languageOf("es-MX");
    const html = buildAccessTemplate("confirmation", BRAND, language);

    expect(templateSubject("confirmation", BRAND, language)).toBe("Confirm your email · Acme");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Confirm your email");
    expect(html).toContain(
      "Your Acme account is almost ready. Click the button below to confirm your email and activate your account.",
    );
    expect(html).toContain("Confirm email");
    expect(html).toContain("If you didn&#39;t create this account, ignore this email.");
    expect(html).toContain("Or copy and paste this link into your browser:");

    expect(html).not.toContain("Confirma tu correo");
    expect(html).not.toContain("Sua conta no Acme");
    expect(html).not.toContain("Se você não criou esta conta");
  });

  it("falls back to English throughout password reset for es-AR", () => {
    const languageLocal = languageOf("es-AR");
    const html = buildAccessTemplate("recovery", BRAND, languageLocal);

    expect(templateSubject("recovery", BRAND, languageLocal)).toBe("Reset your password · Acme");
    expect(html).toContain("Reset your password");
    expect(html).toContain(
      "We received a request to reset the password for your Acme account. Click the button below to choose a new one.",
    );
    expect(html).toContain("Set new password");
    expect(html).toContain(
      "If you didn&#39;t request this, ignore this email — your password stays the same.",
    );

    expect(html).not.toContain("Restablecer tu contraseña");
    expect(html).not.toContain("Recebemos um pedido");
  });

  it("pt-BR uses English access copy and the same confirmation as the default", () => {
    const languageLocal2 = languageOf("pt-BR");
    const confirmation = buildAccessTemplate("confirmation", BRAND, languageLocal2);
    const recovery = buildAccessTemplate("recovery", BRAND, languageLocal2);

    expect(templateSubject("confirmation", BRAND, languageLocal2)).toBe("Confirm your email · Acme");
    expect(templateSubject("recovery", BRAND, languageLocal2)).toBe("Reset your password · Acme");
    expect(confirmation).toContain('<html lang="en">');
    expect(confirmation).toContain("Your Acme account is almost ready.");
    expect(confirmation).toContain("Confirm email");
    expect(recovery).toContain("We received a request to reset the password for your Acme account.");
    expect(recovery).toContain("Set new password");
    expect(buildAccessTemplate("confirmation", BRAND)).toBe(confirmation);
  });
});

describe("(a) Team invitation: subject and body use the same language", () => {
  it("falls back to English throughout the invitation for es", () => {
    const languageLocal3 = languageOf("es");
    const { subject, html, text } = buildInviteEmail({ ...INVITATION, idioma: languageLocal3 });

    expect(subject).toBe("Ana invited you to Equipe Sintética on Acme");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("You&#39;ve been invited to Equipe Sintética");
    expect(html).toContain("<strong>Agent</strong>");
    expect(html).toContain("Ana invited you as");
    expect(html).toContain("Accept invitation");
    expect(html).toContain("This link expires in");
    expect(html).toContain("If you weren&#39;t expecting this invitation, you can ignore it.");
    expect(html).toContain("Or copy and paste this link into your browser:");

    expect(text.split("\n")[0]).toBe("You've been invited to Equipe Sintética as Agent on Acme.");
    expect(text).toContain("Accept: https://crm.exemplo.test/team/accept-invite/tok");
    expect(text).toContain("Expires on");

    expect(html).not.toContain("convidou você");
    expect(html).not.toContain("Aceptar invitación");
    expect(subject).not.toContain("convidou");
  });

  it("pt-BR renders the same English invitation as the default", () => {
    const languageLocal4 = languageOf("pt-BR");
    const { subject, html, text } = buildInviteEmail({ ...INVITATION, idioma: languageLocal4 });

    expect(subject).toBe("Ana invited you to Equipe Sintética on Acme");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("You&#39;ve been invited to Equipe Sintética");
    expect(html).toContain("<strong>Agent</strong>");
    expect(html).toContain("Accept invitation");
    expect(text.split("\n")[0]).toBe(
      "You've been invited to Equipe Sintética as Agent on Acme.",
    );
    expect(buildInviteEmail(INVITATION)).toEqual({ subject, html, text });
  });
});

describe("(a) AI budget alert: subject and body use the same language", () => {
  it("falls back to English throughout the budget alert for es-419", () => {
    const languageLocal5 = languageOf("es-419");
    const { subject, html, text } = buildBudgetAlarmEmail({ ...ALARM, idioma: languageLocal5 });

    expect(subject.startsWith("AI alert: budget reached 80.00%")).toBe(true);
    expect(subject).not.toContain("presupuesto");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Monthly AI budget reached 80.00%");
    expect(html).toContain("Organization:");
    expect(html).toContain("Usage this month:");
    expect(html).toContain(
      "When it reaches 100%, the AI bot will be automatically paused or disabled according to the configured policy. Human support continues normally.",
    );
    expect(html).toContain("View usage dashboard");
    expect(html).toContain(
      "This alert is sent automatically once every 24h while usage stays above the configured limit.",
    );

    expect(text).toContain("Monthly AI budget reached 80.00%.");
    expect(text).toContain("Organization: Equipe Sintética");
    expect(text).toContain("Dashboard: https://crm.exemplo.test/app/ai");

    expect(html).not.toContain("Orçamento mensal de IA atingiu");
    expect(html).not.toContain("Ver panel de uso");
  });

  it("pt-BR renders the same English budget alert as the default", () => {
    const languageLocal6 = languageOf("pt-BR");
    const { subject, html, text } = buildBudgetAlarmEmail({ ...ALARM, idioma: languageLocal6 });

    expect(subject.startsWith("AI alert: budget reached 80.00%")).toBe(true);
    expect(subject).not.toContain("presupuesto");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Monthly AI budget reached 80.00%");
    expect(html).toContain("View usage dashboard");
    expect(text).toContain("Monthly AI budget reached 80.00%.");
    expect(buildBudgetAlarmEmail(ALARM)).toEqual({ subject, html, text });
  });
});


const ACCENT = /[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/;

const WORD_PT =
  /\b(você|seu|sua|não|para|que|este|esta|expira|convidou|convidado|senha|orçamento|confirme|clique|ignore|copie|cole|atingiu|consumo|mês|organização|dashboard|alerta|no)\b/i;

function isProse(textLocal: string): boolean {
  const clean = textLocal.trim();
  return clean.length > 3 && /\s/.test(clean) && (ACCENT.test(clean) || WORD_PT.test(clean));
}

function textOfIn(inLocal: ts.Node): string | null {
  if (ts.isStringLiteral(inLocal)) return inLocal.text;
  if (ts.isNoSubstitutionTemplateLiteral(inLocal)) return inLocal.text;
  if (ts.isTemplateHead(inLocal) || ts.isTemplateMiddle(inLocal) || ts.isTemplateTail(inLocal)) return inLocal.text;
  return null;
}

function insideOfTranslation(inLocal2: ts.Node): boolean {
  let current: ts.Node | undefined = inLocal2.parent;
  while (current) {
    if (ts.isCallExpression(current)) {
      const called = current.expression;
      if (ts.isIdentifier(called) && (called.text === "t" || called.text === "translate")) return true;
      if (!ts.isPropertyAccessExpression(called)) return false;
      current = current.parent;
      continue;
    }
    if (ts.isPropertyAccessExpression(current) || ts.isParenthesizedExpression(current)) {
      current = current.parent;
      continue;
    }
    return false;
  }
  return false;
}

    const TEMPLATES = ["access-gotrue.ts", "invite.ts", "ai-budget-alarm.tsx"] as const;

describe("(d) No template stores fixed text outside the dictionary", () => {
  it.each(TEMPLATES)("%s: all Portuguese prose passes through t()/traduzir()", (file) => {
    const source = readFileSync(join(__dirname, file), "utf8");
    const ast = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const loose: string[] = [];
    const visit = (inLocal3: ts.Node): void => {
      const textLocal2 = textOfIn(inLocal3);
      if (textLocal2 !== null && isProse(textLocal2) && !insideOfTranslation(inLocal3)) loose.push(textLocal2);
      ts.forEachChild(inLocal3, visit);
    };
    visit(ast);

    expect(loose, `prosa em português fora de t()/traduzir() em ${file}`).toEqual([]);
  });



  it("All three templates cover both GoTrue access models", () => {
    expect([...ACCESS_TEMPLATES].sort()).toEqual(["confirmation", "recovery"]);
  });
});
