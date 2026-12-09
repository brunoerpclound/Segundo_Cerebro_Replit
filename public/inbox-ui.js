import { assetUrl, fileIcon, filePreview } from "./file-format.js";

export const fields = [
  ["subject", "Assunto"],
  ["department", "Departamento"],
  ["type", "Tipo"],
];
const allowed = /\.(md|pdf|txt|csv|jpe?g|png)$/i;
const leaf = (name) => name.split("/").at(-1);
const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
const size = (bytes) =>
  new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(
    bytes >= 1e6 ? bytes / 1e6 : bytes >= 1000 ? bytes / 1000 : bytes,
  ) + (bytes >= 1e6 ? " MB" : bytes >= 1000 ? " KB" : " B");
const processingLabels = {
  queued: "Aguardando extração",
  running: "Extraindo conteúdo",
  retry: "Nova tentativa agendada",
  failed: "Extração indisponível · revisão manual",
  protected_pdf: "PDF protegido · revisão manual",
  invalid_pdf: "PDF inválido · revisão manual",
  needs_ocr: "Sem texto extraível · requer OCR",
  partial: "Extração parcial",
  text: "Conteúdo extraído",
};
const aiLabels = {
  quota: "Cota mensal de IA insuficiente · revisão manual",
  no_license: "IA requer uma licença ativa",
  not_configured: "IA indisponível neste ambiente",
  provider_error: "IA indisponível · revisão manual",
  usage_unknown: "IA sem resposta confirmada · revisão manual",
  interrupted: "Processamento interrompido · revisão manual",
};
function processingLabel(job) {
  if (!job) return "";
  if (job.status === "running" && job.outcome) return "Processando com IA";
  if (job.status === "completed") {
    const classification = job.ai?.classification;
    const summary = job.ai?.summary;
    if (classification?.status === "completed" && Object.keys(classification.suggestions).length)
      return "Sugestões do Jev disponíveis";
    if (summary?.status === "completed") return "Resumo disponível";
    return aiLabels[classification?.status] || aiLabels[summary?.status] ||
      processingLabels[job.outcome] || "";
  }
  return processingLabels[job.error] || processingLabels[job.status] || "";
}
let draft;
export function resetInbox() {
  draft = undefined;
}

