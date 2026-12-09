import { inboxSettings } from "./inbox-settings.js";
import { platformAdmin } from "./platform-admin.js";
import { mountEnrichment } from "./enrichment-ui.js";
import { mcpSettings } from "./mcp-settings.js";
import { dashboard } from "./dashboard.js";
import { inbox, resetInbox } from "./inbox-ui.js";
import { explorer, snapshot, restore } from "./library-ui.js";
import { mountNeuralGraph } from "./neural-graph.js";
const main = document.querySelector("main");
const escape = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name) => '<i style="mask-image:url(/' + name + '.svg)"></i>';
const logo = "<strong>" + icon("brain-circuit") + "Segundo Cérebro</strong>";
const theme =
  '<button data-action="theme">' + icon("moon") + "Claro / Escuro</button>";
let state,
  tab = 0,
  graph,
  selected = 0,
  timer;
applyTheme();
function error(message) {
  const out = document.querySelector("output");
  out.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => (out.textContent = ""), 4500);
}
async function api(action, body = {}) {
  const response = await fetch("/api/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, rev: state?.rev }),
  });
  const result = await response.json();
  if (response.status === 401 && result.error === "Conclua seu cadastro.") {
    location.assign("/cadastro/");
    return;
  }
  if (response.status === 401) {
    state = null;
    resetInbox();
    login();
    return;
  }
  if (response.status === 409 && action !== "state") state = await api("state");
  if (!response.ok) throw Error(result.error);
  return result;
}
function login() {
  main.innerHTML =
    '<div class="login"><section><h1>Sua memória digital,<br><em>em um só lugar.</em></h1><p>Guarde documentos, conecte ideias e encontre as decisões que deram origem a cada projeto.</p><div class="benefits">✓  Organização por marcas　　 ✓  Grafo interativo</div>' +
    theme +
    '</section><form id="access">' +
    logo +
    "<h2>" +
    "Acesse sua conta" +
    "</h2>" +
    '<label>E-mail<input type="email" name="email" required></label><label>Senha<input type="password" name="password" minlength="8" required></label><button class="primary">' +
    'Entrar →</button><div id="google-login"></div><a href="/cadastro/">Cadastrar</a></form></div>';
  api("onboarding/status")
    .then((status) => {
      const target = document.querySelector("#google-login");
      if (target && status.google)
        target.innerHTML = '<a href="/auth/google/login">Entrar com Google</a>';
    })
    .catch(() => {});
  if (new URLSearchParams(location.search).has("vincular"))
    error("Entre com sua senha e vincule o Google em Configurações.");
}
const destinations = [
  [0, "caixa", "Caixa de Entrada", "inbox"],
  [1, "pastas", "Pastas", "folder"],
  [2, "grafo", "Grafo", "network"],
  [3, "dashboard", "Dashboard", "chart-column"],
  [6, "recentes", "Recentes", "clock"],
  [7, "favoritos", "Favoritos", "star"],
  [4, "configuracoes", "Configurações", "settings"],
];
let folder = "",
  graphId,
  pendingPreview;
