import {
  fileIcon,
  fileKind,
  fileKinds,
  folderFileIcon,
  assetUrl,
  filePreview,
} from "./file-format.js";
import { marked } from "./marked.esm.js";
const format = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});
const compare = new Intl.Collator("pt-BR", {
  numeric: true,
  sensitivity: "base",
}).compare;
const normal = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
const featured = [
  "01_Youtime",
  "02_Clientes",
  "03_Marketing",
  "04_Financeiro",
  "05_Projetos",
];
const size = (n) => {
  const unit = n >= 1e9 ? 1e9 : n >= 1e6 ? 1e6 : 1e3;
  return (
    format.format(n / unit) +
    " " +
    { 1000: "KB", 1000000: "MB", 1000000000: "GB" }[unit]
  );
};
const kind = (d) => fileKind(d.name);
function glassFolder(type) {
  const mark = type ? folderFileIcon(type) : "";
  return (
    '<span aria-hidden="true" class="glass-folder"><span>' +
    mark +
    "</span></span>"
  );
}
const safeTags = new Set(
  "H1 H2 H3 H4 H5 H6 P BR UL OL LI STRONG EM BLOCKQUOTE CODE PRE HR TABLE THEAD TBODY TR TH TD".split(
    " ",
  ),
);
const options = {
  selected: null,
  query: "",
  quick: "Todos",
  sort: "modified",
  reverse: true,
  page: 1,
  all: false,
  list: false,
  az: true,
  brand: "",
  period: "",
  type: "",
};
let filters = { ...options },
  checks = new Set(),
  searchTimer;
export function snapshot() {
  return { ...filters, scroll: window.scrollY };
}
export function restore(value) {
  clearTimeout(searchTimer);
  filters = { ...options, ...value };
  checks = new Set();
}
function markdown(source) {
  const template = document.createElement("template");
  template.innerHTML = marked.parse(source);
  for (const el of [...template.content.querySelectorAll("*")]) {
    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT"].includes(el.tagName)) {
      el.remove();
      continue;
    }
    if (!safeTags.has(el.tagName)) {
      el.replaceWith(...el.childNodes);
      continue;
    }
    for (const prop of [...el.attributes]) el.removeAttribute(prop.name);
  }
  return template.innerHTML;
}

