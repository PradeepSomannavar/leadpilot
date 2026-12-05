"use client";
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { definirNomeInformado } from '@/app/actions/settings/definirNomeInformado';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { translate } from '@/lib/i18n/dicionario';
import type { Idioma } from '@/lib/i18n/idiomas';

export function NomeInformado({ ligada, podeMudar, idioma }: { ligada: boolean; podeMudar: boolean; idioma: Idioma }) {
  const [valor, setValor] = useState(ligada);
  const [pendente, startTransition] = useTransition();
  const router = useRouter();
  const t = (texto: string) => translate(texto, idioma);
  return <Card className="p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor="nome_informado_no_atendimento">{t('Fill in the name the customer gives during the conversation')}</Label>
        <p className="max-w-2xl text-xs text-muted-foreground">{t('When the assistant identifies the customer\'s own name given in text and uses the Record data the customer provided capability, it can fill in the empty name on the record. The WhatsApp nickname stays separate. Existing names and email still require human review. Check the record if the assistant misreads the message.')}</p>
        <p className="text-xs">{valor ? t('On for new support messages.') : t('Off: the name stays as a suggestion for review.')}</p>
      </div>
      <Switch id="nome_informado_no_atendimento" checked={valor} disabled={pendente || !podeMudar}
        onCheckedChange={(novo) => startTransition(async () => {
          const r = await definirNomeInformado(novo);
          if (!r.ok) { toast.error(t(r.error ?? 'Couldn\'t save.')); return; }
          setValor(novo); toast.success(t('Option saved.')); router.refresh();
        })} />
    </div>
  </Card>;
}
