

import type { ReasonCode, Theme } from "@/lib/branding/contraste";
import type { CssCode } from "@/lib/branding/css";
import type { ResolutionCode } from "@/lib/branding/resolve";


export type BrandingCode = ResolutionCode | ReasonCode | CssCode;

export type Tone = "informativo" | "atencao" | "problema";


export type Notice = { readonly tom: Tone; readonly texto: string };

export type Translation =
  | { readonly modo: "frase"; readonly tom: Tone; readonly texto: string }

  | { readonly modo: "com_contexto"; readonly porque: string }

  | { readonly modo: "silencio"; readonly porque: string };


const BLOCKED_IN_SECURITY =
  "The security check blocked the result before it reached the screen, and the brand wasn't applied.";

export const TRANSLATIONS: Record<BrandingCode, Translation> = {

  cor_ausente: {
    modo: "silencio",
    porque:
      "it's neither an adjustment nor a refusal — it means that source doesn't declare a color. The screen already says 'no color set' in the right place, and repeating it as a warning teaches people to ignore warnings",
  },
  envelope_malformado: {
    modo: "frase",
    tom: "problema",
    texto: "The saved value for the color is not in a format the system understands.",
  },
  semente_invalida: {
    modo: "frase",
    tom: "problema",
    texto: "The saved color is not a valid color code.",
  },
  formato_desconhecido: {
    modo: "frase",
    tom: "problema",
    texto: "The color was saved by a newer version of the system, and this version doesn't know how to read it.",
  },
  algoritmo_desconhecido: {
    modo: "frase",
    tom: "informativo",
    texto:
      "The color was saved by another version of the system. It's still valid — this version recalculates the shades from it.",
  },
  papel_desconhecido: {
    modo: "frase",
    tom: "problema",
    texto:
      "This version of the system doesn't know where to apply the saved color, so it doesn't color the interface.",
  },
  papel_nao_pinta: {
    modo: "frase",
    tom: "informativo",
    texto: "The color is stored only as identity: it appears in the logo, but doesn't color the buttons.",
  },
  derivacao_falhou: {
    modo: "frase",
    tom: "problema",
    texto: "The calculation of shades from that color didn't finish.",
  },
  cor_escura_acromatica: {
    modo: "frase",
    tom: "atencao",
    texto:
      "The dark mode color is a neutral tone (gray, black or white), and a color like that doesn't highlight anything on screen. In dark mode, buttons keep the system's default color.",
  },


  marca_acromatica: {
    modo: "frase",
    tom: "atencao",
    texto:
      "Your color is a neutral shade (gray, black, or white), and a color like that doesn't highlight anything on the screen. The buttons keep the system's default color, and yours stays reserved for the logo.",
  },
  accent_deslocado: {
    modo: "com_contexto",
    porque:
      "the sentence changes with the mode (light or dark) and with the direction of the adjustment — 'a darker shade' and 'a lighter shade' are the two right answers, in opposite situations",
  },
  accent_sem_contraste_possivel: {
    modo: "frase",
    tom: "problema",
    texto:
      "There's no shade of this color that keeps all elements readable. Some details — like the outline that marks the focused field — become hard to see.",
  },
  semantica_deslocada: {
    modo: "com_contexto",
    porque:
      "the affected alert colors go into a single sentence; one line per color and per mode would give up to eight warnings saying the same thing",
  },
  redundancia_nao_cromatica_necessaria: {
    modo: "com_contexto",
    porque:
      "it's the extreme case of the previous one (no separation is possible) and goes into the same grouped sentence",
  },


  nome_de_token_invalido: { modo: "frase", tom: "problema", texto: BLOCKED_IN_SECURITY },
  valor_fora_da_allowlist: { modo: "frase", tom: "problema", texto: BLOCKED_IN_SECURITY },
  saida_suspeita: { modo: "frase", tom: "problema", texto: BLOCKED_IN_SECURITY },
  token_nao_serializado: {
    modo: "silencio",
    porque:
      "it's the other side of the warning about the alert colors, which already appears grouped; saying the same fact twice only makes the list grow until nobody reads it",
  },
};


const ALERT_COLOR_NAME: Record<string, string> = {
  success: "sucesso",
  warning: "atenção",
  error: "erro",
  info: "informação",
};

function isKnownCode(code: string): code is BrandingCode {
  return Object.hasOwn(TRANSLATIONS, code);
}


function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} e ${items[items.length - 1] ?? ""}`;
}


function withoutRepeat(notices: readonly Notice[]): Notice[] {
  const seen = new Set<string>();
  return notices.filter((a) => {
    if (seen.has(a.texto)) return false;
    seen.add(a.texto);
    return true;
  });
}


export type ReadReason = {
  readonly codigo: BrandingCode;
  readonly tema?: Theme | null;
  readonly alvo?: string | null;
};


export type DistanceToRequestedColor = {
  readonly claro: number | null;
  readonly escuro: number | null;
};


export function brandingNotices(
  reasons: readonly ReadReason[],
  distance: DistanceToRequestedColor,
): Notice[] {
  const notices: Notice[] = [];
  const colorsOfAlert = new Set<string>();
  let leftOfYourColor = false;


  const yourColorPaints = distance.claro !== null || distance.escuro !== null;

  for (const reason of reasons) {
    const translation = TRANSLATIONS[reason.codigo];
    if (translation.modo === "silencio") continue;
    if (translation.modo === "frase") {
      notices.push({ tom: translation.tom, texto: translation.texto });
      continue;
    }

    if (reason.codigo === "accent_deslocado") {
      const inDark = reason.tema === "escuro";
      const steps = inDark ? distance.escuro : distance.claro;


      if (steps === null) continue;
      const mode = inDark ? "dark" : "light";
      if (steps === 0) {

        notices.push({
          tom: "informativo",
          texto:
            `In ${mode} mode, buttons use exactly your color — the system checked that the text on top of it stays readable.`,
        });
        continue;
      }
      leftOfYourColor = true;
      notices.push({
        tom: "informativo",
        texto:
          `In ${mode} mode, buttons use a shade ${steps > 0 ? "darker" : "lighter"} than your color — that's what keeps the text on top of them readable.`,
      });
      continue;
    }

    const name = ALERT_COLOR_NAME[reason.alvo ?? ""];
    if (name && yourColorPaints) colorsOfAlert.add(name);
  }



  if (leftOfYourColor) {
    notices.push({
      tom: "informativo",
      texto: "Your original color is still in the logo and the highlights.",
    });
  }
  if (colorsOfAlert.size > 0) {
    notices.push({
      tom: "atencao",
      texto:
        `Your color ended up similar to the one the system uses to indicate ${list([...colorsOfAlert].sort())}. In this version it doesn't yet move those shades apart on its own — it's worth checking that warnings are still easy to tell apart.`,
    });
  }

  return withoutRepeat(notices);
}


export function fallbackReasons(reason: string | null): Notice[] {
  const notices: Notice[] = [];
  for (const part of (reason ?? "").split(",")) {
    const code = (part.split("@")[0] ?? "").trim();
    if (code.length === 0) continue;
    const translation = isKnownCode(code) ? TRANSLATIONS[code] : null;
    notices.push(
      translation?.modo === "frase"
        ? { tom: "problema", texto: translation.texto }
        : {
            tom: "problema",
            texto:
              "The system rejected the saved color for a reason this version can't explain.",
          },
    );
  }
  return withoutRepeat(notices);
}
