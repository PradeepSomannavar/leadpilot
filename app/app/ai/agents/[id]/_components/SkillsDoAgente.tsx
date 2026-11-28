"use client";

/** WHICH SKILLS THIS ASSISTANT USES (migration 9107). */
import * as React from "react";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import type { SkillDisponivel } from "@/lib/ai/skills/skills-do-agente";

interface Props {
  skills: SkillDisponivel[];
/** `null` = all (default); `[]` = none. */
  value: string[] | null;
  onChange: (names: string[] | null) => void;
  disabled?: boolean;
}

export function SkillsDoAgente({ skills, value, onChange, disabled = false }: Props) {
  const t = useT();
  const allItems = value === null;
  const checkedItems = new Set(value ?? []);
  const missingItems = (value ?? []).filter((name) => !skills.some((s) => s.name === name));

  function toggle(name: string, checked: boolean): void {
    const nextItems = new Set(checkedItems);
    if (checked) nextItems.add(name);
    else nextItems.delete(name);
    onChange([...nextItems]);
  }

  return (
    <Card className="space-y-3 p-4" data-testid="agente-skills">
      <div>
        <h3 className="text-sm font-medium">{t("Which skills it uses")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Skills are playbooks for specific situations, like a price objection or scheduling. It only loads a skill when the conversation calls for it.",
          )}
        </p>
      </div>

      <div className="flex items-center gap-2">
        {/* Native `input`, like BasesDoAgente alongside it: the repository has no custom checkbox. */}
        <input
          id="skills-todas"
          data-testid="skills-todas"
          type="checkbox"
          className="h-4 w-4 shrink-0 rounded-md border-border accent-primary"
          checked={allItems}
          onChange={(e) => onChange(e.target.checked ? null : skills.map((s) => s.name))}
          disabled={disabled}
        />
        <Label htmlFor="skills-todas" className="text-sm font-normal">
          {t("Use all of the organization's skills (default)")}
        </Label>
      </div>

      {allItems ? (
        <p className="text-xs text-muted-foreground" data-testid="skills-todas-explicacao">
          {t("Every installed skill, including the ones you install later, applies to this agent.")}
        </p>
      ) : (
        <>
          {skills.length === 0 && missingItems.length === 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="skills-sem-nenhuma-instalada">
              {t("This organization doesn't have any skills yet.")}{" "}
              <Link
                href="/app/ai/skills"
                className="font-medium text-foreground underline underline-offset-4"
              >
                {t("See the skills")}
              </Link>
            </p>
          ) : (
            <div className="space-y-2" data-testid="skills-lista">
              {skills.map((s) => (
                <div key={s.name} className="flex items-start gap-2">
                  <input
                    id={`skill-${s.name}`}
                    data-testid={`skill-${s.name}`}
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                    checked={checkedItems.has(s.name)}
                    onChange={(e) => toggle(s.name, e.target.checked)}
                    disabled={disabled}
                  />
                  <Label htmlFor={`skill-${s.name}`} className="text-sm font-normal">
                    <span className="font-mono text-xs">{s.name}</span>
                    {s.description ? (
                      <span className="ml-2 text-xs text-muted-foreground">{s.description}</span>
                    ) : null}
                  </Label>
                </div>
              ))}
              {missingItems.map((name) => (
                <div key={name} className="flex items-start gap-2">
                  <input
                    id={`skill-${name}`}
                    data-testid={`skill-${name}`}
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                    checked
                    onChange={() => toggle(name, false)}
                    disabled={disabled}
                  />
                  <Label htmlFor={`skill-${name}`} className="text-sm font-normal">
                    <span className="font-mono text-xs">{name}</span>
                    <span
                      data-testid={`skill-${name}-inexistente`}
                      className="ml-2 text-xs font-medium text-warning-fg"
                    >
                      {t("selected, but it no longer exists — unselect it to save again")}
                    </span>
                  </Label>
                </div>
              ))}
            </div>
          )}

          {checkedItems.size === 0 ? (
            <p data-testid="skills-nenhuma-marcada" className="text-xs text-warning-fg">
              {t("No skills selected: this agent loads no skills at all, not even the platform ones. Only a skill pulled in by a support script still applies.")}
            </p>
          ) : null}

          <p className="text-xs text-muted-foreground" data-testid="skills-lista-propria-aviso">
            {t("A skill installed later does NOT reach this agent: select it here when you install it. A skill pulled in by a support script applies even outside this list.")}
          </p>
        </>
      )}
    </Card>
  );
}
