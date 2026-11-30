"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { Plus, DownloadSimple, MagnifyingGlass, UploadSimple, UsersThree, ArrowsClockwise } from "@/lib/ui/icons";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useBulkContacts, type AcaoEmLoteDeContatos } from "@/hooks/contacts/useBulkContacts";
import { useSelecaoEmLote } from "@/hooks/contacts/useSelecaoEmLote";
import { ContactsTable } from "@/components/contacts/ContactsTable";
import { BarraDeContatosEmLote } from "@/components/contacts/BarraDeContatosEmLote";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { ImportContactsDialog } from "@/components/contacts/ImportContactsDialog";
import { SyncPhoneContactsDialog } from "@/components/contacts/SyncPhoneContactsDialog";
import { TAG_DE_CLIENTE } from "@/lib/contacts/cliente";
import { queryDaExportacao, type FormatoDeExport } from "@/lib/contacts/exportar";
import { roleAtLeast } from "@/lib/auth/types";
import { ORIGEM_AGENDA_DO_CELULAR } from "@/lib/leads/origem-do-contato";
import { type ModoDeEtiqueta } from "@/lib/inbox/marcador-da-conversa";
import { useActiveOrg, usePermission } from "@/hooks/auth/AuthProvider";
import { MergeDialog } from "@/components/contacts/MergeDialog";
import { EmptyContacts } from "@/components/empty";
import type { ContactOrderBy } from "@/lib/schemas/contacts";

