import type { ModeloBase } from "./tipos";

/**
 * A base da plataforma mora AQUI, no código — nunca no banco com
 * organization_id nulo (spec-mãe §6.1). `proposal_templates` só guarda cópias
 * por organização; quem nunca personalizou usa o que está neste objeto.
 *
 * Os 8 modelos-piloto de web design (institucional, landing page, e-commerce,
 * catálogo imobiliário, site profissional, sistema web, automação, projeto
 * personalizado) chegaram como um pacote de modelos entregue pelo dono em
 * 25/09/2026 e foram convertidos aqui por script — os 8 slugs, a ordem de seção
 * de cada um e o total de seções (159 no total) conferem com os arquivos
 * `template.json` de origem. `titleEs`/`bodyEs` ficam `null`: a
 * arquitetura bilíngue já existe (i18n pronta desde a M0/M2), o conteúdo em
 * espanhol é onda futura (spec §9 — decisão do dono, conteúdo depois).
 */
export const MODELOS_BASE: Readonly<Record<string, ModeloBase>> = Object.freeze(
{
  "site_institucional": {
    "slug": "site_institucional",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Project goals",
        "titleEs": null,
        "body": "The project's goal is {{project.objective}}. The solution will be structured according to the defined audience and business goals.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "structure",
        "title": "Site structure",
        "titleEs": null,
        "body": "The site will include: {{scope.pages_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "content",
        "title": "Content",
        "titleEs": null,
        "body": "Customer's materials: {{scope.content.client_provided_list}}. Provider's content: {{scope.content.provider_provided_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "design",
        "title": "Design and experience",
        "titleEs": null,
        "body": "The interface will be custom-built, taking into account visual identity, hierarchy, readability, navigation and experience on different devices.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsive",
        "title": "Responsividade",
        "titleEs": null,
        "body": "The project will be built for desktops, laptops, tablets and smartphones.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "development",
        "title": "Desenvolvimento",
        "titleEs": null,
        "body": "The project will be implemented with technology suited to the scope and tested before going live.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "Planned integrations: {{scope.integrations_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "seo",
        "title": "SEO",
        "titleEs": null,
        "body": "An initial technical structure favorable to search engines will be applied. This doesn't guarantee ranking, traffic or number of leads.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsibilities",
        "title": "Customer responsibilities",
        "titleEs": null,
        "body": "The customer must provide materials, information, access and approvals. Delays may change the schedule.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "objectives",
      "structure",
      "content",
      "design",
      "responsive",
      "development",
      "integrations",
      "seo",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "responsibilities",
      "support",
      "terms",
      "approval"
    ]
  },
  "landing_page": {
    "slug": "landing_page",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objective",
        "title": "Goal and conversion",
        "titleEs": null,
        "body": "The page will be planned to {{project.objective}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "strategy",
        "title": "Strategy",
        "titleEs": null,
        "body": "The structure will lead the visitor to {{project.primary_conversion_action}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "structure",
        "title": "Estrutura",
        "titleEs": null,
        "body": "The page may include a hero, benefits, social proof, offer, FAQ and CTA according to the briefing.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "copy",
        "title": "Content and copy",
        "titleEs": null,
        "body": "Customer's content: {{scope.content.client_provided_list}}. Provider's content: {{scope.content.provider_provided_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "design",
        "title": "Design and experience",
        "titleEs": null,
        "body": "The interface will be custom-built, taking into account visual identity, hierarchy, readability, navigation and experience on different devices.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsive",
        "title": "Responsividade",
        "titleEs": null,
        "body": "The project will be built for desktops, laptops, tablets and smartphones.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "seo",
        "title": "SEO",
        "titleEs": null,
        "body": "An initial technical structure favorable to search engines will be applied. This doesn't guarantee ranking, traffic or number of leads.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "conversion",
        "title": "Conversion",
        "titleEs": null,
        "body": "Conversion elements: {{scope.features_conversion_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "tracking",
        "title": "Measurement",
        "titleEs": null,
        "body": "When planned, measurement features will be set up.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "objective",
      "strategy",
      "structure",
      "copy",
      "design",
      "responsive",
      "seo",
      "conversion",
      "tracking",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "support",
      "terms",
      "approval"
    ]
  },
  "ecommerce": {
    "slug": "ecommerce",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Project goals",
        "titleEs": null,
        "body": "The project's goal is {{project.objective}}. The solution will be structured according to the defined audience and business goals.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "store_structure",
        "title": "Store structure",
        "titleEs": null,
        "body": "Categories and pages: {{scope.pages_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "catalog",
        "title": "Catalog",
        "titleEs": null,
        "body": "Campos e recursos de produtos: {{scope.product_catalog_fields}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "cart_checkout",
        "title": "Carrinho e checkout",
        "titleEs": null,
        "body": "The flow will include cart and checkout according to the chosen platform.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "payments",
        "title": "Pagamentos",
        "titleEs": null,
        "body": "Payment methods: {{scope.payment_methods}}. Payment processor fees are the customer's responsibility.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "shipping",
        "title": "Delivery and shipping",
        "titleEs": null,
        "body": "Regras: {{scope.shipping_rules}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "admin",
        "title": "Management",
        "titleEs": null,
        "body": "Management will follow the features of the adopted platform.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "{{scope.integrations_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "seo",
        "title": "SEO",
        "titleEs": null,
        "body": "An initial technical structure favorable to search engines will be applied. This doesn't guarantee ranking, traffic or number of leads.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsive",
        "title": "Responsividade",
        "titleEs": null,
        "body": "The project will be built for desktops, laptops, tablets and smartphones.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "security",
        "title": "Security",
        "titleEs": null,
        "body": "The security practices available in the chosen technology will be applied.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "third_party_costs",
        "title": "Third-party costs",
        "titleEs": null,
        "body": "Platform, gateway, plugins, shipping and external services may have separate costs.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "objectives",
      "store_structure",
      "catalog",
      "cart_checkout",
      "payments",
      "shipping",
      "admin",
      "integrations",
      "seo",
      "responsive",
      "security",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "third_party_costs",
      "support",
      "terms",
      "approval"
    ]
  },
  "catalogo_imobiliario": {
    "slug": "catalogo_imobiliario",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Objetivos",
        "titleEs": null,
        "body": "Create a professional digital presence, make it easier to search and present properties and generate contacts.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "site_structure",
        "title": "Estrutura",
        "titleEs": null,
        "body": "Home, catalog, individual property, about and contact, according to {{scope.pages_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "property_catalog",
        "title": "Property catalog",
        "titleEs": null,
        "body": "Each property may show title, code, purpose, price, location, area, bedrooms, suites, bathrooms, parking spaces, photos, description and features.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "filters",
        "title": "Busca e filtros",
        "titleEs": null,
        "body": "Filtros: {{scope.property_filters}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "property_detail",
        "title": "Property page",
        "titleEs": null,
        "body": "Each property may have its own page with gallery, details, location and contact.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "admin_panel",
        "title": "Admin panel",
        "titleEs": null,
        "body": "When included, it will allow adding, editing, publishing and organizing properties.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "whatsapp",
        "title": "WhatsApp",
        "titleEs": null,
        "body": "When included, the visitor will be able to start a contact about the property.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "{{scope.integrations_list}}. Integrations with portals or CRMs are only included when expressly planned.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "content",
        "title": "Initial registration",
        "titleEs": null,
        "body": "Cadastro inicial: {{scope.content.initial_population}}. Dados fornecidos: {{scope.content.client_provided_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "seo",
        "title": "SEO",
        "titleEs": null,
        "body": "An initial technical structure favorable to search engines will be applied. This doesn't guarantee ranking, traffic or number of leads.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsive",
        "title": "Responsividade",
        "titleEs": null,
        "body": "The project will be built for desktops, laptops, tablets and smartphones.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsibilities",
        "title": "Responsabilidades",
        "titleEs": null,
        "body": "The real estate agency will provide data, photos, commercial information, visual identity and access. Keeping the data up to date depends on the agency.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "objectives",
      "site_structure",
      "property_catalog",
      "filters",
      "property_detail",
      "admin_panel",
      "whatsapp",
      "integrations",
      "content",
      "seo",
      "responsive",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "responsibilities",
      "support",
      "terms",
      "approval"
    ]
  },
  "site_profissional": {
    "slug": "site_profissional",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Objetivos",
        "titleEs": null,
        "body": "Present the professional, services, differentiators and make contact easier.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "professional_presentation",
        "title": "Introduction",
        "titleEs": null,
        "body": "Background, experience, education and the information provided will be presented.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "services",
        "title": "Services",
        "titleEs": null,
        "body": "Services/specialties: {{scope.services_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "authority",
        "title": "Credibilidade",
        "titleEs": null,
        "body": "Education, certifications, experience and differentiators may be presented.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "testimonials",
        "title": "Depoimentos",
        "titleEs": null,
        "body": "Authorized testimonials may be presented.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "contact",
        "title": "Contact",
        "titleEs": null,
        "body": "Canais: {{scope.integrations_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "localization",
        "title": "Location",
        "titleEs": null,
        "body": "When applicable, address, map and areas served.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "design",
        "title": "Design and experience",
        "titleEs": null,
        "body": "The interface will be custom-built, taking into account visual identity, hierarchy, readability, navigation and experience on different devices.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsive",
        "title": "Responsividade",
        "titleEs": null,
        "body": "The project will be built for desktops, laptops, tablets and smartphones.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "seo",
        "title": "SEO",
        "titleEs": null,
        "body": "An initial technical structure favorable to search engines will be applied. This doesn't guarantee ranking, traffic or number of leads.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "content",
        "title": "Content",
        "titleEs": null,
        "body": "Cliente: {{scope.content.client_provided_list}}. Fornecedor: {{scope.content.provider_provided_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsibilities",
        "title": "Customer responsibilities",
        "titleEs": null,
        "body": "The customer must provide materials, information, access and approvals. Delays may change the schedule.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "objectives",
      "professional_presentation",
      "services",
      "authority",
      "testimonials",
      "contact",
      "localization",
      "design",
      "responsive",
      "seo",
      "content",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "responsibilities",
      "support",
      "terms",
      "approval"
    ]
  },
  "sistema_web": {
    "slug": "sistema_web",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "problem",
        "title": "Contexto",
        "titleEs": null,
        "body": "Necessidade: {{project.business_context}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Objetivos",
        "titleEs": null,
        "body": "The project's goal is {{project.objective}}. The solution will be structured according to the defined audience and business goals.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "functional_scope",
        "title": "Escopo funcional",
        "titleEs": null,
        "body": "Funcionalidades: {{scope.features_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "users_roles",
        "title": "Users and permissions",
        "titleEs": null,
        "body": "Perfis: {{scope.user_roles}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "workflows",
        "title": "Flows",
        "titleEs": null,
        "body": "Main flows: {{scope.workflows}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "admin",
        "title": "Admin area",
        "titleEs": null,
        "body": "Recursos administrativos: {{scope.admin_features}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "{{scope.integrations_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "security",
        "title": "Security",
        "titleEs": null,
        "body": "Practices compatible with the chosen architecture will be applied.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "architecture",
        "title": "Arquitetura",
        "titleEs": null,
        "body": "The architecture will be defined according to the approved requirements.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "testing",
        "title": "Testes",
        "titleEs": null,
        "body": "The included features, flows and integrations will be tested.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "deployment",
        "title": "Launch",
        "titleEs": null,
        "body": "Launch will take place in the defined environment, with the available infrastructure.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "problem",
      "objectives",
      "functional_scope",
      "users_roles",
      "workflows",
      "admin",
      "integrations",
      "security",
      "architecture",
      "testing",
      "deployment",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "support",
      "terms",
      "approval"
    ]
  },
  "automacao": {
    "slug": "automacao",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "problem",
        "title": "Contexto",
        "titleEs": null,
        "body": "The automation will handle {{project.business_context}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Objetivos",
        "titleEs": null,
        "body": "The project's goal is {{project.objective}}. The solution will be structured according to the defined audience and business goals.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "workflow",
        "title": "Flow",
        "titleEs": null,
        "body": "Main flow: {{scope.workflow}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "triggers",
        "title": "Gatilhos",
        "titleEs": null,
        "body": "{{scope.triggers}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "actions",
        "title": "Actions",
        "titleEs": null,
        "body": "{{scope.actions}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "{{scope.integrations_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "exceptions",
        "title": "Exceptions",
        "titleEs": null,
        "body": "The scenarios identified in the briefing will be considered.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "monitoring",
        "title": "Monitoramento",
        "titleEs": null,
        "body": "When planned, the runs will be monitored.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "testing",
        "title": "Testes",
        "titleEs": null,
        "body": "The automation will be tested in the defined scenarios.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "maintenance",
        "title": "Maintenance",
        "titleEs": null,
        "body": "Ongoing maintenance and future changes will be contracted separately unless expressly stated.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "third_party",
        "title": "Terceiros",
        "titleEs": null,
        "body": "APIs, platforms and external services may have their own limits and costs.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "problem",
      "objectives",
      "workflow",
      "triggers",
      "actions",
      "integrations",
      "exceptions",
      "monitoring",
      "testing",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "maintenance",
      "third_party",
      "support",
      "terms",
      "approval"
    ]
  },
  "projeto_personalizado": {
    "slug": "projeto_personalizado",
    "version": 1,
    "sections": [
      {
        "id": "summary",
        "title": "Proposal summary",
        "titleEs": null,
        "body": "This proposal presents the planning, design and development of the {{project.name}} project for {{client.company_or_name}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "context",
        "title": "Contexto",
        "titleEs": null,
        "body": "Contexto: {{project.business_context}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "objectives",
        "title": "Objetivos",
        "titleEs": null,
        "body": "The project's goal is {{project.objective}}. The solution will be structured according to the defined audience and business goals.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "solution",
        "title": "Solution",
        "titleEs": null,
        "body": "The proposed solution consists of {{project.description}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "functional_scope",
        "title": "Escopo funcional",
        "titleEs": null,
        "body": "{{scope.features_list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "technical_scope",
        "title": "Technical scope",
        "titleEs": null,
        "body": "The technical scope covers the components needed to deliver the approved features.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "integrations",
        "title": "Integrations",
        "titleEs": null,
        "body": "{{scope.integrations_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "assumptions",
        "title": "Assumptions",
        "titleEs": null,
        "body": "{{scope.assumptions}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "limitations",
        "title": "Limitations",
        "titleEs": null,
        "body": "{{excluded.list}}.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "content",
        "title": "Materiais",
        "titleEs": null,
        "body": "Customer's materials: {{scope.content.client_provided_list}}.",
        "bodyEs": null,
        "required": false,
        "conditional": true
      },
      {
        "id": "testing",
        "title": "Testes",
        "titleEs": null,
        "body": "Tests compatible with the scope will be carried out.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "process",
        "title": "Project stages",
        "titleEs": null,
        "body": "The project will follow briefing and planning, architecture, design, development, configuration, testing, adjustments and launch.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "schedule",
        "title": "Deadline",
        "titleEs": null,
        "body": "The estimated time frame is {{schedule.estimated_days}} business days, subject to approval, initial payment when applicable and receipt of the necessary materials.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "investment",
        "title": "Investimento",
        "titleEs": null,
        "body": "The total investment for the scope is {{investment.total_formatted}}. The payment terms are in the commercial section.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "included",
        "title": "What's included",
        "titleEs": null,
        "body": "{{included.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "excluded",
        "title": "What's not included",
        "titleEs": null,
        "body": "{{excluded.list}}",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "responsibilities",
        "title": "Customer responsibilities",
        "titleEs": null,
        "body": "The customer must provide materials, information, access and approvals. Delays may change the schedule.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "support",
        "title": "Warranty and support",
        "titleEs": null,
        "body": "Fixes directly related to development will be assessed within the defined warranty. New features, scope changes and third-party problems aren't part of the warranty.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "terms",
        "title": "Commercial terms",
        "titleEs": null,
        "body": "This proposal is valid for {{commercial_terms.validity_days}} days. Later changes to the scope may revise the time frame and investment.",
        "bodyEs": null,
        "required": true,
        "conditional": false
      },
      {
        "id": "approval",
        "title": "Approval",
        "titleEs": null,
        "body": "By approving this proposal, the customer declares agreement with the scope, investment and terms. Customer: {{client.name}} | Company: {{client.company}} | Date: {{approval.date}} | Signature: ____________________",
        "bodyEs": null,
        "required": true,
        "conditional": false
      }
    ],
    "sectionOrder": [
      "summary",
      "context",
      "objectives",
      "solution",
      "functional_scope",
      "technical_scope",
      "integrations",
      "assumptions",
      "limitations",
      "content",
      "testing",
      "process",
      "schedule",
      "investment",
      "included",
      "excluded",
      "responsibilities",
      "support",
      "terms",
      "approval"
    ]
  }
} as Record<string, ModeloBase>,
);
