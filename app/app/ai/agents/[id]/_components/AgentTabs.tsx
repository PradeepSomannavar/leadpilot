"use client";
/** Agent detail tabs. Wave 12 (S-13.12) adds Test, Runs and History. */
import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";
import { AgentForm, type ChannelSessionLite } from "./AgentForm";
import type { CoverageByPipeline } from "./FunisDoAgente";
import type { CollectionMaterial } from "./BasesDoAgente";
import type { AvailableSkill } from "@/lib/ai/skills/skills-do-agente";
import type { PipelineResponseItem } from "@/hooks/pipelines/usePipelines";
import { TestPanel } from "./TestPanel";
import { RunsTable } from "./RunsTable";
import { CapabilityUsage } from "./UsoDasCapacidades";
import { VersionHistory } from "./VersionHistory";
import { ProposalsPanel } from "./ProposalsPanel";
import type { AgentRow } from "@/hooks/ai/useAgent";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";
import type { CredentialRow } from "@/hooks/ai/useCredentials";

interface Props {
/** Organization pipelines, for setting the agent's scope (spec 17 step 3). */
  funis?: PipelineResponseItem[];
  cobertura?: CoverageByPipeline;
/** The organization's knowledge base, for the "what it consults" section (0181). */
  materiais?: CollectionMaterial[];
/** The organization's skills, for the "which skills it uses" section (9107). */
  skills?: AvailableSkill[];
  agent: AgentRow;
  draft: AgentVersionRow | null;
  published: AgentVersionRow | null;
/** What hydrates the form — see `lib/ai/agents/versoes-da-tela.ts`. */
  base?: AgentVersionRow | null;
/** Draft older than the published version: exists, but cannot be opened or published. */
  draftObsoleto?: AgentVersionRow | null;
  versions: AgentVersionRow[];
  credentials: CredentialRow[];
/** Providers whose key came with the installation — see `AgentForm`. */
  provedoresDaInstalacao?: string[];
/** Providers offered by the installation — see `AgentForm`. */
  provedoresOferecidos?: readonly string[];
  channelSessions: ChannelSessionLite[];
  routerMembership?: { routerId: string; routerName: string; channelSessionId: string; channelStatus: string | null } | null;
  readOnly?: boolean;
  organizationTimezone?: string;
/** Optional `mcp_por_agente` module enabled — see `AgentForm`. */
  mcpPorAgente?: boolean;
}

export function AgentTabs(props: Props) {
  const t = useT();
  const [tab, setTab] = React.useState<
    "configuration" | "test" | "capacidades" | "runs" | "history" | "proposals"
  >("configuration");
  const hasVersion = !!(props.draft || props.published);

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as typeof tab)}
      className="flex flex-col gap-4"
    >
      <TabsList>
        <TabsTrigger value="configuration">{t("Configuration")}</TabsTrigger>
        <TabsTrigger value="test" disabled={!hasVersion}>
          {t("Test")}
        </TabsTrigger>
        <TabsTrigger value="capacidades">{t("Capabilities")}</TabsTrigger>
        <TabsTrigger value="runs">{t("Runs")}</TabsTrigger>
        <TabsTrigger value="history">{t("History")}</TabsTrigger>
        <TabsTrigger value="proposals">{t("Proposals")}</TabsTrigger>
      </TabsList>

      <TabsContent value="configuration" className="m-0">
        <AgentForm
          mode="edit"
          agent={props.agent}
          draft={props.draft}
          published={props.published}
          base={props.base}
          draftObsoleto={props.draftObsoleto}
          credentials={props.credentials}
          provedoresDaInstalacao={props.provedoresDaInstalacao}
          provedoresOferecidos={props.provedoresOferecidos}
          channelSessions={props.channelSessions}
          funis={props.funis}
          cobertura={props.cobertura}
          materiais={props.materiais}
          skills={props.skills}
          routerMembership={props.routerMembership}
          readOnly={props.readOnly}
          organizationTimezone={props.organizationTimezone}
          mcpPorAgente={props.mcpPorAgente}
        />
      </TabsContent>

      <TabsContent value="test" className="m-0">
        <TestPanel
          agent={props.agent}
          draft={props.draft}
          published={props.published}
          readOnly={props.readOnly}
          channelSessions={props.channelSessions}
        />
      </TabsContent>

      <TabsContent value="capacidades" className="m-0">
        <CapabilityUsage agentId={props.agent.id} active={tab === "capacidades"} />
      </TabsContent>

      <TabsContent value="runs" className="m-0">
        <RunsTable agentId={props.agent.id} active={tab === "runs"} />
      </TabsContent>

      <TabsContent value="proposals" className="m-0">
        <ProposalsPanel
          agentId={props.agent.id}
          active={tab === "proposals"}
          readOnly={props.readOnly}
        />
      </TabsContent>

      <TabsContent value="history" className="m-0">
        <VersionHistory
          agentId={props.agent.id}
          versions={props.versions}
          readOnly={props.readOnly}
        />
      </TabsContent>
    </Tabs>
  );
}