export function explorer(
  root,
  {
    data,
    view,
    folder,
    go,
    save,
    showGraph,
    initialPreview,
    refresh,
    escape: esc,
    icon,
    error,
  },
) {
  const folders = data.folders || [],
    docs = data.docs || [],
    indexed = new Map(folders.map((f) => [f.id, f]));
  const current = indexed.get(folder),
    isRoot = view === "pastas" && !current;
  const inside = (d, f) =>
    !f ||
    (d.brand === f.brand &&
      (d.name === f.path || d.name.startsWith(f.path + "/")));
  const unread = (d) => !d.readAt;
  const label = (f) =>
    isRoot
      ? f.name === "01_Youtime"
        ? "Youtime"
        : f.name.replace(/^\d+_/, "").replaceAll("_", " ")
      : f.name;
  const iconButton = (id, asset, title) =>
    `<button type="button" data-lib="${id}" aria-label="${title}" title="${title}">${icon(asset)}</button>`;
  const rank = (f) => {
    const i = featured.indexOf(f.name);
    return i >= 0 ? i : 99;
  };
  const roots = folders
    .filter((f) => !f.parentId)
    .sort((a, b) => rank(a) - rank(b) || compare(a.name, b.name));
  // Destaques podem apontar para uma pasta interna sem duplicá-la no acervo.
  const highlights = featured
    .map((name) =>
      folders.find((f) => f.brand === "Empresa de exemplo" && f.name === name),
    )
    .filter(Boolean);
  const featuredFolders = [...new Set([...highlights, ...roots])].slice(0, 5);
  const currentDocs = docs.filter((d) => inside(d, current));
  let selected = indexed.get(filters.selected);
  if (isRoot && !selected && filters.selected !== false)
    selected = featuredFolders[0];
  const base =
    view === "recentes"
      ? docs.filter((d) => d.readAt)
      : view === "favoritos"
        ? docs.filter((d) => d.favorite)
        : isRoot
          ? docs.filter((d) => filters.query || inside(d, selected))
          : currentDocs.filter(
              (d) => filters.query || d.folderId === current?.id,
            );
  const kinds = ["Todos", "Novos", "Markdown", "Imagens", "PDF"];
  const matches = normal(filters.query.trim());
  const sortKey = (d) =>
    filters.sort === "name"
      ? d.name
      : filters.sort === "kind"
        ? kind(d)
        : filters.sort === "bytes"
          ? d.bytes
          : view === "recentes" && !d.modified
            ? d.readAt
            : d.modified || "";
  const rows = base
    .filter(
      (d) =>
        (!matches ||
          normal(
            [d.name, d.brand, d.text, d.extractedText, ...(d.tags || [])].join(" "),
          ).includes(matches)) &&
        (!filters.brand || d.brand === filters.brand) &&
        (!filters.type || kind(d) === filters.type) &&
        (!filters.period ||
          (d.modified &&
            Date.now() - Date.parse(d.modified) <
              Number(filters.period) * 86400000)) &&
        (filters.quick === "Todos" ||
          (filters.quick === "Novos"
            ? unread(d)
            : kind(d) ===
              (filters.quick === "Imagens" ? "Imagem" : filters.quick))),
    )
    .sort((a, b) => {
      const av =
        view === "recentes" && filters.sort === "modified"
          ? a.readAt
          : sortKey(a);
      const bv =
        view === "recentes" && filters.sort === "modified"
          ? b.readAt
          : sortKey(b);
      return (
        (filters.reverse ? -1 : 1) *
          (typeof av === "number" ? av - bv : compare(av, bv)) ||
        compare(a.name, b.name)
      );
    });
  const pages = Math.max(1, Math.ceil(rows.length / 7));
  filters.page = Math.min(filters.page, pages);
  const offset = (filters.page - 1) * 7;
  const shown = rows.slice(offset, offset + 7);
  const trail = [];
  for (let f = current; f; f = indexed.get(f.parentId)) trail.unshift(f);
  function card(f) {
    const files = docs.filter((d) => inside(d, f)),
      fresh = files.filter(unread).length;
    const pending = data.queue.filter((item) => inside(item, f)).length;
    const direct = folders.filter((d) => d.parentId === f.id).length;
    const byKind = Object.groupBy(files, kind);
    const hasImages = Boolean(byKind.Imagem);
    const counts = Object.entries(byKind).sort(
      (a, b) => b[1].length - a[1].length,
    );
    const predominantType =
      counts[0] && counts[0][1].length !== (counts[1]?.[1].length || 0)
        ? counts[0][0]
        : null;
    const type = hasImages ? "Imagem" : predominantType;
    return `<div class="folder-card ${hasImages ? "has-images" : ""} ${pending ? "pending" : ""} ${fresh ? "fresh" : ""} ${selected?.id === f.id && isRoot ? "picked" : ""}">
      <button type="button" class="folder-open" data-open="${f.id}" title="${esc(f.name)} · ${type || "Pasta"}${pending ? " · " + pending + " em triagem" : ""}">${glassFolder(type, icon)}<strong>${esc(label(f))}</strong></button>
      <button type="button" class="folder-stats" ${isRoot ? "data-select" : "data-open"}="${f.id}" aria-label="${isRoot ? "Selecionar" : "Abrir"} ${esc(f.name)}">${icon("folder")}${direct} ${icon("file-text")}${files.length} <span>· ${size(files.reduce((sum, d) => sum + d.bytes, 0))}</span></button>
      ${pending ? `<span class="pending-mark" role="img" aria-label="${pending} em triagem" title="${pending} em triagem">!</span>` : ""}
      ${fresh ? `<span class="folder-new" aria-label="${fresh === 1 ? "1 novo" : fresh + " novos"}">${isRoot ? (fresh === 1 ? "1 novo" : fresh + " novos") : "●"}</span>` : ""}</div>`;
  }
  const sortHead = (key, title) =>
    `<th ${filters.sort === key ? 'aria-sort="' + (filters.reverse ? "descending" : "ascending") + '"' : ""}><button type="button" data-sort="${key}">${title}${filters.sort === key ? (filters.reverse ? " ↓" : " ↑") : ""}</button></th>`;
  const redraw = (scroll = window.scrollY) => {
    explorer(root, {
      data,
      view,
      folder,
      go,
      save,
      showGraph,
      refresh,
      escape: esc,
      icon,
      error,
    });
    window.scrollTo(0, scroll);
  };
  root.innerHTML = `<div class="library">
    ${current ? `<div class="crumb"><button data-open="">Pastas</button>${trail.map((f) => icon("chevron-right") + (f === current ? "<span>" + esc(f.name) + "</span>" : '<button data-open="' + f.id + '">' + esc(f.name) + "</button>")).join("")}</div>` : ""}
    <div class="library-title">${current ? `<button type="button" data-open="${current.parentId || ""}" aria-label="Pasta anterior">${icon("arrow-left")}</button>` : ""}<h1>${esc(current?.name || (isRoot ? "Caixa de entrada" : view === "recentes" ? "Recentes" : "Favoritos"))}</h1><span>${format.format(view === "pastas" ? currentDocs.length : base.length)} arquivos</span></div>
    <div class="library-tools"><label class="library-search">${icon("search")}<input type="search" aria-label="Buscar arquivos" value="${esc(filters.query)}" placeholder="${current ? "Buscar nesta pasta" : "Buscar por nome, pasta, tag ou conteúdo"}"><kbd>Ctrl K</kbd></label>
      ${view === "pastas" ? `<button class="lib-primary" data-lib="new-file" aria-label="Novo arquivo">${icon("file-plus")}<span>Novo arquivo</span></button><button class="lib-outline" data-lib="new-folder" aria-label="Nova pasta">${icon("folder-plus")}<span>Nova pasta</span></button>` : ""}</div>
    ${
      view === "pastas"
        ? `<div class="lib-bar"><h2>${current ? "Subpastas" : "Pastas"} ${current ? "<small>" + folders.filter((f) => f.parentId === current.id).length + "</small>" : ""}</h2><div>${current ? '<button data-lib="az">A–Z ' + (filters.az ? "↓" : "↑") + "</button>" + iconButton("layout", filters.list ? "layout-grid" : "list", "Alternar grade e lista") : `<button data-lib="all">${filters.all ? "Mostrar destaques" : "Ver todas"} ${icon("arrow-right")}</button>`}</div></div>
    <div class="folder-grid ${current ? "compact" : ""} ${filters.list && current ? "folder-list" : ""}">${(current ? folders.filter((f) => f.parentId === current.id).sort((a, b) => (filters.az ? 1 : -1) * compare(a.name, b.name)) : filters.all ? roots : featuredFolders).map(card).join("") || "<p>Nenhuma subpasta.</p>"}</div>`
        : ""
    }
    <div class="lib-bar file-toolbar"><div>${isRoot && selected && !filters.query ? `<button data-lib="clear-selection" aria-label="Mostrar todos os arquivos">${icon("arrow-left")}</button><span>Pastas / <b>${esc(label(selected))}</b> <small>${base.length} arquivos</small></span>` : "<h2>Arquivos <small>" + rows.length + "</small></h2>"}</div>
      <div class="quick">${kinds.map((k) => `<button type="button" data-quick="${k}" aria-pressed="${filters.quick === k}">${k}${k === "Novos" ? " " + base.filter(unread).length : ""}</button>`).join("")}${iconButton("filters", "sliders-horizontal", "Filtros adicionais")}</div></div>
    <div data-bulk hidden><button data-lib="bulk">Adicionar seleção aos favoritos</button></div>
    ${
      rows.length
        ? `<div class="file-table"><table><thead><tr><th><input type="checkbox" data-check-all aria-label="Selecionar página"></th>${sortHead("name", "Nome")}${sortHead("kind", "Tipo")}${sortHead("modified", "Modificado")}${sortHead("bytes", "Tamanho")}<th aria-label="Ações"></th></tr></thead>
    <tbody>${shown
      .map(
        (
          d,
        ) => `<tr class="${unread(d) ? "new-file" : ""}"><td><input type="checkbox" data-check="${d.id}" aria-label="Selecionar ${esc(d.name)}" ${checks.has(d.id) ? "checked" : ""}></td>
    <td><button class="file-name${kind(d) === "Imagem" ? " image-file" : ""}" data-preview="${d.id}" title="${esc(d.name)}">${fileIcon(d.name)}<span>${esc(d.name.split("/").at(-1))}</span>${unread(d) ? '<span class="file-dot" aria-label="Novo">●</span>' : ""}</button></td>
    <td>${kind(d)}</td><td>${d.modified ? date.format(new Date(d.modified)) : "—"}</td><td>${size(d.bytes)}</td><td><button class="eye" type="button" data-preview="${d.id}" aria-label="Prévia">${icon("eye")}</button><button type="button" data-menu="${d.id}" aria-label="Mais ações">${icon("ellipsis")}</button></td></tr>`,
      )
      .join("")}</tbody></table>
    ${pages > 1 ? `<footer><small>${offset + 1}–${offset + shown.length} de ${rows.length} arquivos</small><div><button data-page="${filters.page - 1}" aria-label="Anterior" ${filters.page === 1 ? "disabled" : ""}>‹</button><span>${filters.page} / ${pages}</span><button data-page="${filters.page + 1}" aria-label="Próxima" ${filters.page === pages ? "disabled" : ""}>›</button></div></footer>` : ""}</div>`
        : `<div class="file-empty"><p>${filters.query || filters.quick !== "Todos" || filters.brand || filters.period || filters.type ? "Nenhum resultado para os filtros atuais." : current ? "Esta pasta está vazia." : "Nenhum arquivo nesta lista."}</p>${filters.query || filters.quick !== "Todos" || filters.brand || filters.period || filters.type ? '<button data-quick="Todos" data-clear>Limpar busca e filtros</button>' : current ? '<button data-lib="new-file">Novo arquivo</button>' : ""}</div>`
    }</div>`;
  const search = root.querySelector("input[type=search]");
  search.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      filters.query = search.value;
      filters.page = 1;
      checks.clear();
      redraw();
      root.querySelector("input[type=search]").focus({ preventScroll: true });
    }, 300);
  };
  function dialog(title, content, submit, drawer = false) {
    const previous = document.activeElement;
    const el = document.createElement("dialog");
    el.className = drawer ? "library-dialog drawer" : "library-dialog";
    el.innerHTML = `<header><h2>${esc(title)}</h2>${iconButton("close", "x", "Fechar")}</header>${content}`;
    root.querySelector(".library").append(el);
    el.onclick = (e) => {
      if (e.target === el || e.target.closest("[data-lib=close]")) el.close();
    };
    el.onclose = () => {
      el.remove();
      if (previous.isConnected) previous.focus({ preventScroll: true });
    };
    if (submit)
      el.onsubmit = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const button = e.submitter;
        button.disabled = true;
        try {
          await submit(Object.fromEntries(new FormData(e.target)));
          el.close();
        } catch (err) {
          el.querySelector("[role=alert]").textContent = err.message;
          button.disabled = false;
        }
      };
    el.showModal();
    return el;
  }
  const form = (body) =>
    "<form>" +
    body +
    '<p role="alert"></p><button class="lib-primary">Confirmar</button></form>';
  const select = (name, list, value = "") =>
    `<select name="${name}"><option value="">Todos</option>${list.map((v) => `<option ${v === value ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
  async function preview(d) {
    const summary = d.aiSummary
      ? '<details><summary>Resumo gerado por IA</summary><p style="white-space:pre-wrap">' + esc(d.aiSummary) + "</p></details>"
      : "";
    const opener = document.activeElement?.classList.contains("eye")
      ? ".eye"
      : ".file-name";
    const el = d.asset
      ? dialog(
          d.name.split("/").at(-1),
          filePreview(d, assetUrl(d.asset), esc) + summary +
            '<p><a href="' +
            assetUrl(d.asset, true) +
            '">Baixar original</a></p>',
          undefined,
          true,
        )
      : dialog(
          d.name.split("/").at(-1),
          `<p class="document-path">${esc(d.brand + " / " + d.name)}</p>${d.synthetic ? "<p>Exemplo</p>" : ""}${summary}<div class="document-body">${markdown(d.text || "")}</div><details><summary>Editar conteúdo</summary>${form('<label>Conteúdo<textarea name="text" required>' + esc(d.text || "") + "</textarea></label>")}</details>`,
          (b) => save("edit", { id: d.id, ...b }),
          true,
        );
    try {
      await save("read", { id: d.id }, { refresh: false });
    } catch (err) {
      error(err.message);
    }
    el.addEventListener("close", () => {
      const scroll = window.scrollY;
      refresh();
      window.scrollTo(0, scroll);
      document
        .querySelector(`.library ${opener}[data-preview="${CSS.escape(d.id)}"]`)
        ?.focus({ preventScroll: true });
    });
  }
  const updateBulk = () => {
    root.querySelector("[data-bulk]").hidden = !checks.size;
    const all = root.querySelector("[data-check-all]");
    if (all)
      all.checked = shown.length > 0 && shown.every((d) => checks.has(d.id));
  };
  updateBulk();
  root.onchange = (e) => {
    if (e.target.matches("[data-check]")) {
      if (e.target.checked) checks.add(e.target.dataset.check);
      else checks.delete(e.target.dataset.check);
    }
    if (e.target.matches("[data-check-all]"))
      for (const check of root.querySelectorAll("[data-check]")) {
        check.checked = e.target.checked;
        if (check.checked) checks.add(check.dataset.check);
        else checks.delete(check.dataset.check);
      }
    updateBulk();
  };
  root.onclick = async (e) => {
    const btn = e.target.closest("button");
    if (!btn || (btn.form && btn.type === "submit") || !root.contains(btn))
      return;
    const {
      open,
      select: pick,
      quick,
      sort,
      page,
      menu,
      preview: id,
      lib,
    } = btn.dataset;
    const documentId = menu ?? id,
      d = docs.find((x) => x.id === documentId);
    try {
      if (open !== undefined) return go("pastas", open);
      if (id && d) return await preview(d);
      if (menu && d) {
        const external = /^https:\/\/drive\.google\.com\//.test(
          d.driveUrl || "",
        )
          ? '<a href="' +
            esc(d.driveUrl) +
            '" target="_blank" rel="noopener">Abrir no Google Drive</a>'
          : "";
        const el = dialog(
          "Ações do arquivo",
          `<div class="file-actions"><button data-item="preview">Abrir prévia</button><button data-item="favorite">${d.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}</button><button data-item="graph">Abrir no Grafo</button>${external}</div>`,
        );
        el.querySelector(".file-actions").onclick = async (event) => {
          const action = event.target.dataset.item;
          if (!action) return;
          el.close();
          try {
            if (action === "preview") await preview(d);
            if (action === "favorite")
              await save("favorite", { id: d.id, favorite: !d.favorite });
            if (action === "graph") showGraph(d);
          } catch (err) {
            error(err.message);
          }
        };
        return;
      }
      if (lib === "new-folder" || lib === "new-file") {
        const dest = current || selected;
        const brand = dest?.brand || data.brands[0];
        const isFile = lib === "new-file";
        if (!brand) return error("Cadastre uma marca antes de criar conteúdo.");
        dialog(
          isFile ? "Novo arquivo" : "Nova pasta",
          form(
            `<p>Destino: ${esc(brand + (dest ? " / " + dest.path : ""))}</p><label>Nome<input name="name" maxlength="160" required></label>${isFile ? '<label>Conteúdo<textarea name="text" required></textarea></label>' : ""}`,
          ),
          async (b) => {
            await save(isFile ? "submit-file" : "folder", {
              ...b,
              brand,
              parentId: dest?.id ?? null,
            });
            if (isFile) error("Arquivo enviado para triagem.");
          },
        );
        return;
      }
      if (lib === "filters") {
        dialog(
          "Filtros adicionais",
          form(
            `<label>Marca${select("brand", data.brands, filters.brand)}</label><label>Formato${select("type", fileKinds, filters.type)}</label><label>Modificado<select name="period"><option value="">Qualquer data</option>${[7, 30, 90].map((n) => `<option value="${n}" ${filters.period == n ? "selected" : ""}>Últimos ${n} dias</option>`).join("")}</select></label>`,
          ),
          (b) => {
            Object.assign(filters, b, { page: 1 });
            checks.clear();
            redraw();
          },
        );
        return;
      }
      if (lib === "bulk") {
        const ids = [...checks];
        await save("favorite", { ids, favorite: true }, { refresh: false });
        checks.clear();
        refresh();
        return;
      }
      if (pick) {
        filters.selected = pick;
        filters.page = 1;
        checks.clear();
      }
      if (quick) {
        filters.quick = quick;
        filters.page = 1;
        checks.clear();
        if (quick === "Todos")
          Object.assign(filters, { brand: "", period: "", type: "" });
        if (btn.hasAttribute("data-clear")) filters.query = "";
      }
      if (sort) {
        filters.reverse =
          filters.sort === sort ? !filters.reverse : sort === "modified";
        filters.sort = sort;
        filters.page = 1;
      }
      if (page) filters.page = Number(page);
      if (lib === "all") filters.all = !filters.all;
      if (lib === "az") filters.az = !filters.az;
      if (lib === "layout") filters.list = !filters.list;
      if (lib === "clear-selection") {
        filters.selected = false;
        filters.page = 1;
      }
      if (pick || quick || sort || page || (lib && lib !== "close")) redraw();
    } catch (err) {
      error(err.message);
    }
  };
  const requested = docs.find((doc) => doc.id === initialPreview);
  if (requested) void preview(requested).catch((err) => error(err.message));
}
