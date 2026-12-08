
import type { CatalogEntry, ExtensionConfiguration, ExtensionManifest } from "./manifest";
import type { ThemePalette } from "./tema";
import type { ExtensionOperationKind, ExtensionOperationStatus } from "./vocabulario";

export interface ExtensionOperationView {
  id: string;
  organization_id: string | null;

  actor_id: string | null;
  kind: ExtensionOperationKind;
  status: ExtensionOperationStatus;
  catalog_id: string | null;
  installation_id: string | null;
  publisher: string | null;
  name: string | null;
  version: string | null;
  error_code: string | null;
  error_message: string | null;

  from_revision: number | null;
  from_version: string | null;
  to_version: string | null;

  organizations_affected: number | null;
  created_at: string;
  updated_at: string;
}


export interface PreviousVersionView {
  version: string;
  compatible: boolean;
  compatibility_reason: string | null;
  /** A revisão admitida do catálogo ainda lista estes bytes. Informação, não recusa. */
  in_catalog: boolean;
}

export interface InstalledExtensionView {
  id: string;
  catalog_id: string;
  origin: string;
  publisher: string;
  name: string;
  version: string;
  display: ExtensionManifest["display"];
  permissions: ExtensionManifest["permissions"];
  enabled: boolean;

  revision: number;
  configuration: ExtensionConfiguration;

  theme_palette: ThemePalette | null;
  compatible: boolean;
  compatibility_reason: string | null;

  installation_revision: number;
  previous: PreviousVersionView | null;

  active_organizations: number | null;

  removed_at: string | null;

  deactivated_by_removal_at: string | null;
}

export interface RemovedInstallationView {
  id: string;
  catalog_id: string;
  publisher: string;
  name: string;
  version: string;
  revision: number;
  removed_at: string;

  awaiting_reactivation: number;
}

export interface ExtensionListView {
  organization_id: string;
  can_manage: boolean;
  can_install: boolean;
  catalogs: Array<{
    id: string;
    origin: string;
    revision: number;
    admitted_at: string;
    entries: CatalogEntry[];
  }>;
  installations: InstalledExtensionView[];

  removed_installations: RemovedInstallationView[];
  operations: ExtensionOperationView[];
}

export interface ExtensionGuideView {
  organization_id: string;
  installation_id: string;
  version: string;
  manifest: ExtensionManifest;
  configuration: ExtensionConfiguration;
  revision: number;
}