const SOURCE_OPTIONS = [
  { value: undefined, label: "All sources" },
  { value: "manual", label: "Manual" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "site", label: "Website (landing page)" },
  { value: "nuvemshop", label: "Nuvemshop" },
  { value: "import_csv", label: "Imported (CSV)" },
  { value: ORIGEM_AGENDA_DO_CELULAR, label: "Phone contacts" },
  // The two values ad attribution writes to `contacts.source`
  // (`PlataformaDeAnuncio` in lib/leads/atribuicao-de-anuncio.ts).
  { value: "meta_ads", label: "Meta ad" },
  { value: "google_ads", label: "Google ad" },
];

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function ContactsListClient() {
  const t = useT();
  const activeOrg = useActiveOrg();
  const customerRuleEnabled = activeOrg?.cliente_pela_agenda === true;
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  // MULTIPLE tags with AND/OR (#1274). State is the LIST, and one tag is
  // a one-item list — making "nenhuma escolha" and "vip escolhida" go through …
  const [tags, setTags] = useState<string[]>([]);
  const [tagMode, setTagMode] = useState<ModoDeEtiqueta | undefined>(undefined);
  const [source, setSource] = useState<string | undefined>(undefined);
  // Personal only (spec 21, stage 15 — "Pessoais" filter): enabled lists ONLY
  // personal contacts (`?pessoais=true`, stage 13); disabled is the excluding default.
  const [personalOnly, setPersonalOnly] = useState(false);
  const [orderBy, setOrderBy] = useState<ContactOrderBy>("last_activity_at");
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("desc");
  const [limit, setLimit] = useState<number>(25);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const filters = useMemo(
    () => ({
      search,
      tag: tags.length > 0 ? tags : undefined,
      tagMode,
      source,
      pessoais: personalOnly || undefined,
      order_by: orderBy,
      order_dir: orderDir,
      limit,
    }),
    [search, tags, tagMode, source, personalOnly, orderBy, orderDir, limit],
  );
  const q = useContactList(filters);

  // BULK (#2484, slice F3): contact multiselection and action bar.
  const canBulkAct = usePermission("contact.update");
  const canChangeOwner = usePermission("contact.carteira");
  const selection = useSelecaoEmLote();
  const bulk = useBulkContacts();

  const runBulk = useCallback(
    (args: AcaoEmLoteDeContatos) => {
      const ids = Array.from(selection.selecionados);
      if (ids.length === 0) return;
      bulk.mutate(
        { ids, ...args },
        {
          // Clear the selection after the bulk operation, whatever happens:
          onSuccess: () => selection.limpar(),
        },
      );
    },
    [bulk, selection],
  );

  const allContacts = useMemo(
    () => q.data?.pages.flatMap((p) => p.data) ?? [],
    [q.data],
  );

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of allContacts) for (const tag of c.tags) set.add(tag);
    // Include `cliente` even if no contact on the loaded page has it —
    // WITH THE RULE ENABLED.
    if (customerRuleEnabled) set.add(TAG_DE_CLIENTE);
    return Array.from(set).sort();
  }, [allContacts, customerRuleEnabled]);

  const handleSort = useCallback(
    (column: ContactOrderBy) => {
      if (column === orderBy) {
        setOrderDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setOrderBy(column);
        setOrderDir(column === "display_name" ? "asc" : "desc");
      }
    },
    [orderBy],
  );

  // The SAME gate as the route (`requireRole("manager")`): a button only returning
  // 403 is a trap — read-only users do not even see the entry point.
  const canExport = roleAtLeast(activeOrg?.role, "manager");

  /**
   * Export means exporting WHAT THE SCREEN SHOWS: the same list filters
   * travel in the query (search, AND/OR tags, source, personal), without `cursor` …
   */
  const exportContacts = useCallback(
    (format: FormatoDeExport) => {
      const qs = queryDaExportacao(format, {
        search,
        tags,
        tagMode,
        source,
        pessoais: personalOnly,
        order_by: orderBy,
        order_dir: orderDir,
      });
      // `Content-Disposition: attachment` makes the browser download the response,
      // not navigate — the same action as "Exportar CSV" on the audit screen.
      window.location.href = `/api/v1/contacts/export?${qs}`;
    },
    [search, tags, tagMode, source, personalOnly, orderBy, orderDir],
  );

  return (
    <div className="space-y-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Contacts")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Customer 360 — search, filter, and manage contacts.")}
          </p>
        </div>
        {/*
          Structure follows main ("Importar CSV" from PR #313). Buttons
          WRAP instead of overflowing: Button's `whitespace-nowrap`
          prevents labels from shrinking, and without `flex-wrap` the row
          overflowed at 390px (measured: "Novo contato" at 446–585). The `shrink-0`
          from PR #267 was removed for another reason: with a row header (sm+), it
          squeezed the title to width 0. Header `flex-wrap` does the same
          one level up: when title and buttons cannot fit side by side, the
          buttons wrap and the title is not squeezed. Where they fit
          (1280px), nothing changes.
        */}
        <div className="flex flex-wrap items-center gap-2">
          {/*
            The duplicates entry point belongs HERE, on the existing screen, not
            in a new menu item: users discover duplicate contacts
            by looking at the list, and the sidebar need not grow for
            an occasional task.
          */}
          <Button variant="outline" onClick={() => setDuplicatesOpen(true)}>
            <UsersThree size={16} weight="bold" aria-hidden />
            <span>{t("Duplicates")}</span>
          </Button>
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <UploadSimple size={16} weight="bold" aria-hidden />
            <span>{t("Import CSV")}</span>
          </Button>
          {/*
            This side of the same action (#2736): the team's existing contacts
            live in the paired phone's address book and never pass through CSV.
            Deliberately beside "Importar CSV" — both bring contacts
            from outside, and placing them in different corners would make each
            seem like a capability the other lacks.
          */}
          <Button variant="outline" onClick={() => setSyncOpen(true)}>
            <ArrowsClockwise size={16} weight="bold" aria-hidden />
            <span>{t("Sync contacts")}</span>
          </Button>
          {/*
            The RETURN path for the same data: importing without exporting left the CRM
            with only one exit (SSH + psql), and phones do not import CSV — they import
            vCard. Both formats share a menu because they are two different files
            for two different destinations, and one button per format
            would double the header width on a 390px screen.
          */}
          {canExport && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <DownloadSimple size={16} weight="bold" aria-hidden />
                  <span>{t("Export")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => exportContacts("csv")}>
                  {t("Export CSV")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportContacts("vcf")}>
                  {t("Export vCard")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button onClick={() => setCreateOpen(true)}>
            <Plus size={16} weight="bold" aria-hidden />
            <span>{t("New contact")}</span>
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2">
        <div className="relative w-full sm:w-72">
          <MagnifyingGlass
            size={16}
            className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            placeholder={t("Search by name, email, or phone…")}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="h-9 w-full pl-8"
          />
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={tagOptions.length === 0}>
              {tags[0] ? <PontoDaEtiqueta tag={tags[0]} className="mr-2" /> : null}
              {/* Summary, not the full list: the trigger matches the adjacent
                  source filter's width. One tag shows its name; two show the
                  first and a count of the rest. */}
              {tags.length === 0
                ? `${t("Tag")}: ${t("all")}`
                : tags.length === 1
                  ? `${t("Tag")}: ${tags[0]}`
                  : `${t("Tag")}: ${tags[0]} +${tags.length - 1}`}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{t("Tag")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                setTags([]);
                setTagMode(undefined);
              }}
            >
              {t("All")}
            </DropdownMenuItem>
            {/* AND/OR appears only with TWO tags: with one, the parameter does not
                change the result, and a control that changes nothing is worse than
                none. */}
            {tags.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                  value={tagMode === "ou" ? "ou" : "e"}
                  onValueChange={(mode) => setTagMode(mode === "ou" ? "ou" : undefined)}
                >
                  <DropdownMenuRadioItem value="e">{t("All (AND)")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="ou">{t("Any (OR)")}</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </>
            )}
            <DropdownMenuSeparator />
            {/* `DropdownMenuCheckboxItem` selects WITHOUT closing the menu — and
                `onSelect` with `preventDefault` ensures this behavior, because
                checkbox items close by default. Otherwise, choosing a second
                tag would require reopening the menu. */}
            {tagOptions.map((tagOption) => (
              <DropdownMenuCheckboxItem
                key={tagOption}
                checked={tags.includes(tagOption)}
                onCheckedChange={() => {
                  const selected = tags.includes(tagOption);
                  const nextTags = selected
                    ? tags.filter((et) => et !== tagOption)
                    : [...tags, tagOption];
                  setTags(nextTags);
                  // The mode matters only with TWO: with one, it does not change
                  // the result, and `&modo=ou` in the URL would be noise.
                  setTagMode(nextTags.length > 1 ? tagMode : undefined);
                }}
                onSelect={(e) => e.preventDefault()}
              >
                <PontoDaEtiqueta tag={tagOption} className="mr-2" />
                {tagOption}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              {t(SOURCE_OPTIONS.find((s) => s.value === source)?.label ?? "Source")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {SOURCE_OPTIONS.map((s) => (
              <DropdownMenuItem key={s.label} onClick={() => setSource(s.value)}>
                {t(s.label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Personal only: finds contacts removed from operations — and enables
            mentally grouped deselection (open each record and deselect individually). The
            `data-testid` is part of the spec's e2e contract. */}
        <Button
          variant={personalOnly ? "default" : "outline"}
          size="sm"
          data-testid="filtro-pessoais"
          aria-pressed={personalOnly}
          onClick={() => setPersonalOnly((v) => !v)}
        >
          {t("Personal")}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              {limit} {t("per page")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{t("Items per page")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {PAGE_SIZE_OPTIONS.map((n) => (
              <DropdownMenuItem key={n} onClick={() => setLimit(n)}>
                {n}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {(search || tags.length > 0 || source || personalOnly) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchInput("");
              setSearch("");
              setTags([]);
              setTagMode(undefined);
              setSource(undefined);
              setPersonalOnly(false);
            }}
          >
            {t("Clear filters")}
          </Button>
        )}
      </div>

      {canBulkAct && (
        <BarraDeContatosEmLote
          quantidade={selection.quantidade}
          pendente={bulk.isPending}
          onAdicionarEtiqueta={(tag) => runBulk({ action: "tag", op: "add", tag })}
          onRemoverEtiqueta={(tag) => runBulk({ action: "tag", op: "remove", tag })}
          onMudarResponsavel={
            canChangeOwner
              ? (ownerUserId) =>
                  runBulk({ action: "carteira", dono_user_id: ownerUserId, origem: "manual" })
              : undefined
          }
          onPreencherCampo={(key, value) => runBulk({ action: "custom-field", chave: key, valor: value })}
          onLimpar={selection.limpar}
        />
      )}

      {q.isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : q.isError ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Error loading contacts.")}</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => q.refetch()}
          >
            {t("Try again")}
          </Button>
        </Card>
      ) : allContacts.length === 0 ? (
        <Card className="p-2">
          <EmptyContacts />
        </Card>
      ) : (
        <>
          {/* Below `md`, the table becomes cards and the header disappears with its
              "selecionar todas" checkbox: this button is the replacement entry point. */}
          {canBulkAct && (
            <Button
              size="sm"
              variant="outline"
              className="md:hidden"
              onClick={() => selection.selecionarTodos(allContacts.map((c) => c.id))}
            >
              {t("Select all visible contacts")}
            </Button>
          )}
          <Card className="overflow-hidden">
            <ContactsTable
              contacts={allContacts}
              orderBy={orderBy}
              orderDir={orderDir}
              onSort={handleSort}
              // Without `contact.update` there is no bar, so checkboxes would be a
              // control that selects without leading to anything:
              selecionados={canBulkAct ? selection.selecionados : undefined}
              onAlternarSelecao={canBulkAct ? selection.alternar : undefined}
              onSelecionarTodosVisiveis={
                canBulkAct
                  ? () => selection.selecionarTodos(allContacts.map((c) => c.id))
                  : undefined
              }
            />
          </Card>
          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {allContacts.length} {allContacts.length === 1 ? t("contact") : t("contacts")}
              {q.hasNextPage ? ` ${t("loaded — more results available")}` : ""}
            </p>
            {q.hasNextPage && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => q.fetchNextPage()}
                disabled={q.isFetchingNextPage}
              >
                {q.isFetchingNextPage ? t("Loading…") : t("Load more")}
              </Button>
            )}
          </div>
        </>
      )}

      <NewContactDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />
      <SyncPhoneContactsDialog open={syncOpen} onOpenChange={setSyncOpen} />
      <MergeDialog open={duplicatesOpen} onOpenChange={setDuplicatesOpen} />
    </div>
  );
}
