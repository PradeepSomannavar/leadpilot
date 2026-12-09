export interface TemplateSection {
  id: string;
  title: string;
  titleEs: string | null;
  body: string;
  bodyEs: string | null;
  required: boolean;
  conditional: boolean;
}

export interface BaseTemplate {
  slug: string;
  version: number;
  sections: TemplateSection[];
  sectionOrder: string[];
}