export function inbox(
  panel,
  { data, save, submit, go, refresh, processing, escape: e, icon },
) {
  draft ??= {
    step: 0,
    text: "",
    files: [],
    brand: data.brands[0],
    destination: "",
    query: "",
    context: "",
  };
  const d = draft;
  let jobs = {};
  const all = [...data.queue, ...data.docs];
  const options = (values, current) =>
    values
      .map(
        (value) =>
          "<option" +
          (current === value ? " selected" : "") +
          ">" +
          e(value) +
          "</option>",
      )
      .join("");
  const metadata = (item, key) =>
    fields
      .map(([field, label]) => {
        const values = [
          ...new Set(
            (data.inboxCatalog || [])
              .filter((x) => x.brand === item.brand && x.field === field)
              .map((x) => x.label),
          ),
        ].sort();
        return `<label>${label}<input name="${field}" maxlength="160" list="${key}-${field}" placeholder="Automático (JEV)" value="${e(item[field] || "")}"><datalist id="${key}-${field}">${options(values)}</datalist></label>`;
      })
      .join("");
  const brand = (value) =>
    '<label>Marca<select name="brand">' +
    options(data.brands, value) +
    "</select></label>";
  const destination = (item, required = false) => {
    const folders = data.folders
      .filter((f) => f.brand === item.brand)
      .sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
    return `<label>Pasta<select name="destination" ${required ? "required" : ""}><option value="" ${required ? "disabled" : ""} ${!item.destination ? "selected" : ""}>Definir durante a classificação</option><option value="root" ${item.destination === "root" ? "selected" : ""}>Raiz da marca</option>${folders.map((f) => `<option value="${e(f.id)}" ${f.id === item.destination ? "selected" : ""}>${e(f.path)}</option>`).join("")}</select></label>`;
  };
  const status = (message) => {
    d.message = message;
    panel.querySelector(".inbox-status").textContent = message;
  };
  const mainFields = () => metadata(d, "inbox-main");
  const row = (item, extra, action) =>
    `<li>${fileIcon(item.name)}<span class="inbox-file-name" title="${e(leaf(item.name))}">${action ? `<button type="button" data-inbox="item" data-id="${e(item.id)}" aria-label="${action} ${e(leaf(item.name))}">${e(leaf(item.name))}</button>` : `<strong>${e(leaf(item.name))}</strong>`}${item.file ? `<small>${size(item.file.size)}</small>` : ""}${item.stage && !item.approvedAt ? `<small class="inbox-processing" data-processing="${e(item.id)}">${processingLabel(jobs[item.id])}</small>` : ""}</span>${extra}</li>`;
  function render() {
    const steps = ["Conteúdo", "Destino", "Revisão"];
    panel.innerHTML = `<div class="inbox-page"><h1>Caixa de Entrada</h1><section class="inbox-wizard" aria-label="Envio para triagem">
      <ol class="inbox-steps">${steps.map((label, i) => `<li ${i === d.step ? 'aria-current="step"' : ""}><span>${i + 1}</span>${label}</li>`).join("")}</ol>
      <form class="inbox-form">${[content, destinations, review][d.step]()}
      <footer>${d.step ? '<button type="button" data-inbox="back">Voltar</button>' : `<strong>${icon("building-2")} ${e(d.brand || "Selecionar marca")}</strong><span class="inbox-folder-hint">${icon("folder")} Selecionar pasta na próxima etapa</span>`}
      <button class="lib-primary">${d.step === 2 ? "Enviar para triagem" : "Continuar"} ${icon("arrow-right")}</button></footer></form>
      <p class="inbox-status" role="status">${e(d.message || "")}</p></section>
      <section class="inbox-funnel"><header><h2>Funil de curadoria</h2><form class="inbox-search"><label class="inbox-search-field">${icon("search")}<input type="search" aria-label="Buscar no funil" placeholder="Buscar no funil" value="${e(d.query)}"></label><button class="lib-primary">Buscar</button></form></header>
      <div class="inbox-columns" id="fila" tabindex="-1" aria-label="Fila de triagem"></div></section></div>`;
    renderFunnel();
  }
  function content() {
    return `<div class="inbox-content"><div class="inbox-editor"><textarea name="text" aria-label="Texto da nota" placeholder="Digite ou cole seu texto aqui...">${e(d.text)}</textarea><div><button type="button" data-inbox="paste">${icon("clipboard")} Colar</button><button type="button" data-inbox="expand" aria-label="Expandir texto" title="Expandir texto">${icon("maximize-2")}</button></div></div>
    <div><label class="inbox-drop"><input type="file" multiple accept=".md,.pdf,.txt,.csv,.jpg,.jpeg,.png">${icon("cloud-upload")}<span><strong>Arraste ou selecione arquivos</strong><small>Até 15 MB por arquivo</small></span></label><ul class="inbox-attachments">${d.files.map((file, i) => row({ name: file.name, file }, `<button type="button" data-inbox="remove" data-index="${i}" aria-label="Remover ${e(file.name)}">${icon("x")}</button>`)).join("")}</ul></div></div>
    <div class="inbox-fields inbox-content-fields"><label>Contexto auxiliar<input name="context" maxlength="4000" value="${e(d.context)}" placeholder="Adicione detalhes para o JEV"></label>${mainFields()}</div>`;
  }
  function destinations() {
    const folders = data.folders.filter(
      (f) =>
        f.brand === d.brand &&
        f.parentId ===
          (data.folders.find((f) => f.id === d.destination)?.id ?? null),
    );
    const current = data.folders.find((f) => f.id === d.destination);
    return `<div class="inbox-destination">${brand(d.brand)}${destination(d)}
      <label>Buscar pasta<input type="search" class="inbox-folder-search" placeholder="Nome ou caminho"></label>
      <div class="inbox-path"><button type="button" data-inbox="folder" data-id="root">Raiz</button>${
        current
          ? data.folders
              .filter(
                (f) =>
                  f.brand === d.brand &&
                  (f.id === current.id ||
                    current.path.startsWith(f.path + "/")),
              )
              .sort((a, b) => a.path.length - b.path.length)
              .map(
                (f) =>
                  `<button type="button" data-inbox="folder" data-id="${e(f.id)}">${e(f.name)}</button>`,
              )
              .join("")
          : ""
      }</div>
      <div class="inbox-folder-list">${folderButtons(folders)}</div>
      <div class="inbox-create"><label>Nome da nova pasta<input name="newFolder" maxlength="160"></label><button type="button" data-inbox="new-folder">Criar pasta</button></div>
      <div class="inbox-create"><label>Nome da nova marca<input name="newBrand" maxlength="160"></label><button type="button" data-inbox="new-brand">Cadastrar marca</button></div></div>`;
  }
  const folderButtons = (folders) =>
    folders
      .map(
        (f) =>
          `<button type="button" data-inbox="folder" data-id="${e(f.id)}">${icon("folder")} ${e(f.path)}</button>`,
      )
      .join("");
  function review() {
    return `<div class="inbox-review">${d.items
      .map(
        (
          item,
          i,
        ) => `<details open data-item="${i}"><summary>${fileIcon(item.name)} <strong>${e(item.name)}</strong> <small>${size(item.file?.size ?? new Blob([item.text]).size)}</small></summary>
    <div class="inbox-fields"><label>Nome<input name="name" required maxlength="160" value="${e(item.name)}"></label>${destination(item)}${metadata(item, "review-" + i)}</div>
    ${item.file ? `<button type="button" data-inbox="preview" data-index="${i}">Prévia</button>` : `<label>Conteúdo da nota<textarea name="text" required>${e(item.text)}</textarea></label>`}
    <label class="inbox-ai-option"><input type="checkbox" name="summaryRequested" ${item.summaryRequested ? "checked" : ""}> Gerar resumo com IA usando a cota do plano</label></details>`,
      )
      .join("")}</div>`;
  }
  function renderFunnel() {
    const query = normalize(d.query.trim());
    const matches = (item) =>
      normalize(
        [
          item.name,
          item.brand,
          item.subject,
          item.department,
          item.type,
          item.context,
          item.text,
        ].join(" "),
      ).includes(query);
    const columns = [
      [
        "classify",
        "A classificar",
        "Destino a definir",
        data.queue.filter((x) => x.stage === "classify"),
        "Classificar",
      ],
      [
        "approval",
        "Para aprovação",
        "Aguardando revisão humana",
        data.queue.filter((x) => x.stage === "approval"),
        "Revisar",
      ],
      [
        "saved",
        "Salvos no acervo",
        "Disponíveis em Pastas",
        data.docs
          .filter((x) => x.approvedAt)
          .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt)),
        "Abrir",
      ],
    ];
    panel.querySelector(".inbox-columns").innerHTML = columns
      .map(([stage, title, sub, list, action]) => {
        const visible = list.filter(matches);
        return `<section class="inbox-column ${stage}"><header><div><h3>${title}</h3><p>${sub}</p></div><strong aria-label="${visible.length} itens">${visible.length}</strong></header><ul>${visible.map((item) => row(item, `${stage === "approval" ? `<button type="button" data-inbox="item" data-id="${e(item.id)}">${action}</button>` : ""}<button type="button" data-inbox="menu" data-id="${e(item.id)}" aria-label="Opções de ${e(leaf(item.name))}">${icon("ellipsis")}</button>`, stage === "approval" ? null : action)).join("") || `<li class="inbox-empty">${query ? "Nenhum resultado" : "Nenhum item nesta etapa"}</li>`}</ul></section>`;
      })
      .join("");
  }
  function dialog(title, content) {
    const box = document.createElement("dialog");
    box.className = "inbox-dialog";
    box.setAttribute("aria-label", title);
    box.innerHTML = `<header><h2>${e(title)}</h2><button type="button" data-close aria-label="Fechar">${icon("x")}</button></header>${content}`;
    panel.querySelector(".inbox-page").append(box);
    box.querySelector("[data-close]").onclick = () => box.close();
    box.addEventListener("close", () => box.remove(), { once: true });
    box.showModal();
    return box;
  }
  async function preview(item) {
    const url = item.asset
      ? assetUrl(item.asset)
      : item.file
        ? URL.createObjectURL(item.file)
        : "";
    try {
      const extension =
        item.extension || item.file?.name.split(".").at(-1).toLowerCase();
      const text =
        item.file && /^(md|txt|csv)$/.test(extension)
          ? await item.file.text()
          : item.text;
      const box = dialog(
        leaf(item.name),
        filePreview({ ...item, extension, text }, url, e),
      );
      if (item.file)
        box.addEventListener("close", () => URL.revokeObjectURL(url), {
          once: true,
        });
    } catch (err) {
      if (item.file) URL.revokeObjectURL(url);
      throw err;
    }
  }
  async function openItem(item, menu) {
    if (item.approvedAt && !menu) return preview(item);
    if (!menu && !jobs[item.id]) {
      const result = await processing().catch(() => null);
      if (!panel.isConnected) return;
      if (result) jobs = result.jobs;
    }
    const ai = jobs[item.id]?.ai;
    const suggestions = ai?.classification?.suggestions || {};
    const reviewItem = { ...item };
    for (const [field, value] of Object.entries(suggestions)) {
      if (reviewItem[field]) continue;
      if (field === "destination" ? data.folders.some(f => f.brand === item.brand && f.id === value)
        : (data.inboxCatalog || []).some(o => o.brand === item.brand && o.field === field && o.label === value))
        reviewItem[field] = value;
    }
    const aiDetails = [aiLabels[ai?.classification?.status], aiLabels[ai?.summary?.status]]
      .filter(Boolean).filter((text, index, list) => list.indexOf(text) === index)
      .map(text => "<p>" + e(text) + "</p>").join("");
    const suggestionNote = Object.keys(suggestions).some(field => reviewItem[field] !== item[field])
      ? "<p>Confira as sugestões do Jev nos campos preenchidos automaticamente.</p>" : "";
    const summary = ai?.summary?.text
      ? '<details class="inbox-ai-summary"><summary>Resumo gerado por IA</summary><p>' +
        e(ai.summary.text) + "</p></details>" : "";
    const available = item.approvedAt
      ? `<button type="button" data-task="folder">Abrir pasta</button>${item.asset ? `<a href="${assetUrl(item.asset, true)}">Baixar original</a>` : '<button type="button" data-task="download">Baixar</button>'}`
      : `<button type="button" data-task="discard">Descartar</button>${item.stage === "approval" ? '<button type="button" data-task="return">Devolver à classificação</button>' : ""}`;
    const box = dialog(
      leaf(item.name),
      menu
        ? `<div class="inbox-dialog-actions"><button type="button" data-task="preview">Prévia</button>${available}</div>`
        : `<form class="inbox-item-form"><p>${e(item.brand)} · ${e(item.context || "Sem contexto auxiliar")}</p>${aiDetails}${suggestionNote}${summary}<div class="inbox-fields"><label>Nome<input name="name" required maxlength="160" value="${e(leaf(item.name))}"></label>${destination(reviewItem, true)}${metadata(reviewItem, "triage")}</div>
      ${item.asset ? '<button type="button" data-task="preview">Prévia do anexo</button>' : `<label>Conteúdo<textarea name="text" required>${e(item.text || "")}</textarea></label>`}
      <div class="inbox-dialog-actions">${available}<button class="lib-primary">${item.stage === "approval" ? "Aprovar no acervo" : "Enviar para aprovação"}</button></div></form>`,
    );
    const report = document.createElement("p");
    report.setAttribute("role", "alert");
    box.append(report);
    box.onclick = async (event) => {
      const button = event.target.closest("[data-task]");
      if (!button || button.disabled) return;
      const task = button.dataset.task;
      button.disabled = true;
      try {
        if (task === "preview") return await preview(item);
        if (task === "folder") return go("pastas", item.folderId || "");
        if (task === "download") {
          const url = URL.createObjectURL(
            new Blob([item.text || ""], { type: "text/plain" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = leaf(item.name);
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          return;
        }
        if (task === "discard" && !confirm("Descartar este item?")) return;
        d.message =
          task === "discard"
            ? "Item descartado."
            : "Item devolvido à classificação.";
        await save("inbox/" + task, { id: item.id });
      } catch (err) {
        report.textContent = err.message;
      } finally {
        button.disabled = false;
      }
    };
    box.onsubmit = async (event) => {
      event.preventDefault();
      const button = event.submitter;
      button.disabled = true;
      const approving = item.stage === "approval";
      try {
        d.message = approving
          ? "Arquivo salvo no acervo."
          : "Item enviado para aprovação.";
        await save(approving ? "inbox/approve" : "inbox/classify", {
          ...Object.fromEntries(new FormData(event.target)),
          id: item.id,
          brand: item.brand,
          context: item.context,
        });
      } catch (err) {
        report.textContent = err.message;
      } finally {
        button.disabled = false;
      }
    };
  }
  function addFiles(files) {
    const valid = [...files].filter(
      (f) => allowed.test(f.name) && f.size > 0 && f.size <= 15_000_000,
    );
    d.files.push(...valid);
    d.items = undefined;
    d.message =
      valid.length !== files.length
        ? "Alguns arquivos foram ignorados. Use os formatos aceitos, com até 15 MB por arquivo."
        : "";
    render();
  }
  panel.oninput = (event) => {
    const input = event.target;
    const group = input.closest("[data-item]");
    if (group && input.name)
      d.items[group.dataset.item][input.name] = input.type === "checkbox" ? input.checked : input.value;
    else if (
      input.closest(".inbox-form") &&
      input.name &&
      !["brand", "destination", "newFolder", "newBrand"].includes(input.name)
    ) {
      d[input.name] = input.value;
      d.items = undefined;
    }
    if (input.matches(".inbox-folder-search")) {
      const query = normalize(input.value);
      const current = data.folders.find((f) => f.id === d.destination);
      panel.querySelector(".inbox-folder-list").innerHTML = folderButtons(
        data.folders.filter(
          (f) =>
            f.brand === d.brand &&
            (query
              ? normalize(f.path).includes(query)
              : f.parentId === (current?.id ?? null)),
        ),
      );
    }
    if (input.matches(".inbox-search input") && !input.value) {
      d.query = "";
      renderFunnel();
    }
  };
  panel.onchange = (event) => {
    const input = event.target;
    if (input.type === "file") addFiles(input.files);
    else if (
      !input.closest("[data-item]") &&
      ["brand", "destination"].includes(input.name)
    ) {
      d[input.name] = input.value;
      if (input.name === "brand") d.destination = "";
      d.items = undefined;
      render();
    }
  };
  panel.ondragover = (event) => {
    if (event.target.closest(".inbox-drop")) event.preventDefault();
  };
  panel.ondrop = (event) => {
    if (!event.target.closest(".inbox-drop")) return;
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  };
  panel.onclick = async (event) => {
    const button = event.target.closest("[data-inbox]");
    if (!button) return;
    const { inbox: action, index, id } = button.dataset;
    try {
      if (action === "back") {
        d.step--;
        render();
      }
      if (action === "remove") {
        d.files.splice(index, 1);
        d.items = undefined;
        render();
      }
      if (action === "folder") {
        d.destination = id;
        d.items = undefined;
        render();
      }
      if (action === "preview") await preview(d.items[index]);
      if (action === "item" || action === "menu")
        await openItem(
          all.find((x) => x.id === id),
          action === "menu",
        );
      if (action === "paste") {
        try {
          d.text += await navigator.clipboard.readText();
          d.items = undefined;
          render();
        } catch {
          status("Use Ctrl+V ou o menu Colar no campo de texto.");
        }
        panel.querySelector("[name=text]").focus();
      }
      if (action === "expand") {
        const box = dialog(
          "Editar texto",
          `<label>Conteúdo<textarea>${e(d.text)}</textarea></label><button type="button" class="lib-primary">Concluir</button>`,
        );
        box.querySelector(".lib-primary").onclick = () => {
          d.text = box.querySelector("textarea").value;
          d.items = undefined;
          box.close();
          render();
          panel.querySelector("[name=text]").focus();
        };
      }
      if (action === "new-brand" || action === "new-folder") {
        const isFolder = action === "new-folder";
        const input = panel.querySelector(
          isFolder ? "[name=newFolder]" : "[name=newBrand]",
        );
        const name = input.value.trim();
        if (!name) return status("Informe um nome.");
        button.disabled = true;
        const next = isFolder
          ? await save(
              "folder",
              {
                brand: d.brand,
                parentId:
                  d.destination === "root" ? null : d.destination || null,
                name,
              },
              { refresh: false },
            )
          : await save("brand", { name }, { refresh: false });
        Object.assign(data, next);
        if (isFolder) {
          const parent = data.folders.find((f) => f.id === d.destination);
          d.destination =
            data.folders.find(
              (f) =>
                f.brand === d.brand &&
                f.path === (parent ? parent.path + "/" + name : name),
            )?.id || "";
        } else {
          d.brand = name;
          d.destination = "";
        }
        d.items = undefined;
        render();
      }
    } catch (err) {
      status(err.message);
    } finally {
      button.disabled = false;
    }
  };
  panel.onsubmit = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.target.matches(".inbox-search")) {
      d.query = event.target.querySelector("input").value;
      renderFunnel();
      return;
    }
    if (!event.target.matches(".inbox-form")) return;
    d.message = "";
    if (d.step === 0 && !d.text.trim() && !d.files.length)
      return status("Digite um texto ou adicione um arquivo.");
    if (d.step === 1 && !d.items) {
      const base = Object.fromEntries(
        ["brand", "destination", "context", ...fields.map(([key]) => key)].map(
          (key) => [key, d[key] || ""],
        ),
      );
      d.items = [
        ...(d.text.trim() ? [{ ...base, name: "Nota.md", text: d.text }] : []),
        ...d.files.map((file) => ({ ...base, name: file.name, file })),
      ];
    }
    if (d.step < 2) {
      d.step++;
      render();
      panel.querySelector(".inbox-form input, .inbox-form select")?.focus();
      return;
    }
    const button = event.submitter;
    const used = new Set(
      [
        ...data.docs,
        ...data.folders,
        ...data.queue.filter((x) => x.destination),
      ].map((x) => JSON.stringify([x.brand, (x.path || x.name).toLowerCase()])),
    );
    for (const item of d.items) {
      if (!item.name.trim() || /[\\/]/.test(item.name))
        return status("Informe nomes válidos, sem barras.");
      if (
        item.file &&
        item.name.split(".").at(-1).toLowerCase() !==
          item.file.name.split(".").at(-1).toLowerCase()
      )
        return status("Preserve a extensão original dos anexos.");
      if (!item.destination) continue;
      const folder = data.folders.find(
        (f) => f.id === item.destination && f.brand === item.brand,
      );
      if (!folder && item.destination !== "root")
        return status("Escolha um destino válido.");
      const path = folder
        ? folder.path + "/" + item.name.trim()
        : item.name.trim();
      const key = JSON.stringify([item.brand, path.toLowerCase()]);
      if (used.has(key))
        return status("Já existe um item com esse nome no destino: " + path);
      used.add(key);
    }
    button.disabled = true;
    status("Enviando conteúdos…");
    try {
      await submit(d.items, (d.requestId ??= crypto.randomUUID()), (percent) =>
        status(
          percent === 100
            ? "Validando envio…"
            : "Enviando conteúdos… " + percent + "%",
        ),
      );
      draft = {
        step: 0,
        text: "",
        files: [],
        brand: d.brand,
        destination: "",
        context: "",
        query: "",
        message: "Itens enviados para triagem.",
      };
      refresh();
    } catch (err) {
      status(err.message);
    } finally {
      button.disabled = false;
    }
  };
  render();
  async function pollProcessing() {
    if (!panel.isConnected) return;
    let delay = 2000;
    try {
      const result = await processing();
      if (!result || !panel.isConnected) return;
      jobs = result.jobs;
      panel.querySelectorAll("[data-processing]").forEach(label => {
        label.textContent = processingLabel(jobs[label.dataset.processing]);
      });
      if (!Object.values(jobs).some(job =>
        ["queued", "running", "retry"].includes(job.status))) return;
    } catch {
      delay = 6000;
    }
    setTimeout(pollProcessing, delay);
  }
  if (data.queue.length) void pollProcessing();
}