function locationRoute() {
  const params = new URLSearchParams(location.search);
  tab = destinations.find((d) => d[1] === params.get("aba"))?.[0] ?? 0;
  folder = params.get("pasta") || "";
  graphId = params.get("arquivo");
}
function go(view, id = "", options = {}) {
  history.replaceState(snapshot(), "");
  restore();
  const params = new URLSearchParams({ aba: view, ...options });
  if (id) params.set(view === "grafo" ? "arquivo" : "pasta", id);
  history.pushState({}, "", "?" + params);
  locationRoute();
  render();
  window.scrollTo(0, 0);
  if (options.secao === "fila") document.querySelector("#fila")?.focus();
  if (options.secao === "integracoes")
    document.querySelector("#drive-settings")?.focus();
}
window.addEventListener("popstate", () => {
  restore(history.state);
  locationRoute();
  render();
  window.scrollTo(0, history.state?.scroll || 0);
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    if (![1, 6, 7].includes(tab)) return;
    e.preventDefault();
    main.querySelector(".library-search input")?.focus();
  }
});
function applyTheme() {
  const preferred =
    state?.theme ||
    localStorage.theme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.body.classList.toggle("dark", preferred === "dark");
}
function render() {
  graph?.destroy();
  graph = null;
  if (!state) return login();
  applyTheme();
  const links = destinations.map(
    ([id, url, name, asset]) =>
      '<a href="?aba=' +
      url +
      '" data-view="' +
      url +
      '" ' +
      (tab === id ? 'aria-current="page"' : "") +
      ">" +
      icon(asset) +
      "<span>" +
      name +
      "</span></a>",
  );
  main.innerHTML =
    '<div class="workspace' +
    (tab === 3 ? " dashboard-workspace" : "") +
    '"><header class="workspace-header"><strong>' +
    icon("layers") +
    'Segundo Cérebro</strong><nav id="workspace-navigation" aria-label="Navegação principal"><div>' +
    links.slice(0, 4).join("") +
    "</div><div>" +
    links.slice(4).join("") +
    '</div></nav><div class="workspace-tools"><button type="button" data-action="theme" aria-label="' +
    (document.body.classList.contains("dark")
      ? "Ativar tema claro"
      : "Ativar tema escuro") +
    '">' +
    icon(document.body.classList.contains("dark") ? "sun" : "moon") +
    "</button>" +
    (tab === 3
      ? '<button type="button" class="dashboard-menu" aria-label="Menu de navegação" aria-expanded="false" aria-controls="workspace-navigation">' +
        icon("menu") +
        "</button>"
      : "") +
    '</div></header><div id="panel" class="workspace-content"></div></div>';
  mountEnrichment(main, () => state, async (body) => {
    const next = await api("enrichment", body);
    if (!next) throw Error("Entre novamente.");
    state = next;
  }, render, escape, icon);
  const menu = main.querySelector(".dashboard-menu");
  if (menu) {
    menu.onclick = () => {
      menu.setAttribute(
        "aria-expanded",
        String(menu.getAttribute("aria-expanded") === "false"),
      );
    };
    menu.closest("header").onkeydown = (event) => {
      if (
        event.key === "Escape" &&
        menu.getAttribute("aria-expanded") === "true"
      ) {
        menu.setAttribute("aria-expanded", "false");
        menu.focus();
      }
    };
  }
  for (const link of main.querySelectorAll("[data-view]"))
    link.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go(link.dataset.view);
    };
  const panel = document.querySelector("#panel");
  const { brands, docs, queue } = state;
  if (tab === 0)
    inbox(panel, {
      data: state,
      processing: () => api("inbox/processing"),
      escape,
      icon,
      go,
      refresh: render,
      save: async (action, body, options) => {
        const next = await api(action, body);
        if (!next) throw Error("Entre novamente.");
        state = next;
        if (options?.refresh !== false) render();
        return next;
      },
      submit: async (items, requestId, onProgress) => {
        const form = new FormData();
        form.set(
          "metadata",
          JSON.stringify({
            requestId,
            rev: state.rev,
            items: items.map(({ file, ...item }) => item),
          }),
        );
        items.forEach(({ file }, i) => {
          if (file) form.set("file-" + i, file);
        });
        const response = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", "/api/inbox/submit");
          xhr.responseType = "json";
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable)
              onProgress(Math.floor((event.loaded * 100) / event.total));
          };
          xhr.onload = () => resolve(xhr);
          xhr.onerror = () =>
            reject(Error("Falha na conexão. Tente novamente."));
          xhr.send(form);
        });
        const result = response.response;
        if (!result) throw Error("Resposta indisponível. Tente novamente.");
        if (response.status === 401) {
          resetInbox();
          state = null;
          login();
        }
        if (response.status === 409) state = await api("state");
        if (response.status >= 400) throw Error(result.error);
        state = result;
      },
    });
  if ([1, 6, 7].includes(tab)) {
    if (tab === 1 && folder && !state.folders.some((f) => f.id === folder)) {
      panel.innerHTML =
        '<h1>Pasta indisponível</h1><a href="?aba=pastas">Voltar às Pastas</a>';
      return;
    }
    explorer(panel, {
      data: state,
      initialPreview: pendingPreview,
      view: destinations.find((d) => d[0] === tab)[1],
      folder,
      go,
      escape,
      icon,
      error,
      showGraph: (d) => go("grafo", d.id),
      refresh: render,
      save: async (action, body, options) => {
        const next = await api(action, body);
        if (!next) throw Error("Entre novamente.");
        state = next;
        if (options?.refresh !== false) render();
      },
    });
  }
  pendingPreview = null;
  if (tab === 2) {
    const locate = (file) => go("pastas", file.folderId || "");
    graph = mountNeuralGraph(panel, {
      docs,
      brands,
      queue,
      graphId,
      orphansOnly:
        new URLSearchParams(location.search).get("filtro") === "orfas",
      locate,
      open(file) {
        pendingPreview = file.id;
        locate(file);
      },
    });
  }
  if (tab === 3)
    dashboard(panel, {
      data: state,
      escape,
      icon,
      open(file) {
        pendingPreview = file.id;
        go("pastas", file.folderId || "");
      },
      inbox: () => go("caixa", "", { secao: "fila" }),
      graph: () => go("grafo", "", { filtro: "orfas" }),
      integrations: () => go("configuracoes", "", { secao: "integracoes" }),
    });
  if (tab === 0 && state.welcome) {
    panel.insertAdjacentHTML(
      "afterbegin",
      "<section><h2>Bem-vindo ao seu Segundo Cérebro, " +
        escape(state.name.split(/\s+/)[0]) +
        "!</h2><p>Registre uma ideia ou envie um arquivo pela Caixa de Entrada.</p>" +
        '<button type="button" data-tab="1">Explorar minhas pastas</button> ' +
        (docs.some((doc) => doc.synthetic)
          ? '<button type="button" data-tab="2">Explorar o Grafo</button> '
          : "") +
        '<button type="button" data-action="dismiss-welcome">Dispensar boas-vindas</button></section>',
    );
  }
  if (tab === 4 || tab === 5) {
    const section = new URLSearchParams(location.search).get("secao");
    const inboxSection = section === "caixa";
    const mcpSection = section === "mcp";
    const platformSection = section === "plataforma" && state.platformOwner;
    const settingsNav =
      '<nav class="settings-nav" aria-label="Seções de Configurações">' +
      '<a href="?aba=configuracoes" data-settings="" ' +
      (!inboxSection && !platformSection && !mcpSection ? 'aria-current="page"' : "") +
      ">Geral</a>" +
      '<a href="?aba=configuracoes&secao=caixa" data-settings="caixa" ' +
      (inboxSection ? 'aria-current="page"' : "") +
      ">Caixa de Entrada</a>" +
      '<a href="?aba=configuracoes&secao=mcp" data-settings="mcp" ' +
      (mcpSection ? 'aria-current="page"' : "") + ">Conexões MCP</a>" +
      (state.platformOwner
        ? '<a href="?aba=configuracoes&secao=plataforma" data-settings="plataforma" ' +
          (platformSection ? 'aria-current="page"' : "") + ">Administração</a>"
        : "") + "</nav>";
    const mountSettingsNav = () => {
      panel.insertAdjacentHTML("afterbegin", settingsNav);
      panel.querySelectorAll("[data-settings]").forEach((link) => {
        link.onclick = (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
            return;
          event.preventDefault();
          go(
            "configuracoes",
            "",
            link.dataset.settings ? { secao: link.dataset.settings } : {},
          );
        };
      });
    };
    if (mcpSection) {
      panel.innerHTML = '<div class="mcp-settings"></div>';
      mountSettingsNav();
      void mcpSettings(panel.querySelector(".mcp-settings"), api, escape);
      return;
    }
    if (platformSection) {
      panel.innerHTML = '<section class="platform-admin"></section>';
      mountSettingsNav();
      void platformAdmin(panel.querySelector(".platform-admin"), api, escape);
      return;
    }
    if (inboxSection) {
      mountSettingsNav();
      inboxSettings(panel, {
        data: state,
        escape,
        save: async (body) => {
          const next = await api("inbox/catalog", body);
          if (!next) throw Error("Entre novamente.");
          state = next;
          return next;
        },
      });
      return;
    }
    panel.innerHTML =
      '<form id="settings"><h2>Segurança</h2><label>Inatividade em minutos<input type="number" min="1" max="1440" name="minutes" value="' +
      state.minutes +
      '"></label><h2>Triagem</h2><label>Confiança mínima para automação futura (%)<input type="number" min="50" max="99" name="threshold" value="' +
      state.threshold +
      '"></label><button class="primary">Salvar</button></form><div class="row"><button data-tab="5">Integrações</button><button data-action="logout">Sair</button></div>';
    panel.insertAdjacentHTML(
      "beforeend",
      '<section id="drive-settings" tabindex="-1"><h2>Google Drive e conta</h2></section>',
    );
    if (state.activated && brands.includes("Profissional"))
      panel.insertAdjacentHTML(
        "beforeend",
        '<form id="company-name"><label>Nome da empresa ou marca<input name="company" maxlength="120" value="' +
          escape(state.company || "") +
          '"></label><button class="primary">Salvar nome</button></form>',
      );
    if (docs.some((doc) => doc.synthetic))
      panel.insertAdjacentHTML(
        "beforeend",
        '<button type="button" data-action="remove-examples">Remover dados de exemplo</button>',
      );
    mountSettingsNav();
    api("onboarding/status")
      .then((status) => {
        const drive = panel.querySelector("#drive-settings");
        if (!drive) return;
        drive.insertAdjacentHTML(
          "beforeend",
          (status.drive
            ? "<p>Conectado a " +
              escape(status.drive) +
              '</p><button type="button" data-action="disconnect-drive">Desconectar</button>'
            : "<p>Drive desconectado</p>") +
            (status.driveAvailable
              ? '<p><a href="/auth/google/settings">' +
                (status.drive
                  ? "Reconectar ou trocar conta"
                  : "Conectar Google Drive") +
                "</a></p>"
              : "") +
            (status.google
              ? '<p><a href="/auth/google/link">Vincular conta Google</a></p>'
              : ""),
        );
        if (new URLSearchParams(location.search).has("erro"))
          error("A autorização do Google não foi concluída.");
      })
      .catch((err) => error(err.message));
  }
}
main.onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  const body = Object.fromEntries(new FormData(form));
  try {
    if (form.id === "access") {
      const result = await api("login", body);
      if (result?.pending) return location.assign("/cadastro/");
      if (new URLSearchParams(location.search).has("vincular"))
        return location.assign("/?aba=configuracoes");
      state = await api("state");
    } else state = await api(form.id, { ...body, index: selected });
    render();
    if (["settings", "edit"].includes(form.id)) error("Alterações salvas");
  } catch (err) {
    error(err.message);
  }
};
main.onclick = async (e) => {
  const btn = e.target.closest("button");
  if (!btn || (btn.type === "submit" && btn.form)) return;
  const { action, tab: t, doc, approve, discard } = btn.dataset;
  if (
    action == null &&
    t == null &&
    doc == null &&
    approve == null &&
    discard == null
  )
    return;
  try {
    if (action === "theme") {
      const preferred = document.body.classList.contains("dark")
        ? "light"
        : "dark";
      if (state) state = await api("theme", { theme: preferred });
      localStorage.theme = preferred;
      applyTheme();
      const button = main.querySelector(
        ".workspace-header [data-action=theme]",
      );
      if (button) {
        button.innerHTML = icon(preferred === "dark" ? "sun" : "moon");
        button.setAttribute(
          "aria-label",
          preferred === "dark" ? "Ativar tema claro" : "Ativar tema escuro",
        );
      }
      return;
    }
    if (action === "remove-examples") {
      if (
        !confirm(
          "Remover " +
            state.docs.filter((d) => d.synthetic).length +
            " documentos de exemplo?",
        )
      )
        return;
      state = await api("remove-examples");
      return render();
    }
    if (action === "dismiss-welcome") {
      state = await api("dismiss-welcome");
      return render();
    }
    if (action === "disconnect-drive") {
      if (
        !confirm(
          "Desconectar o Google Drive? As cópias já salvas ficarão no Drive.",
        )
      )
        return;
      await api("onboarding/disconnect");
      return render();
    }
    if (action === "logout") {
      await api("logout");
      location.reload();
      return;
    }

    if (action === "brand") {
      const name = prompt("Nome da nova marca");
      if (!name) return;
      state = await api("brand", { name });
      const select = document.querySelector("select");
      select.add(new Option(name, name, true, true));
      return;
    }
    if (t != null) tab = Number(t);
    if (doc != null) {
      const file = state.docs.find((x) => x.id === doc);
      if (file) {
        go("pastas", file.folderId || "");
        return;
      }
    }
    if (approve != null || discard != null)
      state = await api(approve != null ? "approve" : "discard", {
        index: approve ?? discard,
      });
    render();
  } catch (err) {
    error(err.message);
  }
};
locationRoute();
try {
  state = await api("state");
  render();
} catch (err) {
  login();
  error(err.message);
}
