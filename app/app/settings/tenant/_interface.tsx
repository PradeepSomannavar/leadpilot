"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { updateCompanyInterface } from "@/app/actions/settings/updateCompanyInterface";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InterfaceEditor } from "@/components/team/InterfaceEditor";
import { useT } from "@/hooks/i18n/useT";
import { goToMfaChallenge } from "@/lib/auth/go-to-mfa-challenge";
import type { Role } from "@/lib/auth/types";
import { readInterface, MAX_PURCHASE_FIELDS, type InterfaceSettings } from "@/lib/navigation/interface";
import type { CustomFieldDef } from "@/lib/schemas/settings";

interface Props {
  /** O que está gravado hoje em `organizations.interface_settings`. */
  initial: unknown;
  /** Papel de quem edita: limita as opções ao que este papel enxerga. */
  role: Role;
  /** Os campos do NEGÓCIO declarados nos funis (issue #3179), para escolher até 3. */
  camposDeCompra?: CustomFieldDef[];
}

/**
 * Editor do menu lateral da EMPRESA (issue #1341), em Configurações → Empresa.
 * Reusa o mesmo editor da escolha por vínculo de propósito:
 */
export function CompanyInterfaceForm({ initial, role, camposDeCompra = [] }: Props) {
  const t = useT();
  const [value, setValue] = useState<InterfaceSettings>(() => readInterface(initial).settings);
  const [isPending, startTransition] = useTransition();

  const escolhidosDeCompra = value.purchase_fields ?? [];

  function alternarCampoDeCompra(chave: string, marcado: boolean) {
    setValue((current) => {
      const atual = current.purchase_fields ?? [];
      const proximos = marcado
        ? [...atual, chave].slice(0, MAX_PURCHASE_FIELDS)
        : atual.filter((k) => k !== chave);
      // Vazio sai como ausência, não como `[]`: a chave não fica gravada quando a
      // empresa não escolheu nada — e a leitura cai no padrão (data, título, valor).
      if (proximos.length === 0) {
        return { preset: current.preset, ...(current.destinations ? { destinations: current.destinations } : {}) };
      }
      return { ...current, purchase_fields: proximos };
    });
  }

  function salvar() {
    startTransition(async () => {
      const resultado = await updateCompanyInterface(value);
      if (resultado.ok) {
        toast.success(t("Company sidebar menu saved."));
        return;
      }
      if (resultado.error === "mfa_required") return goToMfaChallenge();
      toast.error(t("Couldn't save the company menu."));
    });
  }

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-sm font-medium">{t("Sidebar menu")}</h2>
      <p className="text-xs text-muted-foreground">
        {t(
          "Choose the areas this company shows. Each person can choose fewer than this in Team — never more — and the essential areas always stay visible. Permissions don't change: whatever the role authorizes remains reachable by link, notification, and search.",
        )}
      </p>
      <InterfaceEditor
        value={value}
        onChange={(next) =>
          setValue((current) => {
            // O editor de menu reconstrói `{preset, destinations}`: sem devolver o
            // `purchase_fields` por cima, trocar uma área apagaria a escolha dos …
            const { purchase_fields } = current;
            return purchase_fields ? { ...next, purchase_fields } : next;
          })
        }
        role={role}
        disabled={isPending}
      />
      {/*
        ÚLTIMAS COMPRAS (issue #3179): quais campos personalizados do NEGÓCIO a
        linha da compra mostra (destino, hospedagem, tipo de serviço). Sem escolha,
        a seção mostra só data, título e valor. É preferência da EMPRESA, no mesmo
        lugar onde ela já escolhe as áreas — nada de tela nova.
      */}
      {camposDeCompra.length > 0 && (
        <fieldset disabled={isPending} className="space-y-2 rounded-md border p-4">
          <legend className="px-1 text-sm font-medium">{t("Latest purchases")}</legend>
          <p className="text-xs text-muted-foreground">
            {t(
              "Choose up to {max} deal fields to appear on each of the contact's purchases. With no choice, the section shows the win date, the title and the value.",
            ).replace("{max}", String(MAX_PURCHASE_FIELDS))}
          </p>
          {camposDeCompra.map((campo) => (
            <label key={campo.key} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                data-testid={`compra-campo-${campo.key}`}
                checked={escolhidosDeCompra.includes(campo.key)}
                disabled={isPending || (!escolhidosDeCompra.includes(campo.key) && escolhidosDeCompra.length >= MAX_PURCHASE_FIELDS)}
                onChange={(e) => alternarCampoDeCompra(campo.key, e.target.checked)}
                className="mt-1"
              />
              {campo.label}
            </label>
          ))}
        </fieldset>
      )}
      <Button type="button" size="sm" disabled={isPending} onClick={salvar}>
        {t("Apply interface")}
      </Button>
    </Card>
  );
}
