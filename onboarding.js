import { randomUUID } from "node:crypto";
import { prepareLibrary } from "./library.js";

const personal = [
  "Ideias e anotações",
  "Estudos e conhecimentos",
  "Documentos",
  "Finanças pessoais",
  "Saúde e bem-estar",
  "Projetos pessoais",
];
const professional = [
  "Sobre a empresa",
  "Clientes",
  "Produtos e serviços",
  "Comercial",
  "Marketing",
  "Financeiro",
  "Processos internos",
  "Planejamento estratégico",
];
const personalExamples = [
  "Registro de ideias",
  "Plano de estudos",
  "Planejamento de viagem",
  "",
  "",
  "Lista de livros",
];
const professionalExamples = [
  "História, missão e valores",
  "Perfil do cliente ideal",
  "Catálogo de serviços",
  "Modelo de proposta comercial",
  "Planejamento de conteúdo",
  "Controle mensal de despesas",
  "Processo de atendimento",
  "Metas do próximo trimestre",
];

export function createWorkspace({ name, profile, company, examples }) {
  const data = {
    name,
    profile,
    company,
    activated: true,
    welcome: true,
    brands: [],
    folders: [],
    docs: [],
    queue: [],
    minutes: 120,
    threshold: 80,
    libraryVersion: 1,
  };
  function area(brand, folders, titles, organization) {
    data.brands.push(brand);
    const root = {
      id: randomUUID(),
      brand,
      name: brand,
      path: brand,
      parentId: null,
    };
    data.folders.push(root);
    const parent =
      organization && organization !== brand
        ? {
            id: randomUUID(),
            brand,
            name: organization,
            path: brand + "/" + organization,
            parentId: root.id,
          }
        : root;
    if (parent !== root) data.folders.push(parent);
    const docs = [];
    for (const [index, name] of folders.entries()) {
      const folder = {
        id: randomUUID(),
        brand,
        name,
        path: parent.path + "/" + name,
        parentId: parent.id,
      };
      data.folders.push(folder);
      if (examples && titles[index]) {
        const title = titles[index];
        docs.push({
          id: randomUUID(),
          brand,
          name: folder.path + "/" + title + ".md",
          folderId: folder.id,
          synthetic: true,
          title,
          text:
            "# " +
            title +
            "\n\n" +
            (brand === "Profissional"
              ? "Exemplo da Aurora Digital, uma empresa fictícia.\n\n- Objetivo: documentar o trabalho e acompanhar os próximos passos.\n- Próxima ação: adapte este modelo ao seu negócio."
              : "- Objetivo: organize suas ideias neste documento.\n- Próxima ação: adicione uma anotação e personalize o exemplo."),
        });
      }
    }
    for (const [index, doc] of docs.entries()) {
      doc.links = [docs[(index + 1) % docs.length].name];
      data.docs.push(doc);
    }
  }
  if (profile !== "professional") area("Pessoal", personal, personalExamples);
  if (profile !== "personal")
    area("Profissional", professional, professionalExamples, company);
  prepareLibrary(data);
  return data;
}
