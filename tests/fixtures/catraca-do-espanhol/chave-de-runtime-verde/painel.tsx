const t = (text: string) => text;

const LABEL_FIXED = "Fila do dia";
const LABELS = { aberta: "Open" } as const;

export const tDireto = (text: string) => t(text);

export function PainelDoDia({ estado: state }: { estado: keyof typeof LABELS }) {
  return (
    <div>
      <p>{t("Fila atualizada")}</p>
      <p>{t(LABEL_FIXED)}</p>
      <p>{t(LABELS[state])}</p>
      <p>{tDireto("sem chave nenhuma")}</p>
    </div>
  );
}
