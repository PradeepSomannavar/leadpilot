import { createHash } from "node:crypto";

import { ExtensionError, type ExtensionErrorCode } from "./errors";
import {
  checkCompatibility,
  temConfiguracaoDeCard,
  parseManifest,
  type CatalogEntry,
  type ExtensionConfiguration,
  type ExtensionManifest,
} from "./manifest";
import type { InstalledExtensionView, PreviousVersionView } from "./view";

export const MOTIVO_API_INCOMPATIVEL =
  "This extension isn't compatible with the API available in this installation.";
export const MOTIVO_PACOTE_ILEGIVEL =
  "The saved package couldn't be verified by this version of the CRM.";

type StoredArtifact = { sha256: string; byte_length: number; document: string };
type ReadResult =
  | { ok: true; manifest: ExtensionManifest }
  | { ok: false; code: "extension_storage_failed" | ExtensionErrorCode };


export function lerManifestoAdmitido(artifactLocal: StoredArtifact): ReadResult {
  const bytes = new TextEncoder().encode(artifactLocal.document);
  if (
    bytes.byteLength !== artifactLocal.byte_length ||
    createHash("sha256").update(bytes).digest("hex") !== artifactLocal.sha256
  ) {
    return { ok: false, code: "extension_storage_failed" };
  }
  try {
    return { ok: true, manifest: parseManifest(bytes) };
  } catch (error) {
    if (error instanceof ExtensionError) return { ok: false, code: error.code };
    throw error;
  }
}


export function montarAnterior(
  artifactLocal2: (StoredArtifact & { manifest: unknown }) | undefined,
  identity: { publisher: string; name: string },
  inputs: readonly CatalogEntry[],
): PreviousVersionView {
  const recorded = artifactLocal2?.manifest as { version?: unknown } | null | undefined;
  const version = typeof recorded?.version === "string" ? recorded.version : "";
  const read = artifactLocal2 ? lerManifestoAdmitido(artifactLocal2) : null;
  const compatibilityLocal = read?.ok ? checkCompatibility(read.manifest) : null;
  return {
    version,
    compatible: compatibilityLocal?.compatible ?? false,
    compatibility_reason: !compatibilityLocal
      ? MOTIVO_PACOTE_ILEGIVEL
      : compatibilityLocal.compatible
        ? null
        : MOTIVO_API_INCOMPATIVEL,
    in_catalog:
      !!artifactLocal2 &&
      inputs.some(
        (input) =>
          input.publisher === identity.publisher &&
          input.name === identity.name &&
          input.version === version &&
          input.sha256 === artifactLocal2.sha256,
      ),
  };
}


export function montarInstalada({
  item,
  artifact,
  catalog,
  binding,
  previous = null,
  activeOrganizations = null,
}: {
  item: {
    id: string;
    catalog_id: string;
    publisher: string;
    name: string;
    version: string;
    revision: number;
    removed_at: string | null;
  };
  artifact: StoredArtifact | undefined;
  catalog: { origin: string } | undefined;
  binding:
    | {
        enabled: boolean;
        revision: number;
        configuration: ExtensionConfiguration;
        deactivated_by_removal_at: string | null;
      }
    | undefined;
  previous?: PreviousVersionView | null;
  activeOrganizations?: number | null;
}): InstalledExtensionView {
  const readLocal = artifact && catalog ? lerManifestoAdmitido(artifact) : null;
  const common = {
    id: item.id,
    catalog_id: item.catalog_id,
    origin: catalog?.origin ?? "",
    publisher: item.publisher,
    name: item.name,
    version: item.version,
    // O contrato v1 só admite esta permissão, na admissão do catálogo e no parser.
    permissions: ["navigation.tasks"] as ExtensionManifest["permissions"],
    enabled: binding?.enabled ?? false,
    revision: binding?.revision ?? 0,
    installation_revision: item.revision,

    previous: item.removed_at ? null : previous,
    active_organizations: activeOrganizations,
    removed_at: item.removed_at,
    deactivated_by_removal_at: binding?.deactivated_by_removal_at ?? null,
  };
  if (!readLocal?.ok) {
    const identityLocal = `${item.publisher}/${item.name}`;
    return {
      ...common,
      display: {
        title: { "pt-BR": identityLocal },
        summary: { "pt-BR": `${identityLocal}@${item.version}` },
        category: "productivity",
        icon: "BookOpen",
      },
      configuration: binding?.configuration ?? { density: "comfortable", show_description: true },


      theme_palette: null,
      compatible: false,
      compatibility_reason: MOTIVO_PACOTE_ILEGIVEL,
    };
  }
  const compatibility = checkCompatibility(readLocal.manifest);
  return {
    ...common,
    display: readLocal.manifest.display,
    permissions: readLocal.manifest.permissions,


    configuration:
      binding?.configuration ??
      (temConfiguracaoDeCard(readLocal.manifest.configuration)
        ? readLocal.manifest.configuration
        : { density: "comfortable", show_description: true }),


    theme_palette: readLocal.manifest.contributions.theme?.palette ?? null,
    compatible: compatibility.compatible,
    compatibility_reason: compatibility.compatible ? null : MOTIVO_API_INCOMPATIVEL,
  };
}
