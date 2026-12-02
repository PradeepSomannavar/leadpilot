const t = (text: string) => text;

const LABELS = {
  naFila: "In queue",
  emAtendimento: "In progress",
} as const;

export const tDireto = (text: string) => t(text);

export function PainelDoOperador({ etapa: stage }: { etapa: keyof typeof LABELS }) {
  return (
    <p>
      {t("Fila atualizada")} · {t(LABELS[stage])} · {tDireto("sem chave nenhuma")}
    </p>
  );
}
