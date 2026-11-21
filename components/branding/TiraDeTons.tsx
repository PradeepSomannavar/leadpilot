/** A tira dos 11 tons — o controle PRINCIPAL da cor, e não um enfeite. */

import { melhorFrenteSobre } from "@/lib/branding/contraste";

/**
 * Um papel que a tira aponta. `indice` é o degrau da escada, ou `null` quando a
 * cor existe mas está FORA dela — o caso da marca neutra, em que a escada …
 */
export type ItemDaLegenda = {
  readonly rotulo: string;
  readonly hex: string;
  readonly indice: number | null;
  /** Observação curta, quando o papel precisa de uma ressalva. */
  readonly nota?: string;
  /** A ESCALA a que `indice` pertence. Ausente = a escala da prop `tons`. */
  readonly escala?: readonly string[];
};

interface Props {
  readonly tons: readonly string[];
  readonly legenda: readonly ItemDaLegenda[];
}

export function TiraDeTons({ tons, legenda }: Props) {
  // Uma tira por ESCALA distinta, na ordem em que a legenda as apresenta. Com uma
  // escala só — o caso comum, e o único quando não há segunda cor — sai uma tira.
  const escalas: (readonly string[])[] = [];
  for (const item of legenda) {
    const escala = item.escala ?? tons;
    if (!escalas.includes(escala)) escalas.push(escala);
  }
  if (escalas.length === 0) escalas.push(tons);

  return (
    <div className="space-y-3">
      {escalas.map((escala, e) => {
        const marcados = new Set(
          legenda
            .filter((item) => (item.escala ?? tons) === escala)
            .map((item) => item.indice)
            .filter((i): i is number => i !== null),
        );

        return (
          <div
            key={`escala-${e}`}
            role="img"
            aria-label={
              `Scale of ${escala.length} shades generated from your color, from lightest to darkest. The shades in use are described in the list below.`
            }
            className="flex overflow-hidden rounded-md border border-border"
          >
            {escala.map((hex, i) => (
              <div
                key={`${e}-${i}-${hex}`}
                title={hex}
                className="h-14 flex-1"
                style={{
                  backgroundColor: hex,
                  // `inset` em vez de `outline`: o contorno externo seria cortado
                  // pelo `overflow-hidden` que arredonda as pontas da tira.
                  boxShadow: marcados.has(i) ? `inset 0 0 0 3px ${melhorFrenteSobre(hex)}` : undefined,
                }}
              />
            ))}
          </div>
        );
      })}

      <ul className="flex flex-wrap gap-x-6 gap-y-2">
        {legenda.map((item) => (
          <li key={item.rotulo} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden
              className="h-4 w-4 shrink-0 rounded-sm border border-border"
              style={{ backgroundColor: item.hex }}
            />
            <span className="text-text">{item.rotulo}</span>
            <span className="font-mono text-text-muted">{item.hex}</span>
            {item.nota ? <span className="text-text-muted">— {item.nota}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
