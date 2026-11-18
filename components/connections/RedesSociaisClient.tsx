"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import { apiClient } from "@/lib/api/client";
import { canalDesativado } from "@/lib/channels/desativado";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { RenomearConexao } from "./RenomearConexao";

type Account = {
  id: string;
  platform: string;
  username: string;
  active: boolean;
  inbox_supported: boolean;
  channel: {
    id: string;
    status: string;
    display_name: string | null;
    metadata?: Record<string, unknown> | null;
  } | null;
};
/**
 * O nome que alguém DIGITOU em Renomear, ou nada. A conexão nasce com
 * `${rede} · ${usuario}` (lib/channels/social/store.ts), e esse nome de nascença
 * não vira título: os cartões que ninguém renomeou seguem mostrando o usuário.
 */
function nomeInterno(account: Account): string | null {
  const rotulo = account.channel?.display_name;
  return rotulo && rotulo !== `${account.platform} · ${account.username}` ? rotulo : null;
}

type Orphaned = {
  channel_id: string;
  account_id: string;
  display_name: string | null;
  status: string;
};
type State = {
  label: string;
  configured: boolean;
  networks: { id: string; label: string; inbox: boolean }[];
  accounts: Account[];
  orphaned_channels: Orphaned[];
};
export function RedesSociaisClient() {
  const t = useT();
  const params = useSearchParams();
  const query = useQuery({
    queryKey: ["social-connections"],
    queryFn: async () => (await apiClient.get<{ data: State }>("/api/v1/channels/social")).data,
  });
  const state = query.data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const [profile, setProfile] = useState("");
  const [platform, setPlatform] = useState("instagram");
  const [editing, setEditing] = useState(false);
  const [health, setHealth] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<{ account: Account; removeAccount: boolean } | null>(
    null,
  );
  const [excluding, setExcluding] = useState<Orphaned | null>(null);
  const [confirmandoDesvincular, setConfirmandoDesvincular] = useState(false);
  const load = () => query.refetch();
  async function togglePausado(account: Account) {
    if (!account.channel) return;
    const desligar = !canalDesativado(account.channel.metadata);
    setBusy(account.id);
    setError(null);
    try {
      await apiClient.patch(`/api/v1/channel-sessions/${account.channel.id}/disabled`, {
        disabled: desligar,
      });
      toast.success(t(desligar ? "Channel paused." : "Channel resumed."));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't change the channel's state.");
    } finally {
      setBusy(null);
    }
  }
  async function excluirOrfao(orfao: Orphaned) {
    setBusy(orfao.channel_id);
    setError(null);
    try {
      // A ação disconnect, não o DELETE de channel-sessions: só ela apaga a
      // assinatura de webhook no provedor (pelo id ou pela URL, #2412). A
      // assinatura é por chave, então sobreviveria à linha e entregaria num 404.
      await apiClient.post("/api/v1/channels/social", {
        action: "disconnect",
        account_id: orfao.account_id,
        remove_account: false,
      });
      toast.success(t("Channel deleted. The list refreshes without the orphaned row."));
      setExcluding(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível excluir o canal.");
    } finally {
      setBusy(null);
    }
  }
  async function desvincularPerfil() {
    setBusy("unlink");
    setError(null);
    try {
      await apiClient.post("/api/v1/channels/social", { action: "unlink" });
      toast.success(t("Profile unlinked. You can link another profile."));
      setConfirmandoDesvincular(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível desvincular o perfil.");
    } finally {
      setBusy(null);
    }
  }
  async function perform(id: string, body: Record<string, unknown>) {
    setBusy(id);
    setError(null);
    try {
      const result = await apiClient.post<{ data: Record<string, unknown> }>(
        "/api/v1/channels/social",
        body,
      );
      if (body.action === "profiles") {
        const found = result.data.profiles as { id: string; name: string }[];
        setProfiles(found);
        setProfile(found[0]?.id ?? "");
      } else if (body.action === "authorize") {
        window.location.assign(result.data.auth_url as string);
      } else if (body.action === "health") {
        setHealth((current) => ({
          ...current,
          [id]:
            result.data.status === "healthy"
              ? "Conexão verificada"
              : "A conexão precisa de atenção",
        }));
      } else if (body.action === "resync") {
        toast.success(
          t(
            result.data.resynced
              ? "Webhook resynced with the current address."
              : "The webhook already pointed to this address.",
          ),
        );
        await load();
      } else if (body.action === "disconnect") {
        toast.success(
          t(body.remove_account ? "Account disconnected." : "Account removed from support."),
        );
        await load();
      } else {
        setKey("");
        setEditing(false);
        toast.success(t("Configuration saved."));
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível concluir a conexão.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("Social media")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Connect your accounts and receive messages in support.")} {state?.label}
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={!!busy}>
          {t("Refresh")}
        </Button>
      </div>
      {params.get("error") && (
        <p role="alert" className="rounded-md border p-3 text-sm">
          {t(
            "The authorization wasn't completed. Try connecting again and accept the required permissions.",
          )}
        </p>
      )}
      {params.get("connected") && (
        <p role="status" className="rounded-md border p-3 text-sm">
          {t(
            "Authorization completed. Check the account in the list and turn on support, when available.",
          )}
        </p>
      )}
      {(error || query.error) && (
        <p
          role="alert"
          className="rounded-md border border-destructive p-3 text-sm text-destructive"
        >
          {t(error ?? query.error?.message ?? "Couldn't load social media.")}
        </p>
      )}
      {!state && !error && <p role="status">{t("Loading…")}</p>}
      {(error || query.error) && (
        <Button variant="outline" onClick={() => setEditing(true)}>
          {t("Reconfigure integration")}
        </Button>
      )}
      {((state && !state.configured) || editing) && (
        <Card className="space-y-4 p-4">
          <h3 className="font-semibold">{t("Link the provider")}</h3>
          <div className="space-y-2">
            <Label htmlFor="social-api-key">{t("API key")}</Label>
            <Input
              id="social-api-key"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setProfiles([]);
              }}
            />
            <p className="text-xs text-muted-foreground">
              {t("The key is encrypted on the server and won't be shown again.")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "Saving updates the key on every channel in this profile, including archived ones.",
              )}
            </p>
          </div>
          <Button
            disabled={!!busy || key.trim().length < 8}
            onClick={() => void perform("profiles", { action: "profiles", api_key: key.trim() })}
          >
            {t("Search profiles")}
          </Button>
          {profiles.length > 0 && (
            <>
              <div className="space-y-2">
                <Label htmlFor="social-profile">{t("Company profile")}</Label>
                <select
                  id="social-profile"
                  className="w-full rounded-md border bg-background p-2"
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                disabled={!!busy || !profile}
                onClick={() =>
                  void perform("configure", {
                    action: "configure",
                    api_key: key.trim(),
                    profile_id: profile,
                  })
                }
              >
                {t("Save connection")}
              </Button>
            </>
          )}
        </Card>
      )}
      {state?.configured && (
        <>
          <Card className="flex flex-wrap items-end gap-3 p-4">
            <div className="min-w-48 flex-1 space-y-2">
              <Label htmlFor="social-network">{t("Connect a network")}</Label>
              <select
                id="social-network"
                className="w-full rounded-md border bg-background p-2"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
              >
                {state.networks.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            </div>
            <Button
              disabled={!!busy}
              onClick={() => void perform("authorize", { action: "authorize", platform })}
            >
              {busy === "authorize" ? t("Opening…") : t("Authorize account")}
            </Button>
            <p className="w-full text-xs text-muted-foreground">
              {t(
                "You authorize directly on the network and return to the CRM. Each profile supports one account per network; use the same account when reconnecting.",
              )}
            </p>
          </Card>
          <div className="grid gap-4 xl:grid-cols-2">
            {state.accounts.map((account) => (
              <Card key={account.id} className="flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      {state.networks.find((n) => n.id === account.platform)?.label ??
                        account.platform}
                    </p>
                    <h3 className="font-semibold">{nomeInterno(account) || account.username}</h3>
                    {nomeInterno(account) && nomeInterno(account) !== account.username && (
                      <p className="text-xs text-muted-foreground">{account.username}</p>
                    )}
                  </div>
                  <Badge variant={account.active ? "secondary" : "outline"}>
                    {account.active ? t("Linked") : t("Reconnect")}
                  </Badge>
                  {account.channel && canalDesativado(account.channel.metadata) && (
                    <Badge variant="neutral">{t("Paused")}</Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {account.channel && (
                    <RenomearConexao
                      channelId={account.channel.id}
                      currentName={account.channel.display_name}
                      onSaved={load}
                    />
                  )}
                  <Button
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      void perform(account.id, { action: "health", account_id: account.id })
                    }
                  >
                    {t("Check connection")}
                  </Button>
                  {account.channel && (
                    <Button
                      variant="outline"
                      disabled={!!busy}
                      onClick={() => void togglePausado(account)}
                    >
                      {canalDesativado(account.channel.metadata) ? t("Resume") : t("Pause")}
                    </Button>
                  )}
                  {account.inbox_supported &&
                    (!account.channel || account.channel.status !== "WORKING") && (
                      <Button
                        disabled={!!busy || !account.active}
                        onClick={() =>
                          void perform(account.id, { action: "inbox", account_id: account.id })
                        }
                      >
                        {t("Receive in support")}
                      </Button>
                    )}
                  {account.channel && (
                    <Button asChild variant="outline">
                      <Link href="/app/inbox">{t("Open conversation")}</Link>
                    </Button>
                  )}
                  {account.channel && (
                    <Button
                      variant="outline"
                      disabled={!!busy}
                      onClick={() =>
                        void perform(account.id, { action: "resync", account_id: account.id })
                      }
                    >
                      {t("Resync webhook")}
                    </Button>
                  )}
                  {account.channel && (
                    <Button
                      variant="outline"
                      disabled={!!busy}
                      onClick={() => setRemoving({ account, removeAccount: false })}
                    >
                      {t("Remove from support")}
                    </Button>
                  )}
                  <Button
                    variant="destructive"
                    disabled={!!busy}
                    onClick={() => setRemoving({ account, removeAccount: true })}
                  >
                    {t("Disconnect account")}
                  </Button>
                </div>
                {health[account.id] && (
                  <p role="status" className="text-sm">
                    {t(health[account.id] ?? "")}
                  </p>
                )}
                {account.channel ? (
                  <>
                    <p className="text-sm">
                      {account.channel.status === "WORKING"
                        ? t("Receiving configured. New messages arrive in the inbox.")
                        : t(
                            "Receiving needs attention. Check the connection before responding.",
                          )}
                    </p>
                    <ChannelAiAccess channelId={account.channel.id} phoneTesting={false} />
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {account.inbox_supported
                      ? t(
                          "Turn on to receive new conversations. AI starts paused to avoid duplicate replies with other automations.",
                        )
                      : t(
                          "Account available on the provider. Message support for this network isn't integrated into the CRM yet.",
                        )}
                  </p>
                )}
              </Card>
            ))}
          </div>
          {state.accounts.length === 0 && (
            <p>{t("No account connected in this profile. Authorize a network to get started.")}</p>
          )}
          {(state.orphaned_channels ?? []).length > 0 && (
            <Card className="space-y-3 border-destructive p-4">
              <h3 className="font-semibold">{t("Channels without an account in the profile")}</h3>
              <p className="text-sm text-muted-foreground">
                {t(
                  "These connections point to accounts that left the profile at the provider (for example, an account removed and recreated there). Delete the orphaned row to close the alert.",
                )}
              </p>
              {(state.orphaned_channels ?? []).map((orfao) => (
                <div
                  key={orfao.channel_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                >
                  <div>
                    <p className="font-medium">{orfao.display_name ?? orfao.account_id}</p>
                    <p className="text-xs text-muted-foreground">{orfao.status}</p>
                  </div>
                  <Button
                    variant="destructive"
                    disabled={!!busy}
                    onClick={() => setExcluding(orfao)}
                  >
                    {t("Delete")}
                  </Button>
                </div>
              ))}
            </Card>
          )}
          <AlertDialog open={!!excluding} onOpenChange={(open) => !open && setExcluding(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("Delete the orphaned channel?")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(
                    "The row leaves the list and its alerts are closed. Conversations already received stay in the CRM.",
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => excluding && void excluirOrfao(excluding)}>
                  {t("Delete channel")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <div className="flex flex-wrap gap-2 self-start">
            <Button variant="ghost" onClick={() => setEditing(!editing)}>
              {t("Change credential")}
            </Button>
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => setConfirmandoDesvincular(true)}
            >
              {t("Unlink profile")}
            </Button>
          </div>
          <AlertDialog open={confirmandoDesvincular} onOpenChange={(open) => !open && setConfirmandoDesvincular(false)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("Unlink the profile?")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(
                    "The profile leaves the CRM. It only works with no active social channels: archive or delete the channels first. You can link another profile afterwards.",
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => void desvincularPerfil()}>
                  {t("Unlink")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {removing?.removeAccount
                    ? t("Disconnect this account?")
                    : t("Remove from support?")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {removing?.removeAccount
                    ? t(
                        "Messages stop arriving and the account is removed from the provider. To use it again, you will need to authorize the account again. Conversations already received stay in the CRM.",
                      )
                    : t(
                        "Messages from this account stop arriving in support. The account stays linked and can receive again later. Conversations already received stay in the CRM.",
                      )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    removing &&
                    void perform(removing.account.id, {
                      action: "disconnect",
                      account_id: removing.account.id,
                      remove_account: removing.removeAccount,
                    })
                  }
                >
                  {removing?.removeAccount ? t("Disconnect") : t("Remove")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
}
