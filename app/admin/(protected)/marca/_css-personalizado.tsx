"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateCustomBrandingCss } from "@/app/actions/settings/updateCustomBrandingCss";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";

const LIGHT_EXAMPLE = `.text-muted-foreground {\n  color: #52645a;\n}\n\n.rounded-md {\n  border-radius: 12px;\n}`;
const DARK_EXAMPLE = `.nav-grupo-crm .rounded-md:hover {\n  background-color: #1f3a2b;\n}\n\n.card {\n  background-color: #10261a;\n}`;

/** Editor for BOTH custom CSS stylesheets (#4463). */
export function CssPersonalizado({
  gravado: savedCss,
  gravadoEscuro: savedDarkCss,
  erroAtual: currentError,
  erroAtualEscuro: currentDarkError,
}: {
  gravado: string;
  gravadoEscuro: string;
  erroAtual: string | null;
  erroAtualEscuro: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [css, setCss] = useState(savedCss);
  const [darkCss, setDarkCss] = useState(savedDarkCss);
  const [isPending, startTransition] = useTransition();

  function saveCss(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await updateCustomBrandingCss({ claro: css, escuro: darkCss });
      if (result.ok) {
        toast.success(t("Custom CSS saved."));
        router.refresh();
        return;
      }
      toast.error(t(result.error));
    });
  }

  return (
    <form onSubmit={saveCss} className="max-w-3xl">
      <Card className="space-y-4 p-6">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("Custom CSS")}</h2>
          <p className="text-sm text-text-muted">
            {t(
              "Global visual adjustments: they affect the login and all screens, in all organizations of this installation.",
            )}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="custom_css">{t("CSS for both themes")}</Label>
          <p className="text-xs text-text-muted">
            {t(
              "These rules apply in both themes. The dark theme ones win when it's active.",
            )}
          </p>
          {currentError ? (
            <p
              role="alert"
              className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-error-fg"
            >
              {t("The saved CSS wasn't applied because it contains an invalid rule.")} {currentError}
            </p>
          ) : null}
          <Textarea
            id="custom_css"
            value={css}
            onChange={(event) => setCss(event.target.value)}
            rows={12}
            maxLength={16_384}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="font-mono text-xs"
            aria-describedby="custom-css-ajuda"
          />
          <p id="custom-css-ajuda" className="text-xs text-text-muted">
            {t(
              "Use class selectors and visual properties (colors, borders, shadows and typography). No global or ID selectors, @rules, URLs, scripts, !important or layout and positioning properties. Up to 16 KB. Leave empty and save to remove.",
            )}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="custom_css_escuro">{t("Dark theme CSS")}</Label>
          <p className="text-xs text-text-muted">
            {t("These rules apply only when the dark theme is active.")}
          </p>
          {currentDarkError ? (
            <p
              role="alert"
              className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-error-fg"
            >
              {t("The saved CSS wasn't applied because it contains an invalid rule.")}{" "}
              {currentDarkError}
            </p>
          ) : null}
          <Textarea
            id="custom_css_escuro"
            value={darkCss}
            onChange={(event) => setDarkCss(event.target.value)}
            rows={8}
            maxLength={16_384}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="font-mono text-xs"
            aria-describedby="custom-css-escuro-ajuda"
          />
          <p id="custom-css-escuro-ajuda" className="text-xs text-text-muted">
            {t("Same selector and property rules as the field above.")}
          </p>
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer font-medium">{t("View example")}</summary>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
            {LIGHT_EXAMPLE}
          </pre>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
            {DARK_EXAMPLE}
          </pre>
        </details>

        <div className="flex justify-end">
          <Button type="submit" disabled={isPending}>
            {isPending ? t("Saving…") : t("Save CSS")}
          </Button>
        </div>
      </Card>
    </form>
  );
}
