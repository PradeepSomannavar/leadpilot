"use client";

import Link from "next/link";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { configuracaoAoSalvar } from "@/lib/extensions/configuracao-da-tela";
import {
  localize,
  type ExtensionConfiguration,
  type ExtensionManifest,
} from "@/lib/extensions/manifest";
import { portasLegiveis } from "@/lib/extensions/portas-legiveis";
import type { PaletaDeTema } from "@/lib/extensions/tema";
import type { InstalledExtensionView } from "@/lib/extensions/view";
import { BookOpen, CircleNotch, Lightbulb, ListChecks } from "@/lib/ui/icons";

import { deixamDeVer, organizacoesAtivas } from "./frases-de-versao";

const ICONS: Record<ExtensionManifest["display"]["icon"], typeof ListChecks> = {
  ListChecks,
  BookOpen,
  Lightbulb,
};

function labelOfPalette(palette: PaletaDeTema, t: (key: string) => string): string {
  switch (palette) {
    case "sage":
      return t("Sage");
    case "clay":
      return t("Clay");
    case "mist":
      return t("Mist");
    case "plum":
      return t("Plum");
    case "olive":
      return t("Olive");
  }
}

export function InstalledExtensionCard({
  extension,
  canManage,
  actionsDisabled,
  manageBlockedReason,
  supportMode,
  busy,
  feedback,
  onConfigure,
  canInstall = false,
  platformBusyAction = null,
  preparationInProgress = false,
  platformBlockedReason,
  onRevert,
  onRemove,
}: {
  extension: InstalledExtensionView;
  canManage: boolean;
  actionsDisabled: boolean;
  manageBlockedReason?: string;
  supportMode: boolean;
  busy: boolean;
  feedback: string | null;
  onConfigure: (
    extension: InstalledExtensionView,
    enabled: boolean,
    configuration: ExtensionConfiguration,
  ) => Promise<void>;
  canInstall?: boolean;
  platformBusyAction?: "revert" | "remove" | null;
  preparationInProgress?: boolean;
  platformBlockedReason?: string;
  onRevert?: (extension: InstalledExtensionView) => Promise<void>;
  onRemove?: (extension: InstalledExtensionView) => Promise<void>;
}) {
  const t = useT();
  const locale = useIdioma();
  const Icon = ICONS[extension.display.icon];
  const [enabled, setEnabled] = useState(extension.enabled);
  const [density, setDensity] = useState<ExtensionConfiguration["density"]>(
    extension.configuration.density,
  );
  const [showDescription, setShowDescription] = useState(extension.configuration.show_description);
  const paletteOffered = extension.theme_palette;
  const paletteEffective =
    paletteOffered !== null && extension.configuration.theme === paletteOffered
      ? paletteOffered
      : null;
  const [theme, setTheme] = useState<PaletaDeTema | null>(paletteEffective);
  const changed =
    enabled !== extension.enabled ||
    density !== extension.configuration.density ||
    showDescription !== extension.configuration.show_description ||
    (paletteOffered !== null && theme !== paletteEffective);

  async function save() {
    await onConfigure(
      extension,
      enabled,
      configuracaoAoSalvar(
        extension.configuration,
        {
          density,
          show_description: showDescription,
          theme: theme === paletteEffective ? undefined : { escolha: theme },
        },
        paletteOffered,
      ),
    );
  }

  const title = localize(extension.display.title, locale).text;
  const formatDate = (value: string) => new Date(value).toLocaleDateString(locale);

  if (extension.removed_at) {
    return (
      <Card className="flex h-full flex-col p-5" data-testid={`extension-installed-${extension.id}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          <Badge variant="neutral">{t("Removed")}</Badge>
        </div>
        <p className="mt-1 font-mono text-xs text-muted-foreground">
          {extension.publisher}/{extension.name}@{extension.version}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground" data-testid={`extension-removed-${extension.id}`}>
          {t(
            "The installation owner removed this extension on {data}. The guides left all organizations; this organization's configuration stayed saved.",
          ).replace("{data}", formatDate(extension.removed_at))}
        </p>
      </Card>
    );
  }

  const deactivatedByRemoval =
    !extension.enabled && extension.deactivated_by_removal_at ? (
      <p
        className="mt-4 rounded-md border border-info/30 bg-info-bg p-3 text-sm"
        data-testid={`extension-reactivate-${extension.id}`}
      >
        {(!extension.compatible
          ? t(
              "It was active until it was removed from the installation on {data}. The reinstalled version can't be activated; ask the installation owner for a compatible version.",
            )
          : canManage
            ? t(
                "It was active until it was removed from the installation on {data}. Activate it again to show the guides once more.",
              )
            : t(
                "It was active until it was removed from the installation on {data}. Ask an organization administrator to activate it again.",
              )
        ).replace("{data}", formatDate(extension.deactivated_by_removal_at))}
      </p>
    ) : null;

  const status = !extension.compatible
    ? { label: t("Incompatible"), variant: "error" as const }
    : extension.enabled
      ? { label: t("Active"), variant: "success" as const }
      : { label: t("Disabled"), variant: "neutral" as const };

  return (
    <Card className="flex h-full flex-col p-5" data-testid={`extension-installed-${extension.id}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          <Icon size={22} weight="duotone" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{title}</h2>
            <Badge variant={status.variant}>{status.label}</Badge>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {localize(extension.display.summary, locale).text}
          </p>
          {localize(extension.display.title, locale).fallback ||
          localize(extension.display.summary, locale).fallback ? (
            <p className="mt-1 text-xs text-warning-fg">{t("Text available in Portuguese.")}</p>
          ) : null}
        </div>
      </div>

      <dl className="mt-4 grid gap-2 rounded-md border border-border bg-surface-elevated/55 p-3 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t("Version")}</dt>
          <dd className="mt-0.5 font-mono">{extension.version}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Source")}</dt>
          <dd className="mt-0.5 break-all">{extension.origin}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{t("Permission")}</dt>
          <dd className="mt-0.5">{portasLegiveis(extension.permissions, t)}</dd>
        </div>
      </dl>

      {deactivatedByRemoval}

      {canInstall ? (
        <h3 className="mt-4 text-sm font-semibold">{t("In this organization")}</h3>
      ) : null}

      {!extension.compatible ? (
        <div className="mt-4 rounded-md border border-error/30 bg-error-bg p-3 text-sm">
          <p className="font-medium text-error-fg">{t("This version can't be activated")}</p>
          <p className="mt-1 text-muted-foreground">
            {extension.compatibility_reason
              ? t(extension.compatibility_reason)
              : t("The server refused compatibility with this version.")}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Ask the installation owner for a compatible version.")}
          </p>
          {canManage && extension.enabled ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs text-muted-foreground">
                {t(
                  "It stays marked as active and takes up one of the active-extension slots until it's deactivated.",
                )}
              </p>
              <Button
                variant="outline"
                size="sm"
                data-testid={`extension-disable-incompatible-${extension.id}`}
                disabled={busy || actionsDisabled}
                onClick={() => void onConfigure(extension, false, extension.configuration)}
              >
                {t("Deactivate in this organization")}
              </Button>
              {feedback ? (
                <p role="status" className="text-xs text-muted-foreground">
                  {feedback}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : canManage ? (
        <div className="mt-4 space-y-4 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor={`enabled-${extension.id}`}>{t("Active in the CRM")}</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {enabled
                  ? t("The guides appear in the CRM hub.")
                  : t("The configuration stays preserved while it's deactivated.")}
              </p>
            </div>
            <Switch
              id={`enabled-${extension.id}`}
              data-testid={`extension-enabled-${extension.id}`}
              checked={enabled}
              disabled={actionsDisabled}
              onCheckedChange={setEnabled}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`density-${extension.id}`}>{t("Card density")}</Label>
              <Select
                value={density}
                disabled={actionsDisabled}
                onValueChange={(value) => setDensity(value as ExtensionConfiguration["density"])}
              >
                <SelectTrigger
                  id={`density-${extension.id}`}
                  data-testid={`extension-density-${extension.id}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="comfortable">{t("Comfortable")}</SelectItem>
                  <SelectItem value="compact">{t("Compact")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <Label htmlFor={`description-${extension.id}`} className="leading-snug">
                {t("Show description on cards")}
              </Label>
              <Switch
                id={`description-${extension.id}`}
                data-testid={`extension-description-${extension.id}`}
                checked={showDescription}
                disabled={actionsDisabled}
                onCheckedChange={setShowDescription}
              />
            </div>
            {paletteOffered !== null ? (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor={`theme-${extension.id}`}>{t("Extension palette")}</Label>
                <Select
                  value={theme ?? "none"}
                  disabled={actionsDisabled}
                  onValueChange={(value) =>
                    setTheme(value === "none" ? null : (value as PaletaDeTema))
                  }
                >
                  <SelectTrigger
                    id={`theme-${extension.id}`}
                    data-testid={`extension-theme-${extension.id}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("None (product default)")}</SelectItem>
                    <SelectItem value={paletteOffered} data-testid={`extension-theme-${extension.id}-${paletteOffered}`}>
                      {labelOfPalette(paletteOffered, t)}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t("Paints the product with this extension's colors, only in this organization.")}
                </p>
              </div>
            ) : null}
          </div>
          {feedback ? (
            <p role="status" className="text-xs text-muted-foreground">
              {feedback}
            </p>
          ) : null}
          {manageBlockedReason ? (
            <p className="text-xs text-muted-foreground">{manageBlockedReason}</p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            {extension.enabled ? (
              <Button asChild variant="outline">
                <Link href={`/app/extensions/${encodeURIComponent(extension.id)}`}>
                  {t("Open guide")}
                </Link>
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t("Activate it to open the guide.")}</p>
            )}
            <Button
              data-testid={`extension-save-${extension.id}`}
              disabled={!changed || busy || actionsDisabled}
              onClick={() => void save()}
            >
              {busy ? <CircleNotch className="animate-spin" aria-hidden /> : null}
              {busy ? t("Saving…") : t("Save configuration")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {supportMode
              ? t("Exit tracking mode to configure extensions.")
              : extension.enabled
                ? t("This guide is ready to use.")
                : t("Ask an organization administrator to activate this guide.")}
          </p>
          {extension.enabled ? (
            <Button asChild variant="outline">
              <Link href={`/app/extensions/${encodeURIComponent(extension.id)}`}>
                {t("Open guide")}
              </Link>
            </Button>
          ) : null}
        </div>
      )}

      {canInstall && onRevert && onRemove ? (
        <PlatformBlock
          extension={extension}
          title={title}
          busyAction={platformBusyAction}
          preparationInProgress={preparationInProgress}
          actionsDisabled={actionsDisabled}
          blockedReason={platformBlockedReason}
          onRevert={onRevert}
          onRemove={onRemove}
        />
      ) : null}
    </Card>
  );
}

function PlatformBlock({
  extension,
  title,
  busyAction,
  preparationInProgress,
  actionsDisabled,
  blockedReason,
  onRevert,
  onRemove,
}: {
  extension: InstalledExtensionView;
  title: string;
  busyAction: "revert" | "remove" | null;
  preparationInProgress: boolean;
  actionsDisabled: boolean;
  blockedReason?: string;
  onRevert: (extension: InstalledExtensionView) => Promise<void>;
  onRemove: (extension: InstalledExtensionView) => Promise<void>;
}) {
  const t = useT();
  const [dialog, setDialog] = useState<"revert" | "remove" | null>(null);
  const previous = extension.previous;
  const active = extension.active_organizations ?? 0;
  const busy = busyAction !== null;
  const blocked = busy || actionsDisabled || preparationInProgress;
  const reasonOfLock = preparationInProgress
    ? t(
        "There's a preparation for this extension in progress. Track or cancel the request in Recent activity before undoing or removing it.",
      )
    : actionsDisabled
      ? (blockedReason ?? t("Refresh the extension state before sending a new request."))
      : null;
  return (
    <section
      className="mt-4 space-y-3 rounded-md border border-border bg-surface-elevated/40 p-3"
      data-testid={`extension-platform-${extension.id}`}
    >
      <div>
        <h3 className="text-sm font-semibold">{t("In all organizations")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground" data-testid={`extension-active-count-${extension.id}`}>
          {organizacoesAtivas(t, active)}
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {previous ? (
          <Button
            variant="outline"
            size="sm"
            data-testid={`extension-revert-${extension.id}`}
            disabled={!previous.compatible || blocked}
            onClick={() => setDialog("revert")}
          >
            {busyAction === "revert" ? <CircleNotch className="animate-spin" aria-hidden /> : null}
            {t("Undo the last switch (reverts to {versao})").replace("{versao}", previous.version)}
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="text-error-fg"
          data-testid={`extension-remove-${extension.id}`}
          disabled={blocked}
          onClick={() => setDialog("remove")}
        >
          {busyAction === "remove" ? <CircleNotch className="animate-spin" aria-hidden /> : null}
          {t("Remove from installation")}
        </Button>
      </div>
      {previous && !previous.compatible ? (
        <p className="text-xs text-muted-foreground">
          {t("Version {versao} isn't compatible with this version of the CRM.").replace(
            "{versao}",
            previous.version,
          )}
        </p>
      ) : null}
      {preparationInProgress ? (
        <p className="text-xs text-muted-foreground" data-testid={`extension-platform-preparing-${extension.id}`}>
          {t(
            "There's a preparation for this extension in progress. Track or cancel the request in Recent activity before undoing or removing it.",
          )}
        </p>
      ) : null}
      {blockedReason ? <p className="text-xs text-muted-foreground">{blockedReason}</p> : null}

      <AlertDialog open={dialog === "revert"} onOpenChange={(open) => !open && setDialog(null)}>
        <AlertDialogContent data-testid={`extension-revert-dialog-${extension.id}`}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Revert {titulo} to version {versao}?")
                .replace("{titulo}", title)
                .replace("{versao}", previous?.version ?? "")}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {t(
                    "Version {atual} leaves all organizations now and {anterior} takes effect again. Nothing is downloaded.",
                  )
                    .replace("{atual}", extension.version)
                    .replace("{anterior}", previous?.version ?? "")}
                </p>
                <p>{organizacoesAtivas(t, active)}</p>
                {previous && !previous.in_catalog ? (
                  <p>
                    {t("Version {versao} is no longer in the admitted catalog.").replace(
                      "{versao}",
                      previous.version,
                    )}
                  </p>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {reasonOfLock ? (
            <p
              className="text-xs text-muted-foreground"
              data-testid={`extension-revert-blocked-${extension.id}`}
            >
              {reasonOfLock}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid={`extension-revert-confirm-${extension.id}`}
              disabled={blocked}
              onClick={() => void onRevert(extension)}
            >
              {t("Undo the switch")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog === "remove"} onOpenChange={(open) => !open && setDialog(null)}>
        <AlertDialogContent data-testid={`extension-remove-dialog-${extension.id}`}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Remove {titulo} from all organizations?").replace("{titulo}", title)}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{deixamDeVer(t, active)}</p>
                <p>
                  {t(
                    "There's no undo: to reinstall, the catalog needs to be online and list the version, and each organization activates it again.",
                  )}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {reasonOfLock ? (
            <p
              className="text-xs text-muted-foreground"
              data-testid={`extension-remove-blocked-${extension.id}`}
            >
              {reasonOfLock}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid={`extension-remove-confirm-${extension.id}`}
              className={buttonVariants({ variant: "destructive" })}
              disabled={blocked}
              onClick={() => void onRemove(extension)}
            >
              {t("Remove from all")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
