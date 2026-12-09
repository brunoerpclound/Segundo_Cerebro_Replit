import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
const demo = JSON.parse(
  (await readFile(new URL("./demo.json", import.meta.url), "utf8")).replace(
    /^\uFEFF/,
    "",
  ),
);
export const sample = "Empresa de exemplo";
const parentPath = (path) => path.split("/").slice(0, -1).join("/");
export function prepareLibrary(data) {
  const changed = !data.libraryVersion;
  data.folders ??= [];
  const byPath = new Map(
    data.folders.map((f) => [JSON.stringify([f.brand, f.path]), f]),
  );
  function ensure(brand, path) {
    if (!path) return null;
    const key = JSON.stringify([brand, path]);
    if (byPath.has(key)) return byPath.get(key).id;
    const folder = {
      id: randomUUID(),
      brand,
      path,
      parentId: ensure(brand, parentPath(path)),
      name: path.split("/").at(-1),
    };
    data.folders.push(folder);
    byPath.set(key, folder);
    return folder.id;
  }
  if (changed && data.brands.includes(sample)) {
    for (const path of demo.folders) ensure(sample, path);
    const existing = new Set(
      data.docs.filter((d) => d.brand === sample).map((d) => d.name),
    );
    for (const name of demo.files) {
      if (existing.has(name)) continue;
      const title = name
        .split("/")
        .at(-1)
        .replace(/\.[^.]+$/, "");
      data.docs.push({
        brand: sample,
        name,
        synthetic: true,
        links: demo.links[name] || [],
        text:
          "# " +
          title +
          "\n\nMaterial fictício da Empresa de exemplo. Use este documento para explorar o acervo e testar o fluxo da equipe.",
      });
    }
  }
  for (const d of data.docs) {
    d.id ??= randomUUID();
    d.folderId = ensure(d.brand, parentPath(d.name));
    if (!d.asset) d.bytes = Buffer.byteLength(d.text || "");
    d.modified ??= null;
  }
  data.libraryVersion = 1;
  return changed;
}

export function changeLibrary(data, action, b) {
  const ids = Array.isArray(b.ids) ? b.ids : [b.id];
  const folder =
    b.parentId == null ? null : data.folders.find((f) => f.id === b.parentId);
  if (action === "theme") {
    if (!["dark", "light"].includes(b.theme)) throw Error("Tema inválido.");
    data.theme = b.theme;
  } else if (action === "folder" || action === "submit-file") {
    if (
      !data.brands.includes(b.brand) ||
      (b.parentId != null && folder?.brand !== b.brand)
    )
      throw Error("Destino inválido.");
    const name = String(b.name || "").trim();
    if (
      !name ||
      name.length > 160 ||
      name === "." ||
      name === ".." ||
      /[\\/\x00-\x1f]/.test(name)
    )
      throw Error("Informe um nome válido, sem barras.");
    const path = folder ? folder.path + "/" + name : name;
    if (
      [...data.docs, ...data.queue, ...data.folders].some(
        (d) =>
          d.brand === b.brand &&
          (d.path || d.name).toLowerCase() === path.toLowerCase(),
      )
    )
      throw Error("Esse nome já existe no destino.");
    if (action === "folder")
      data.folders.push({
        id: randomUUID(),
        brand: b.brand,
        path,
        name,
        parentId: folder?.id ?? null,
      });
    else {
      if (!String(b.text || "").trim()) throw Error("Digite o conteúdo.");
      data.queue.push({ name: path, brand: b.brand, text: b.text });
    }
  } else {
    const docs = ids.map((id) => data.docs.find((d) => d.id === id));
    if (!docs.length || docs.some((d) => !d))
      throw Error("Documento indisponível.");
    for (const d of docs) {
      if (action === "read") d.readAt = new Date().toISOString();
      if (action === "favorite") d.favorite = Boolean(b.favorite);
    }
  }
}

export function editDocument(doc, text) {
  if (!doc || typeof text !== "string" || !text.trim())
    throw Error("Documento inválido.");
  if (doc.text !== text) {
    doc.synthetic = false;
    delete doc.aiSummary;
  }
  doc.text = text;
  doc.modified = new Date().toISOString();
}

export function queryLibrary(data, options) {
  const {
    folderId,
    brand,
    descendants = true,
    query = "",
    page = 1,
    type = "",
    unread = false,
  } = options;
  const folder = folderId ? data.folders?.find((f) => f.id === folderId) : null;
  if ((folderId && !folder) || (brand && !data.brands.includes(brand)))
    throw Error("Destino indisponível.");
  const normalize = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
  const term = normalize(query).trim();
  const index = Math.max(1, Math.floor(Number(page)) || 1);
  const files = data.docs
    .filter((d) => {
      if (brand && d.brand !== brand) return false;
      if (
        folder &&
        (d.brand !== folder.brand ||
          !(descendants
            ? d.name.startsWith(folder.path + "/")
            : d.folderId === folder.id))
      )
        return false;
      if (unread && d.readAt) return false;
      if (type && d.name.split(".").at(-1).toLowerCase() !== type.toLowerCase())
        return false;
      return (
        !term ||
        normalize(
          [d.name, d.brand, d.text, d.extractedText, ...(d.tags || [])].join(" "),
        ).includes(term)
      );
    })
    .sort(
      (a, b) =>
        String(b.modified || "").localeCompare(a.modified || "") ||
        a.name.localeCompare(b.name, "pt-BR"),
    );
  return {
    folder: folder || null,
    folders: (data.folders || []).filter(
      (f) =>
        f.parentId === (folder?.id ?? null) && (!brand || f.brand === brand),
    ),
    total: files.length,
    page: index,
    pageSize: 7,
    files: files.slice((index - 1) * 7, index * 7),
  };
}
