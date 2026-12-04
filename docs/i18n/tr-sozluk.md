# Turkish glossary and style guide

This file is the single reference for translators of the `lib/i18n/traducoes/tr.json` catalog. Each key is Portuguese screen text. Its value is the Turkish translation. Spanish and English versions of each key are also provided as translation context.

Translation process:

1. `pnpm tsx scripts/i18n/lotes-para-traduzir.ts --idioma tr --tamanho 400 --saida <klasör>` splits missing texts into `lote-NNN.json` batches.
2. Translate each batch and write the result to `lote-NNN.tr.json` in the same folder. Use a flat format: `"anahtar": "Türkçesi"`.
3. `pnpm tsx scripts/i18n/juntar-lotes.ts --idioma tr --entrada <klasör>` validates the batches and merges them into the catalog.

## Inviolable rules

Violating these rules breaks the screen. The merge tool and tests reject these errors.

1. **Preserve keys exactly.** Do not change quotes, spaces, punctuation, case or special characters (`›`, `—`, `×`, `…`, `“ ”`). "Correcting" a key creates a new key. The actual source screen text remains Portuguese.
2. **Preserve placeholders exactly.** Leave `{nome}` and `{{nome}}` unchanged. Do not swap single and double braces or translate the name inside. Their order may change in Turkish, but their count must not.
3. **Preserve leading and trailing spaces.** Keys such as `" (personalizada)"` are fragments appended to other words on screen. If the key starts with a space, its Turkish value must start with a space. If it ends with a space, its Turkish value must end with a space.
4. **Do not leave values empty.** If there is nothing to translate (for example, only a symbol, number or brand name), use the key itself as the value.
5. **Preserve HTML tags, Markdown markers, URLs and email addresses** unchanged.

## Style

- **Use the imperative for buttons:** "Kaydet", "Ara", "Sil", "Yeni kişi ekle".
- **Address users with the polite "siz":** "Bir plan seçin", "Bağlantınızı kontrol edin". Do not use "sen".
- **Keep wording short and plain.** This is screen text. If a long Portuguese sentence can be expressed more briefly in Turkish, choose the shorter version.
- **Follow Portuguese capitalization.** Capitalize the start of a sentence. Do not capitalize every word in headings.
- **Do not use a plural suffix after a number:** write "3 mesaj", not "3 mesajlar". If the screen puts a number before a separate fragment (`incidentes`, `solicitações`, `conexões`), translate the fragment in the singular: "olay", "talep", "bağlantı".
- **Start search placeholders with "Ara":** "Ara: ad, telefon, son mesaj…". Narrow fields truncate text. Truncating "Ada göre ara…" leaves "Ada" (meaning an island).
- **Do not retain Brazil-specific laws, documents or currency on Turkish screens.** The reader is a company operating in Belgium or Turkey. Equivalents are listed in the glossary below.
- **Do not attach case suffixes to placeholders.** Forms such as `{nome}'e` are often wrong because vowel harmony depends on the name. Rephrase: "{nome} adlı kişiye", "Kişi: {nome}".
- **Translate sentence fragments as fragments.** Some keys are placed before or after a number or other text on screen ("no máximo 1× a cada", "(publicada como v"). Preserve their meaning and choose a more neutral construction if needed.
- **Always translate "IA" as "AI".** Translate "Agente de IA" as "AI asistanı".

## Names not to translate

Write these names unchanged:

WhatsApp, Instagram, Meta, API, CSV, PIX, Stripe, Asaas, OpenAI, Anthropic, Claude, Supabase, Google, Gmail, GDPR, SMTP, JSON, PDF, URL, Webhook

Do not translate the product name (brand) either.

## Date patterns

Format dates with the date-fns `tr` locale. Do not retain fixed Portuguese words such as `'de'` and `'às'`. Reorder the pattern for Turkish. Letters in the pattern (`d`, `M`, `y`, `E`, `H`, `m`) are field codes. If a Turkish word must be added to a pattern, enclose it in single quotes (`'saat'`); otherwise date-fns treats it as a field code.

| Portuguese pattern | Turkish pattern | Example output |
|---|---|---|
| `d 'de' MMM` | `d MMM` | 19 Eki |
| `d 'de' MMMM` | `d MMMM` | 19 Ekim |
| `d 'de' MMMM 'às' HH:mm` | `d MMMM HH:mm` | 19 Ekim 14:30 |
| `EEEE, d 'de' MMM` | `d MMM EEEE` | 19 Eki Pazartesi |
| `EEEE, d 'de' MMMM` | `d MMMM EEEE` | 19 Ekim Pazartesi |
| `EEEE, d 'de' MMMM 'às' HH:mm` | `d MMMM EEEE HH:mm` | 19 Ekim Pazartesi 14:30 |
| `MMMM 'de' yyyy` | `MMMM yyyy` | Ekim 2026 |

