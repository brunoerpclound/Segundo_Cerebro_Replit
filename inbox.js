import { randomUUID } from "node:crypto";

export const formats = {
  md: "text/plain",
  txt: "text/plain",
  csv: "text/plain",
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
const limit = 15_000_000;
const clean = (value) => (typeof value === "string" ? value.trim() : "");
const require = (ok, message) => {
  if (!ok) throw Error(message);
};

export function changeInboxCatalog(data, input) {
  const { brand, field, action, id } = input;
  require(data.brands.includes(brand), "Marca inválida.");
  require(["subject", "department", "type"].includes(field), "Campo inválido.");
  require(["create", "rename", "delete"].includes(action), "Ação inválida.");
  const entries = (data.inboxCatalog ??= []);
  const index = entries.findIndex(
    (entry) =>
      entry.id === id && entry.brand === brand && entry.field === field,
  );
  if (action !== "create") require(index !== -1, "Opção indisponível.");
  if (action === "delete") {
    entries.splice(index, 1);
    return;
  }
  const label = clean(input.label);
  const key = (value) => value.normalize("NFKC").toLocaleLowerCase("pt-BR");
  require(label &&
    label.length <= 160 &&
    !/[\x00-\x1f]/.test(label), "Digite um nome de até 160 caracteres.");
  require(key(label) !==
    key("Automático (JEV)"), "Esse nome é reservado para a opção automática.");
  require(!entries.some(
    (entry, i) =>
      i !== index &&
      entry.brand === brand &&
      entry.field === field &&
      key(entry.label) === key(label),
  ), "Já existe uma opção com esse nome.");
  if (action === "rename") entries[index].label = label;
  else entries.push({ id: randomUUID(), brand, field, label });
}

export function prepareQueue(data) {
  let changed = false;
  for (const item of data.queue) {
    if (item.id && item.stage) continue;
    item.id ??= randomUUID();
    const path = item.name.split("/").slice(0, -1).join("/");
    const folder = data.folders.find(
      (f) => f.brand === item.brand && f.path === path,
    );
    item.stage = !path || folder ? "approval" : "classify";
    item.destination = folder?.id ?? (path ? null : "root");
    changed = true;
  }
  return changed;
}

function describe(data, input, item) {
  const name = clean(input.name);
  const brand = input.brand;
  const destination = input.destination || null;
  const folder = data.folders.find(
    (f) => f.id === destination && f.brand === brand,
  );
  require(name &&
    name.length <= 160 &&
    name !== "." &&
    name !== ".." &&
    !/[\\/\x00-\x1f]/.test(name), "Informe um nome válido, sem barras.");
  require(data.brands.includes(brand) &&
    (!destination || destination === "root" || folder), "Destino inválido.");
  if (item.asset || item.upload)
    require(name.split(".").at(-1).toLowerCase() ===
      item.extension, "Preserve a extensão original do anexo.");
  return {
    brand,
    destination,
    name: folder ? folder.path + "/" + name : name,
    context: clean(input.context).slice(0, 4000),
    subject: clean(input.subject).slice(0, 160),
    department: clean(input.department).slice(0, 160),
    type: clean(input.type).slice(0, 160),
  };
}

function checkName(data, item) {
  if (!item.destination) return;
  require(![
    ...data.docs,
    ...data.folders,
    ...data.queue.filter((q) => q.destination),
  ].some(
    (d) =>
      d.id !== item.id &&
      d.brand === item.brand &&
      (d.path || d.name).toLowerCase() === item.name.toLowerCase(),
  ), "Esse nome já existe no destino.");
}

export async function submitInbox(data, body, files) {
  require(/^[a-f0-9-]{36}$/i.test(body.requestId || "") &&
    Array.isArray(body.items) &&
    body.items.length > 0, "Envio inválido.");
  const assets = [];
  for (const [index, input] of body.items.entries()) {
    const item = { id: randomUUID(), created: new Date().toISOString() };
    const file = files.get("file-" + index);
    if (file) {
      const extension = file.name.split(".").at(-1).toLowerCase();
      require(file.name.includes(".") &&
        Object.hasOwn(formats, extension) &&
        file.size > 0 &&
        file.size <= limit, "Selecione um arquivo aceito de até 15 MB.");
      const bytes = Buffer.from(await file.arrayBuffer());
      require(extension !== "pdf" ||
        bytes.subarray(0, 5).toString() === "%PDF-", "PDF inválido.");
      require(extension !== "png" ||
        bytes.subarray(0, 8).toString("hex") ===
          "89504e470d0a1a0a", "PNG inválido.");
      require(!["jpg", "jpeg"].includes(extension) ||
        bytes.subarray(0, 3).toString("hex") === "ffd8ff", "JPEG inválido.");
      Object.assign(item, { asset: item.id, extension, bytes: file.size });
      if (formats[extension] === "text/plain")
        item.text = bytes.toString("utf8");
      assets.push({ id: item.id, bytes: bytes.toString("base64") });
    } else {
      item.text = clean(input.text);
      require(item.text &&
        Buffer.byteLength(item.text) <= limit, "Digite uma nota de até 15 MB.");
    }
    Object.assign(item, describe(data, input, item));
    if (input.summaryRequested === true) item.summaryRequested = true;
    checkName(data, item);
    item.stage = item.destination ? "approval" : "classify";
    data.queue.push(item);
  }
  return assets;
}

export function changeInbox(data, action, body) {
  const index = data.queue.findIndex((item) => item.id === body.id);
  require(index >= 0, "Item indisponível. Atualize a fila.");
  const item = data.queue[index];
  if (action === "discard") {
    data.queue.splice(index, 1);
    return item.asset;
  }
  if (action === "return") {
    require(item.stage === "approval", "Item fora de revisão.");
    item.stage = "classify";
    item.destination = null;
    return;
  }
  const updated = { ...item, ...describe(data, body, item) };
  if (typeof body.text === "string" && !item.asset) {
    require(clean(body.text) &&
      Buffer.byteLength(body.text) <= limit, "Digite uma nota de até 15 MB.");
    updated.text = body.text;
  }
  require(updated.destination, "Escolha uma pasta ou a raiz da marca.");
  checkName(data, updated);
  updated.stage = "approval";
  if (action === "classify") data.queue[index] = updated;
  if (action === "approve") {
    require(item.stage === "approval", "Classifique o item primeiro.");
    data.queue.splice(index, 1);
    data.docs.push({
      ...updated,
      approvedAt: new Date().toISOString(),
      modified: new Date().toISOString(),
    });
  }
}
