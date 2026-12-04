import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { OutputBranding } from "@/lib/branding/saida";
import { idiomaDoEmail } from "@/lib/email/idioma-do-email";
import type { Idioma } from "@/lib/i18n/idiomas";

import { MODELOS_DE_ACESSO, assuntoDoModelo, montarTemplateDeAcesso } from "./acesso-gotrue";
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
  it("Spanish subject, title, body, button and footer", () => {
    const language = languageOf("es-MX");
    const html = montarTemplateDeAcesso("confirmation", BRAND, language);

    expect(assuntoDoModelo("confirmation", BRAND, language)).toBe("Confirm your email · Acme");
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("Confirma tu correo");
    expect(html).toContain(
      "Tu cuenta en Acme está casi lista. Haz clic en el botón de abajo para confirmar tu correo y activar tu cuenta.",
    );
    expect(html).toContain("Confirmar correo");
    expect(html).toContain("Si no creaste esta cuenta, ignora este correo.");
    expect(html).toContain("O copia y pega este enlace en el navegador:");

    expect(html).not.toContain("Confirm your email");
    expect(html).not.toContain("Sua conta no Acme");
    expect(html).not.toContain("Se você não criou esta conta");
  });

  it("Spanish password reset is also fully Spanish", () => {
    const languageLocal = languageOf("es-AR");
    const html = montarTemplateDeAcesso("recovery", BRAND, languageLocal);

    expect(assuntoDoModelo("recovery", BRAND, languageLocal)).toBe("Reset your password · Acme");
    expect(html).toContain("Restablecer tu contraseña");
    expect(html).toContain(
      "Recibimos una solicitud para restablecer la contraseña de tu cuenta en Acme. Haz clic en el botón de abajo para elegir una nueva.",
    );
    expect(html).toContain("Definir nueva contraseña");
    expect(html).toContain(
      "Si no fuiste tú quien lo pidió, ignora este correo — tu contraseña sigue siendo la misma.",
    );

    expect(html).not.toContain("Reset your password");
    expect(html).not.toContain("Recebemos um pedido");
  });

  it("pt-BR remains byte-for-byte identical to previous output", () => {
    const languageLocal2 = languageOf("pt-BR");
    const confirmation = montarTemplateDeAcesso("confirmation", BRAND, languageLocal2);
    const recovery = montarTemplateDeAcesso("recovery", BRAND, languageLocal2);

    expect(assuntoDoModelo("confirmation", BRAND, languageLocal2)).toBe("Confirm your email · Acme");
    expect(assuntoDoModelo("recovery", BRAND, languageLocal2)).toBe("Reset your password · Acme");
    expect(confirmation).toContain('<html lang="pt-BR">');
    expect(confirmation).toContain("Sua conta no Acme está quase pronta.");
    expect(confirmation).toContain("Confirm email");
    expect(recovery).toContain("Recebemos um pedido para redefinir a senha da sua conta no Acme.");
    expect(recovery).toContain("Set new password");
    expect(montarTemplateDeAcesso("confirmation", BRAND)).toBe(confirmation);
  });
});

describe("(a) Team invitation: subject and body use the same language", () => {
  it("Spanish subject, title, role, button and validity", () => {
    const languageLocal3 = languageOf("es");
    const { subject, html, text } = buildInviteEmail({ ...INVITATION, idioma: languageLocal3 });

    expect(subject).toBe("Ana te invitó a Equipe Sintética en Acme");
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("Te invitaron a Equipe Sintética");
    expect(html).toContain("<strong>Asesor</strong>");
    expect(html).toContain("Ana te invitó como");
    expect(html).toContain("Aceptar invitación");
    expect(html).toContain("Este enlace caduca el");
    expect(html).toContain("Si no esperabas esta invitación, puedes ignorarla.");
    expect(html).toContain("O copia y pega este enlace en el navegador:");

    expect(text.split("\n")[0]).toBe("Te invitaron a Equipe Sintética como Asesor en Acme.");
    expect(text).toContain("Aceptar: https://crm.exemplo.test/team/accept-invite/tok");
    expect(text).toContain("Caduca el");

    expect(html).not.toContain("convidou você");
    expect(html).not.toContain("Accept invitation");
    expect(subject).not.toContain("convidou");
  });

  it("pt-BR remains byte-for-byte identical to previous output", () => {
    const languageLocal4 = languageOf("pt-BR");
    const { subject, html, text } = buildInviteEmail({ ...INVITATION, idioma: languageLocal4 });

    expect(subject).toBe("Ana invited you to Equipe Sintética on Acme");
    expect(html).toContain('<html lang="pt-BR">');
    expect(html).toContain("You've been invited to Equipe Sintética");
    expect(html).toContain("<strong>Atendente</strong>");
    expect(html).toContain("Accept invitation");
    expect(text.split("\n")[0]).toBe(
      "You've been invited to Equipe Sintética as Atendente on Acme.",
    );
    expect(buildInviteEmail(INVITATION)).toEqual({ subject, html, text });
  });
});

describe("(a) AI budget alert: subject and body use the same language", () => {
  it("Spanish subject, title, usage, policy and button", () => {
    const languageLocal5 = languageOf("es-419");
    const { subject, html, text } = buildBudgetAlarmEmail({ ...ALARM, idioma: languageLocal5 });

    expect(subject.startsWith("Alerta IA: el presupuesto alcanzó 80.00%")).toBe(true);
    expect(subject).not.toContain("budget");
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("El presupuesto mensual de IA alcanzó 80.00%");
    expect(html).toContain("Organización:");
    expect(html).toContain("Consumo del mes:");
    expect(html).toContain(
      "Al llegar al 100%, el bot de IA se pausará o deshabilitará automáticamente según la política configurada. La atención humana sigue con normalidad.",
    );
    expect(html).toContain("Ver panel de uso");
    expect(html).toContain(
      "Este aviso se envía automáticamente una vez cada 24 h mientras el consumo siga por encima del límite configurado.",
    );

    expect(text).toContain("El presupuesto mensual de IA alcanzó 80.00%.");
    expect(text).toContain("Organización: Equipe Sintética");
    expect(text).toContain("Panel: https://crm.exemplo.test/app/ai");

    expect(html).not.toContain("Orçamento mensal de IA atingiu");
    expect(html).not.toContain("View usage dashboard");
  });

  it("pt-BR remains byte-for-byte identical to previous output", () => {
    const languageLocal6 = languageOf("pt-BR");
    const { subject, html, text } = buildBudgetAlarmEmail({ ...ALARM, idioma: languageLocal6 });

    expect(subject.startsWith("AI alert: budget reached 80.00%")).toBe(true);
    expect(subject).not.toContain("presupuesto");
    expect(html).toContain('<html lang="pt-BR">');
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
      if (ts.isIdentifier(called) && (called.text === "t" || called.text === "traduzir")) return true;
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

const TEMPLATES = ["acesso-gotrue.ts", "invite.ts", "ai-budget-alarm.tsx"] as const;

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
    expect([...MODELOS_DE_ACESSO].sort()).toEqual(["confirmation", "recovery"]);
  });
});
