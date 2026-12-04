
import { bestForegroundOver } from "@/lib/branding/contraste";

export type ItemDaLegenda = {
  readonly rotulo: string;
  readonly hex: string;
  readonly indice: number | null;
  readonly nota?: string;
  readonly escala?: readonly string[];
};

interface Props {
  readonly tons: readonly string[];
  readonly legenda: readonly ItemDaLegenda[];
}

export function TiraDeTons({ tons: tones, legenda: caption }: Props) {
  const scales: (readonly string[])[] = [];
  for (const item of caption) {
    const scale = item.escala ?? tones;
    if (!scales.includes(scale)) scales.push(scale);
  }
  if (scales.length === 0) scales.push(tones);

  return (
    <div className="space-y-3">
      {scales.map((scaleLocal, e) => {
        const markedItems = new Set(
          caption
            .filter((item) => (item.escala ?? tones) === scaleLocal)
            .map((item) => item.indice)
            .filter((i): i is number => i !== null),
        );

        return (
          <div
            key={`escala-${e}`}
            role="img"
            aria-label={
              `Scale of ${scaleLocal.length} shades generated from your color, from lightest to darkest. The shades in use are described in the list below.`
            }
            className="flex overflow-hidden rounded-md border border-border"
          >
            {scaleLocal.map((hex, i) => (
              <div
                key={`${e}-${i}-${hex}`}
                title={hex}
                className="h-14 flex-1"
                style={{
                  backgroundColor: hex,
                  boxShadow: markedItems.has(i) ? `inset 0 0 0 3px ${bestForegroundOver(hex)}` : undefined,
                }}
              />
            ))}
          </div>
        );
      })}

      <ul className="flex flex-wrap gap-x-6 gap-y-2">
        {caption.map((item) => (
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
