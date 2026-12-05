"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  collectConfigSchema,
  type ContactFlowFieldType,
  type ResponseDestination,
} from "@/lib/followup/graph-schema";
import { FIELD_TYPES, options as fieldTypeOptions } from "@/lib/followup/vocabulario";
import { useT } from "@/hooks/i18n/useT";

import type { ConfigOf } from "./shared";

/**
 * A question in a SERVICE flow (`collect` node). The node sends nothing: it
 * declares the FIELD that needs to be filled in.
 */
export function CollectForm({
  config,
  onChange,
}: {
  config: ConfigOf<"collect">;
  onChange: (c: ConfigOf<"collect">) => void;
}) {
  const t = useT();
  const [label, setLabel] = useState(config.label);
  const [key, setKey] = useState(config.key);
  const [type, setType] = useState<ContactFlowFieldType>(config.type);
  const [required, setRequired] = useState(config.required);
  const [allowCorrection, setAllowCorrection] = useState(config.permite_correcao);
  const [question, setQuestion] = useState(config.question ?? "");
  const [options, setOptions] = useState((config.options ?? []).join(", "));
// Missing key = `contato`, the default for every existing graph.
  const [destino, setDestino] = useState<ResponseDestination>(config.destino ?? "contato");
  const [error, setError] = useState<string | null>(null);

  const commit = (next: {
    label: string;
    key: string;
    type: ContactFlowFieldType;
    required: boolean;
    permiteCorrecao: boolean;
    question: string;
    options: string;
    destino: ResponseDestination;
  }) => {
    const optionList = next.options
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const candidate = {
      label: next.label,
      key: next.key,
      type: next.type,
      required: next.required,
      permite_correcao: next.permiteCorrecao,
      ...(next.question.trim() ? { question: next.question } : {}),
      ...(next.type === "select" ? { options: optionList } : {}),
// `contato` is represented by an ABSENT key: saving the default onto the node
// would rewrite the JSON for every existing question on its first edit (#3363).
      ...(next.destino === "negocio" ? { destino: next.destino } : {}),
    };
    const parsed = collectConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    onChange(parsed.data);
  };

  const state = {
    label,
    key,
    type,
    required,
    permiteCorrecao: allowCorrection,
    question,
    options,
    destino,
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="collect-label">{t("Question (what the AI should ask)")}</Label>
        <Input
          id="collect-label"
          maxLength={80}
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            commit({ ...state, label: e.target.value });
          }}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="collect-key">{t("Field key (where the answer is stored)")}</Label>
        <Input
          id="collect-key"
          maxLength={60}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            commit({ ...state, key: e.target.value });
          }}
        />
        <p className="text-xs text-text-muted">
          {t("Lowercase, no spaces (e.g.: city, license, motorcycle_interest).")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="collect-destino">{t("Where the answer is stored")}</Label>
        <Select
          value={destino}
          onValueChange={(v) => {
            const next = v as ResponseDestination;
            setDestino(next);
            commit({ ...state, destino: next });
          }}
        >
          <SelectTrigger id="collect-destino">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="contato">{t("Contact card")}</SelectItem>
            <SelectItem value="negocio">
              {t("Deal card (each deal answers for itself)")}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-text-muted">
          {t(
            "On the card, the value belongs to this deal: it's what the screen, the stage's required fields and date-based automations read — and a new deal asks again.",
          )}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="collect-type">{t("Answer type")}</Label>
        <Select
          value={type}
          onValueChange={(v) => {
            const next = v as ContactFlowFieldType;
            setType(next);
            commit({ ...state, type: next });
          }}
        >
          <SelectTrigger id="collect-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {fieldTypeOptions(FIELD_TYPES).map(({ valor: value, rotulo: label }) => (
              <SelectItem key={value} value={value}>
                {t(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {type === "select" && (
        <div className="space-y-2">
          <Label htmlFor="collect-options">{t("Options (separate with a comma)")}</Label>
          <Input
            id="collect-options"
            value={options}
            onChange={(e) => {
              setOptions(e.target.value);
              commit({ ...state, options: e.target.value });
            }}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="collect-required">{t("Required")}</Label>
        <Switch
          id="collect-required"
          checked={required}
          onCheckedChange={(v) => {
            setRequired(v);
            commit({ ...state, required: v });
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="collect-correcao">{t("Allow correction")}</Label>
          <p className="text-xs text-text-muted">
            {t("If the client changes their mind, the new information replaces the previous one.")}
          </p>
        </div>
        <Switch
          id="collect-correcao"
          checked={allowCorrection}
          onCheckedChange={(v) => {
            setAllowCorrection(v);
            commit({ ...state, permiteCorrecao: v });
          }}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="collect-question">{t("Suggested text (optional)")}</Label>
        <Textarea
          id="collect-question"
          maxLength={400}
          value={question}
          onChange={(e) => {
            setQuestion(e.target.value);
            commit({ ...state, question: e.target.value });
          }}
        />
        <p className="text-xs text-text-muted">
          {t("The AI may adapt the question to the tone of the conversation.")}
        </p>
      </div>

      {error && <p className="text-xs text-error-fg">{error}</p>}
    </div>
  );
}
