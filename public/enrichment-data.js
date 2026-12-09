export const stages = [
  { id: "identificacao", title: "Identificação da empresa", weight: 15,
    prompt: "Informe razão social, nome fantasia, cidade e canais institucionais." },
  { id: "institucional", title: "Contexto institucional", weight: 10,
    prompt: "Descreva a história, missão, valores e prioridades da empresa.",
    example: "História, missão e valores" },
  { id: "produtos", title: "Produtos e serviços", weight: 10,
    prompt: "Liste o que a empresa oferece e para quem.",
    example: "Catálogo de serviços" },
  { id: "estrutura", title: "Estrutura organizacional", weight: 10,
    prompt: "Descreva as áreas e como elas se organizam." },
  { id: "departamentos", title: "Departamentos e responsáveis", weight: 10,
    prompt: "Registre as responsabilidades e os pontos de contato de cada área." },
  { id: "processos", title: "Processos e rotinas", weight: 15,
    prompt: "Descreva as rotinas mais frequentes, suas etapas e responsáveis.",
    example: "Processo de atendimento" },
  { id: "clientes", title: "Clientes e fornecedores", weight: 10,
    prompt: "Descreva os perfis de clientes e os tipos de fornecedores relevantes.",
    example: "Perfil do cliente ideal" },
  { id: "documentos", title: "Documentos estratégicos", weight: 15,
    prompt: "Registre os planos, políticas e documentos de referência da empresa.",
    example: "Metas do próximo trimestre" },
  { id: "classificacao", title: "Preferências de classificação", weight: 5,
    prompt: "Descreva as regras para nomear e classificar documentos da empresa." },
];

export function enrichmentCompanies(data) {
  const brands = data.brands.filter(brand => !["Pessoal", "Empresa de exemplo"].includes(brand));
  if (!data.activated && data.company && !["Pessoal", "Profissional", "Empresa de exemplo"].includes(data.company)
      && !/[\\/\x00-\x1f]/.test(data.company) && !brands.includes(data.company))
    brands.unshift(data.company);
  return brands.map(brand => ({
    brand,
    label: brand === "Profissional" ? data.company || "Área profissional" : brand,
  }));
}

export function enrichmentProgress(entries) {
  return stages.reduce((total, stage) => total + (entries?.[stage.id]?.completed ? stage.weight : 0), 0);
}

export function enrichmentEntries(data, brand) {
  return Object.hasOwn(data.enrichment || {}, brand) ? data.enrichment[brand] : {};
}
