"use client";

/** O controle de valor das condições do CONTATO (#3814). */
import { useState } from "react";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import {
  CONTACT_FIELDS,
  MAX_CALENDAR_DAYS,
  readTimeValue,
  buildTimeValue,
  type TimeRule,
  type YesNoAnswer,
} from "@/lib/automation/conditions";

/**
 * O valor do contato como a pessoa LÊ (cartão do desenho e lista de grupo
 * preservado): `Sim`, `Sim · 7 dias`, `Não · 7 dias · Manutenção`.
 */
export function valorDaCondicaoNaTela(valor: string, t: (chave: string) => string): string {
  const regra = readTimeValue(valor);
  if (!regra) return valor;
  const partes = [t(regra.resposta === "sim" ? "Yes" : "No")];
  if (regra.dias !== null) partes.push(`${regra.dias} ${t("days")}`);
  if (regra.tipo !== null) partes.push(regra.tipo);
  return partes.join(" · ");
}

export function ValorDaCondicaoDoContato({
  campo,
  valor,
  onChange,
}: {
  campo: string;
  valor: string;
  onChange: (valor: string) => void;
}) {
  const t = useT();
  // Valor que não é do formato (linha recém-criada, ou jsonb antigo) começa em
  // "sim":
  const regra: TimeRule = readTimeValue(valor) ?? {
    resposta: "sim",
    dias: null,
    tipo: null,
  };
  const daAgenda = campo === CONTACT_FIELDS.horarioMarcado;

  const [diasDigitados, setDiasDigitados] = useState(regra.dias === null ? "" : String(regra.dias));
  const [tipoDigitado, setTipoDigitado] = useState(regra.tipo ?? "");

  const mudar = (patch: Partial<TimeRule>) =>
    onChange(buildTimeValue({ ...regra, ...patch }));

  return (
    <div className="flex flex-1 basis-40 flex-wrap items-center gap-2">
      <Select
        value={regra.resposta}
        onValueChange={(v) => mudar({ resposta: v as YesNoAnswer })}
      >
        <SelectTrigger className="w-28" aria-label={t("Reply")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="sim">{t("Yes")}</SelectItem>
          <SelectItem value="nao">{t("No")}</SelectItem>
        </SelectContent>
      </Select>
      {daAgenda ? (
        <>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_CALENDAR_DAYS}
            className="w-32"
            value={diasDigitados}
            placeholder={t("in the next (days)")}
            aria-label={t("in the next (days)")}
            onChange={(e) => {
              const bruto = e.target.value;
              setDiasDigitados(bruto);
              const dias = Number(bruto);
              if (bruto.trim() === "") mudar({ dias: null });
              else if (Number.isInteger(dias) && dias >= 1 && dias <= MAX_CALENDAR_DAYS) {
                mudar({ dias });
              }
            }}
            onBlur={() => setDiasDigitados(regra.dias === null ? "" : String(regra.dias))}
          />
          <Input
            className="flex-1 basis-40"
            maxLength={120}
            value={tipoDigitado}
            placeholder={t("of type (optional)")}
            aria-label={t("of type (optional)")}
            onChange={(e) => {
              const bruto = e.target.value;
              setTipoDigitado(bruto);
              mudar({ tipo: bruto.trim() === "" ? null : bruto });
            }}
          />
        </>
      ) : null}
    </div>
  );
}
