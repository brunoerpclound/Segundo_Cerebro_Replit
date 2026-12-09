import { randomUUID } from "node:crypto";
import { enrichmentCompanies, enrichmentEntries, stages } from "./public/enrichment-data.js";

export function saveEnrichment(data, { brand, stageId, text, publish }) {
  const stage = stages.find(item => item.id === stageId);
  if (!stage || !enrichmentCompanies(data).some(company => company.brand === brand) ||
      typeof text !== "string" || text.length > 12000 || typeof publish !== "boolean")
    throw Error("Empresa, etapa ou conteúdo inválido.");
  if (publish && !text.trim()) throw Error("Preencha a etapa antes de concluí-la.");

  const entries = enrichmentEntries(data, brand);
  const entry = { ...entries[stageId], text, savedAt: new Date().toISOString() };
  data.enrichment = { ...data.enrichment, [brand]: { ...entries, [stageId]: entry } };
  if (!publish) return;
  if (!data.brands.includes(brand)) data.brands.push(brand);

  const content = "# " + stage.title + "\n\n" + text.trim() + "\n";
  const managed = data.docs.find(doc => doc.brand === brand &&
    doc.id === entry.documentId && doc.text === entry.publishedText && !doc.asset);
  const example = !entry.completed && stage.example && data.docs.find(doc =>
    doc.brand === brand && doc.synthetic && !doc.asset &&
    doc.name.split("/").at(-1) === stage.example + ".md");
  let doc = managed || example;
  const newPublication = !managed;
  if (!doc) {
    const professionalRoot = brand === "Profissional" &&
      data.folders.find(folder => folder.brand === brand && !folder.parentId);
    const companyFolder = professionalRoot && data.folders.find(folder =>
      folder.parentId === professionalRoot.id && folder.name === data.company);
    const parent = companyFolder || professionalRoot;
    const base = (parent ? parent.path + "/" : "") + "Contexto da empresa/" + stage.title;
    const occupied = new Set([...data.docs, ...data.folders, ...data.queue]
      .filter(item => item.brand === brand)
      .map(item => (item.path || item.name).toLowerCase()));
    let name = base + ".md";
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix++)
      name = base + " (" + suffix + ").md";
    doc = { id: randomUUID(), name, brand };
    data.docs.push(doc);
  }
  const now = new Date().toISOString();
  Object.assign(doc, { title: stage.title, text: content, extension: "md",
    synthetic: false, modified: now, approvedAt: doc.approvedAt || now });
  if (example) delete doc.links;
  Object.assign(entry, { completed: true, documentId: doc.id, publishedText: content });
  if (newPublication) return doc.id;
}
