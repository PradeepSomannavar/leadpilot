import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  ROTULO_DE_QUEM_DECIDE,
  ROTULO_DO_PADRAO,
  type EstadoDoRecurso,
  type RecursoOpcional,
} from "@/lib/recursos-opcionais/catalogo";

const VARIANT: Record<EstadoDoRecurso, "success" | "neutral" | "info" | "warning"> = {
  ligado: "success",
  desligado: "neutral",
  varia: "info",
  nao_verificado: "info",
  nao_lido: "warning",
};

export function LinhaDoRecurso({
  recurso: feature,
  estado: state,
  rotuloDoEstado: labelOfState,
  ajustar: adjust,
  idioma: language,
}: {
  recurso: RecursoOpcional;
  estado: EstadoDoRecurso;
  rotuloDoEstado: string;
  ajustar: string | null;
  idioma: Idioma;
}) {
  return (
    <li
      className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between"
      data-recurso={feature.id}
    >
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{traduzir(feature.nome, language)}</p>
        <p className="text-sm text-muted-foreground">{traduzir(feature.oQueFaz, language)}</p>
        {feature.comoLigar && (
          <p className="text-sm text-muted-foreground">{traduzir(feature.comoLigar, language)}</p>
        )}
        <p className="text-xs text-muted-foreground">
          {traduzir(ROTULO_DE_QUEM_DECIDE[feature.quemDecide], language)} ·{" "}
          {traduzir(ROTULO_DO_PADRAO[feature.padrao], language)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge variant={VARIANT[state]}>{labelOfState}</Badge>
        {adjust && (
          <Button asChild size="sm" variant="outline">
            <Link href={adjust} aria-label={`${traduzir("Adjust", language)}: ${traduzir(feature.nome, language)}`}>
              {traduzir("Adjust", language)}
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}
