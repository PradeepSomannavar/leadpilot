"use client";

import type { NodeProps } from "@xyflow/react";

import type { RFNode } from "@/lib/followup/graph-mappers";
import { useT } from "@/hooks/i18n/useT";
import { NODE_VISUALS, describeNodeConfig } from "./nodeVisuals";
import { NodeCard } from "./NodeCard";

/** O nó `internal_task` no canvas (#1540). */
export function InternalTaskNode({ id, data, selected }: NodeProps<RFNode>) {
  const t = useT();
  return (
    <NodeCard
      id={id}
      visual={NODE_VISUALS.internal_task}
      label={data.label}
      subtitle={describeNodeConfig("internal_task", data.config, t)}
      selected={selected}
      errors={data.errors}
    />
  );
}
