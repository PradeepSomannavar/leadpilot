const t = (texto: string) => texto;

const ROTULOS = {
  naFila: "In queue",
  emAtendimento: "In progress",
} as const;

export const tDireto = (texto: string) => t(texto);

export function PainelDoOperador({ etapa }: { etapa: keyof typeof ROTULOS }) {
  return (
    <p>
      {t("Fila atualizada")} · {t(ROTULOS[etapa])} · {tDireto("sem chave nenhuma")}
    </p>
  );
}