Patterns without `'de'` (such as `dd/MM/yyyy`, `HH:mm`) remain unchanged.

## Terms

When in doubt, use this table. Always translate the same Portuguese term with the same Turkish equivalent.

| Term | Turkish |
|---|---|
| lead | potansiyel müşteri |
| pipeline | satış hunisi |
| stage | aşama |
| deal / opportunity | fırsat |
| contact | kişi |
| conversation | konuşma |
| customer service | görüşme (noun). As a verb, "atender" becomes "yanıt vermek" or "ilgilenmek" depending on context: "the assistant will answer" → "asistan yanıt verir". |
| attendant | temsilci (human). If the Spanish version says "Agente", it means an AI assistant: "asistan". |
| GDPR | GDPR |
| LGPD | GDPR (decision: 2026-10-21) |
| CNPJ | vergi numarası |
| CPF or CNPJ | kimlik veya vergi numarası |
| tenant | şirket ("Tenants" menu: "Şirketler") |
| cross-tenant | tüm şirketler |
| duplicate (record) | mükerrer kayıt |
| Currency (field type) | para tutarı |
| AI agent | AI asistanı |
| follow-up | takip mesajı |
| label / tag | etiket |
| company / organization | şirket |
| team | ekip |
| panel | panel |
| plan | plan |
| billing | ödeme |
| subscription | abonelik |
| connection | bağlantı |
| channel | kanal |
| broadcast | toplu gönderim |
| campaign | kampanya |
| router | yönlendirici |
| transfer to human | bir çalışana aktar |
| inbox | gelen kutusu |
| message | mesaj |
| template (message) / template | şablon |
| quick response | hazır yanıt |
| calendar | takvim |
| scheduling/appointment | randevu |
| task | görev |
| settings | ayarlar |
| user | kullanıcı |
| permission | yetki |
| role / function | rol |
| owner | sahip |
| administrator | yönetici |
| report | rapor |
| performance | performans |
| automation | otomasyon |
| trigger | tetikleyici |
| rule | kural |
| queue | kuyruk |
| knowledge base | bilgi bankası |
| integration | entegrasyon |
| extension | eklenti |
| module | modül |
| custom field | özel alan |
| person responsible | sorumlu |
| prospecting | müşteri adayı bulma |
| sending window | gönderim aralığı |
| time zone | saat dilimi |
| opening hours | çalışma saatleri |
| installation | kurulum |
| server | sunucu |
| Save | Kaydet |
| Cancel | İptal |
| Delete | Sil |
| Archive | Arşivle |
| Edit | Düzenle |
| Back | Geri |
| Continue | Devam et |
| Try again | Tekrar dene |
| tab | adisyon |
| box (that of money) | kasa |
| commission | komisyon |
| loyalty | sadakat |
| cooling (status name) | soğuyor |
| Inbox | Gelen kutusu |
| Automatic | Otomatik |
| monitor / monitoring (a conversation) | izle / izleme |
| approach / outreach (to a lead) | iletişime geç / ilk temas |
| Central / Notice center | Bildirim merkezi |
| agent (on its own) | asistan |
| registration | kayıt |
| request | talep |
| capability (meaning an ability) | yetenek |
| journey (assistant feature; "journey" in English) | yolculuk |
| published journey / published schedule (working hours) | çalışma düzeni |
| skill | beceri |
| case | vaka |
| collection | arşiv |
| portfolio (customers) | portföy |
| board (kanban) | pano |
| handoff (meaning transfer) | devir |
| Connection Center | Bağlantı Merkezi |
| refund | iade et |

**Do not translate CSV column names.** Column names such as `nome, telefone, email, cpf, nascimento, tags` are headers recognized by the importer (`lib/contacts/csv.ts`). Leave them unchanged in prose.

**Do not translate FAQ markers.** The FAQ parser recognizes `## Pergunta:`, `## Resposta:`, `## P:` and `## R:` (`lib/ai/rag/ingest/faq.ts`). Leave them unchanged in prose.

**Do not translate opt-out keywords.** If the text specifies a word for the customer to send (`responda PARAR`, `envie SAIR`, `BAJA`, `STOP`), use **STOP** in Turkish: "müşteriden STOP yazmasını isteyin". The system recognizes only these words. If the instruction says "DUR" or "İPTAL", the customer may send it but will not be blocked.

Translate quoted example names (such as `etiqueta “cliente”`): “müşteri”. They are explanatory examples, not stored data. The English version translates them too.
