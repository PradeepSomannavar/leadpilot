"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { recursosDaBarra, type Recurso } from "@/lib/inbox/recursos";
import { secoesDeRespostas, type GrupoDeRespostas } from "@/lib/templates/grupos";
import {
  lerRespostaRapidaGravada,
  type ConteudoDeRespostaRapida,
  type LeituraDeRespostaRapida,
} from "@/lib/inbox/resposta-rapida";
import {
  RECURSOS_VISIVEIS_RECOLHIDA,
  armazenamentoDoNavegador,
  chaveDaBarra,
  gravarBarraAberta,
  lerBarraAberta,
  recursosVisiveis,
  type StorageLeve,
} from "@/lib/inbox/barra-de-respostas";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface Props {
  recursos: Recurso[];
  onEscolher: (feature: Recurso) => void;
  disabled?: boolean;
  dica?: string;
  usuarioId?: string | null;
  storage?: StorageLeve | null;
  grupos?: GrupoDeRespostas[] | null;
}

const ICON_OF_CONTENT: Record<Exclude<ConteudoDeRespostaRapida, "texto">, string> = {
  imagem: "🖼",
  audio: "🎧",
};

const CLASS_OF_BAR =
  "flex w-full flex-nowrap items-center gap-1 overflow-x-auto overflow-y-hidden mb-1.5";

function labelOfButton(read: LeituraDeRespostaRapida, titleLocal: string): string {
  if (!read.ok) return titleLocal;
  const icons = read.conteudos
    .filter((content): content is Exclude<ConteudoDeRespostaRapida, "texto"> => content !== "texto")
    .map((contentLocal) => ICON_OF_CONTENT[contentLocal]);
  return icons.length ? `${icons.join("")} ${titleLocal}` : titleLocal;
}

export function BarraDeRecursos({
  recursos: features,
  onEscolher: onChoose,
  disabled = false,
  dica: hint,
  usuarioId: userId = null,
  storage,
  grupos: groups = null,
}: Props) {
  const t = useT();
  const guard = storage === undefined ? armazenamentoDoNavegador() : storage;
  const keyLocal = chaveDaBarra(userId);
  const [openLocal, setOpen] = useState(false);

  useEffect(() => {
    setOpen(lerBarraAberta(guard, keyLocal));
  }, [guard, keyLocal]);

  const ofBar = recursosDaBarra(features);
  if (ofBar.length === 0) return null;

  const { visiveis: visibleItems, restantes: remainingItems } = recursosVisiveis(ofBar, openLocal);
  const canCollapse = ofBar.length > RECURSOS_VISIVEIS_RECOLHIDA;

  function toggle() {
    const next = !openLocal;
    setOpen(next);
    gravarBarraAberta(guard, keyLocal, next);
  }

  const sections = secoesDeRespostas(visibleItems, groups);
  const controls = (
    <>
      {remainingItems > 0 && (
        <button
          type="button"
          aria-expanded={false}
          onClick={toggle}
          className="shrink-0 rounded-full border border-dashed border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          {t("more")} ({remainingItems})
        </button>
      )}
      {openLocal && canCollapse && (
        <button
          type="button"
          aria-expanded
          onClick={toggle}
          className="shrink-0 rounded-full border border-dashed border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          {t("less")}
        </button>
      )}
    </>
  );

  if (sections) {
    return (
      <div
        data-testid="barra-de-recursos"
        role="toolbar"
        aria-label={t("Quick replies")}
        className={CLASS_OF_BAR}
      >
        {sections
          .filter((section) => section.respostas.length > 0)
          .map((sectionLocal) =>
            sectionLocal.grupo ? (
              <GroupInPopup
                key={sectionLocal.grupo.id}
                grupo={sectionLocal.grupo}
                respostas={sectionLocal.respostas}
                disabled={disabled}
                dica={hint}
                onEscolher={onChoose}
              />
            ) : (
              sectionLocal.respostas.map((featureLocal) => (
                <ButtonOfFeature
                  key={featureLocal.id}
                  recurso={featureLocal}
                  disabled={disabled}
                  dica={hint}
                  onEscolher={onChoose}
                />
              ))
            ),
          )}
        {controls}
      </div>
    );
  }

  return (
    <div
      data-testid="barra-de-recursos"
      role="toolbar"
      aria-label={t("Quick replies")}
      className={CLASS_OF_BAR}
    >
      {visibleItems.map((featureLocal2) => (
        <ButtonOfFeature
          key={featureLocal2.id}
          recurso={featureLocal2}
          disabled={disabled}
          dica={hint}
          onEscolher={onChoose}
        />
      ))}
      {controls}
    </div>
  );
}

function GroupInPopup({
  grupo: group,
  respostas: responses,
  disabled,
  dica: hintLocal,
  onEscolher: onChooseLocal,
}: {
  grupo: GrupoDeRespostas;
  respostas: Recurso[];
  disabled: boolean;
  dica?: string;
  onEscolher: (featureLocal3: Recurso) => void;
}) {
  const t = useT();
  const [openLocal2, setOpenLocal] = useState(false);

  return (
    <Popover open={openLocal2} onOpenChange={setOpenLocal} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-grupo-de-recursos={group.id}
          disabled={disabled}
          title={hintLocal}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 pointer-coarse:min-h-11"
        >
          {group.name}
          <span
            aria-hidden
            className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground"
          >
            {responses.length}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        sideOffset={6}
        aria-label={`${t("Group replies")}: ${group.name}`}
        className="w-64 p-1"
      >
        <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-muted-foreground">
          {group.name}
        </p>
        <div data-testid="respostas-do-grupo" className="max-h-64 space-y-0.5 overflow-y-auto">
          {responses.map((featureLocal4) => (
            <ButtonOfFeature
              key={featureLocal4.id}
              recurso={featureLocal4}
              disabled={disabled}
              dica={hintLocal}
              bloco
              onEscolher={(chosen) => {
                setOpenLocal(false);
                onChooseLocal(chosen);
              }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ButtonOfFeature({
  recurso: featureLocal5,
  disabled,
  dica: hintLocal2,
  bloco: block = false,
  onEscolher: onChooseLocal2,
}: {
  recurso: Recurso;
  disabled: boolean;
  dica?: string;
  bloco?: boolean;
  onEscolher: (featureLocal6: Recurso) => void;
}) {
  const t = useT();
  const readLocal = lerRespostaRapidaGravada(featureLocal5);
  const reasons = [hintLocal2, readLocal.ok ? undefined : t(readLocal.motivo)].filter(
    (reason): reason is string => reason !== undefined,
  );
  return (
    <button
      type="button"
      disabled={disabled}
      data-recurso-id={featureLocal5.id}
      data-recurso-tipo={readLocal.ok ? readLocal.tipo : "invalida"}
      onClick={() => onChooseLocal2(featureLocal5)}
      title={reasons.length ? reasons.join(" — ") : t("Prepares in the composer — you review and send")}
      className={
        block
          ? "flex min-h-11 w-full items-center rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 lg:min-h-0"
          : "shrink-0 rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
      }
    >
      {labelOfButton(readLocal, featureLocal5.title)}
    </button>
  );
}
