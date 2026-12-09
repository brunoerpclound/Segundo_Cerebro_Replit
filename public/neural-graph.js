import { collectionLinks } from "./collection.js";
import * as T from "./three.module.js";
import { fileIcon, fileKind, fileKinds } from "./file-format.js";

const safe = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const normalize = (value) =>
  String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const option = (value) => "<option>" + safe(value) + "</option>";
const point = ([x, y]) => x.toFixed(1) + "," + y.toFixed(1);
const iconAt = (x, y, html) =>
  '<foreignObject x="' +
  (x - 9) +
  '" y="' +
  (y - 9) +
  '" width="18" height="18">' +
  html +
  "</foreignObject>";
const folderGlyph =
  '<path d="M-5-3h4l2 2h4v6H-5Z" fill="none" stroke="currentColor"/>';
const personGlyph =
  '<circle cy="-2" r="2" fill="none" stroke="currentColor"/><path d="M-4 5a4 4 0 0 1 8 0" fill="none" stroke="currentColor"/>';
const CLUSTER_LIMIT = 14;

export function mountNeuralGraph(
  panel,
  { docs, brands, queue, graphId, orphansOnly, open, locate },
) {
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const groupOf = (doc) =>
    doc.name.includes("/") ? doc.name.split("/")[0] : "raiz";
  const { incoming, outgoing, edges, neighbors, orphans } = collectionLinks(docs);
  panel.innerHTML = `<section class="neural graph" aria-label="Grafo do Segundo Cérebro">
    <div class="neural-tools">
      <input type="search" aria-label="Buscar no grafo" placeholder="Buscar arquivo ou pasta">
      <details><summary>Filtros</summary><div class="neural-filters">
      <label>Empresa <select data-filter="brand"><option value="">Todas</option>${brands.map(option).join("")}</select></label>
      <label>Formato <select data-filter="format"><option value="">Todos</option>${fileKinds.map(option).join("")}</select></label>
      <label>Visualização <select data-filter="mode"><option value="layers">Camadas e fluxo 3D</option><option value="constellation">Constelação</option><option value="focus">Foco</option></select></label>
      <label><input type="checkbox" data-filter="orphans"> Notas órfãs (${orphans.size})</label>
      <label><input type="checkbox" data-filter="edges"> Todas as ligações</label>
      <label>Qualidade <select data-filter="quality"><option>Equilibrada</option><option>Econômica</option><option>Cinematográfica</option></select></label>
      <button type="button" data-ng="motion">Pausar efeitos</button></div></details>
      <div class="neural-camera"><button data-ng="minus" aria-label="Afastar">−</button><span data-zoom>100%</span><button data-ng="plus" aria-label="Aproximar">+</button><button data-ng="reset">Centralizar</button><button data-ng="fullscreen">Tela cheia</button></div>
    </div>
    <div class="neural-stage"><canvas aria-hidden="true"></canvas><svg viewBox="0 0 1200 650" aria-label="Camadas de conhecimento"></svg></div>
    <div class="neural-footer"><span>Domínio/Pasta</span><span>Pessoa</span><span>Link direto</span><span data-count></span></div>
    <div class="neural-results" hidden></div><aside class="neural-detail" hidden aria-label="Detalhes do arquivo"></aside>
  </section>`;
  const root = panel.firstElementChild;
  const stage = root.querySelector(".neural-stage");
  const svg = stage.querySelector("svg");
  const search = root.querySelector("input[type=search]");
  const results = root.querySelector(".neural-results");
  const detail = root.querySelector("aside");
  const filters = Object.fromEntries(
    [...root.querySelectorAll("[data-filter]")].map((el) => [
      el.dataset.filter,
      el,
    ]),
  );
  filters.orphans.checked = orphansOnly === true;
  if (orphansOnly) filters.orphans.closest("details").open = true;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const camera = new T.PerspectiveCamera(36, 1200 / 650, 1, 5000);
  camera.position.z = 1000;
  camera.updateMatrixWorld();
  const scene = new T.Scene();
  const planes = new T.Group();
  scene.add(planes);
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas: stage.querySelector("canvas"),
      alpha: true,
      antialias: true,
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    root.classList.add("neural-webgl");
  } catch {
    stage.querySelector("canvas").hidden = true;
  }
  const theme = new MutationObserver(() => draw());
  theme.observe(document.body, {
    attributes: true,
    attributeFilter: ["class"],
  });
  const observer = new ResizeObserver(() => draw());
  observer.observe(stage);
  const storedSelection = byId.has(graphId) ? graphId : null;
  let selected = storedSelection,
    start = null,
    route = [],
    message = "";
  let zoom = 1,
    panX = 0,
    panY = 0,
    yaw = 0,
    drag;
  let paused = reducedMotion.matches;
  const overflowGroup = "Outras pastas";
  let overflowNames = new Set();
  let groupFilter = null,
    history = [],
    depth = 2,
    selectionOpen = Boolean(selected);
  let locations = new Map();
  let visible = docs,
    lastClick;
  const project = (x, y, z = 0) => {
    const local = new T.Vector3((x - 600) * 0.5, (325 - y) * 0.5, z);
    local.applyAxisAngle(new T.Vector3(0, 1, 0), yaw).project(camera);
    return [
      600 + local.x * 600 * 2 * zoom + panX,
      325 - local.y * 325 * 2 * zoom + panY,
    ];
  };
  function shortest(from, to) {
    const previous = new Map([[from, null]]);
    const pending = [from];
    for (let index = 0; index < pending.length; index++) {
      const id = pending[index];
      if (id === to) {
        const path = [];
        for (let cursor = to; cursor !== null; cursor = previous.get(cursor))
          path.unshift(cursor);
        return path;
      }
      for (const next of outgoing.get(id)) {
        if (previous.has(next)) continue;
        previous.set(next, id);
        pending.push(next);
      }
    }
    return [];
  }
  const row = (doc, action = "select") =>
    `<button data-ng="${action}" data-id="${safe(doc.id)}">${fileIcon(doc.name)}<span>${safe(doc.name)}</span></button>`;
  function updateDetail() {
    detail.hidden = !selected || !selectionOpen;
    if (detail.hidden) return;
    const doc = byId.get(selected);
    const links = (title, ids) =>
      `<details><summary>${title} (${ids.size})</summary>${[...ids].map((id) => row(byId.get(id))).join("")}</details>`;
    detail.innerHTML = `<button class="neural-close" data-ng="close" aria-label="Fechar detalhes">×</button>
      <h2>${fileIcon(doc.name)} ${safe(doc.name.split("/").at(-1))}</h2><p>${safe(doc.brand)} · ${safe(doc.name)}</p>
      ${doc.text ? '<p class="neural-preview">' + safe(doc.text.slice(0, 360)) + "</p>" : ""}
      <div class="neural-actions"><button data-ng="open">Abrir arquivo</button><button data-ng="locate">Localizar na pasta</button><button data-ng="focus">Explorar conexões</button><button data-ng="depth">Até ${depth} níveis</button><button data-ng="route">${start ? "Cancelar caminho" : "Traçar caminho daqui"}</button><button data-ng="back" ${history.length ? "" : "disabled"}>Voltar ao arquivo anterior</button></div>
      <p role="status">${safe(message)}</p>${links("Referências enviadas", outgoing.get(selected))}${links("Referências recebidas", incoming.get(selected))}
      ${route.length ? "<ol>" + route.map((id) => "<li>" + row(byId.get(id)) + "</li>").join("") + "</ol>" : ""}`;
  }
  function updateResults() {
    if (!search.value.trim() && !groupFilter) {
      results.hidden = true;
      return;
    }
    results.hidden = false;
    results.innerHTML =
      `<button data-ng="clear">Limpar seleção de busca</button><p role="status">${visible.length} arquivo(s)</p>` +
      visible.map((doc) => row(doc)).join("");
  }
  function draw() {
    const query = normalize(search.value.trim());
    visible = docs.filter(
      (doc) =>
        (!filters.brand.value || doc.brand === filters.brand.value) &&
        (!filters.format.value ||
          fileKind(doc.name) === filters.format.value) &&
        (!filters.orphans.checked || orphans.has(doc.id)) &&
        (!groupFilter ||
          (groupFilter === overflowGroup
            ? overflowNames.has(groupOf(doc))
            : groupOf(doc) === groupFilter)) &&
        (!query || normalize(doc.name + " " + doc.brand).includes(query)),
    );
    const allowed = new Set(visible.map((doc) => doc.id));
    let focus;
    if (filters.mode.value === "focus" && selected) {
      focus = new Set([selected]);
      for (let level = 0; level < depth; level++)
        for (const id of [...focus])
          for (const near of neighbors(id)) focus.add(near);
    }
    const groups = new Map();
    for (const doc of visible) {
      if (focus && !focus.has(doc.id)) continue;
      const name = groupOf(doc);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(doc);
    }
    const priority = [
      "people",
      "raiz",
      "_governanca",
      ".github",
      ".ops",
      "00_Conhecimento",
    ];
    const rank = (name) =>
      priority.includes(name) ? priority.indexOf(name) : priority.length;
    let layers = [...groups].sort(
      ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b),
    );
    if (!groupFilter && layers.length > 8) {
      const extra = layers.slice(7);
      overflowNames = new Set(extra.map(([name]) => name));
      layers = [
        ...layers.slice(0, 7),
        [overflowGroup, extra.flatMap(([, items]) => items)],
      ];
    }
    const marks = new Map();
    locations = marks;
    const top = [],
      bottom = [],
      ribbons = [],
      titles = [],
      nodes = [];
    const hub = project(195, 315);
    const spacing = 797 / Math.max(1, layers.length - 1);
    for (const [index, [name, members]] of layers.entries()) {
      const t = layers.length === 1 ? 0.5 : index / (layers.length - 1);
      const x = layers.length === 1 ? 685 : 305 + index * spacing;
      const upper =
        27 +
        145 * Math.pow(Math.abs(t - 0.45) * 1.82, 1.5) +
        11 * Math.sin(t * 15);
      const lower =
        592 -
        141 * Math.pow(Math.abs(t - 0.42) * 1.7, 1.6) -
        12 * Math.sin(t * 13);
      const z = 16 * Math.sin(t * 4.2);
      const endShift = 13 * Math.cos(t * Math.PI);
      const width = Math.min(45, spacing * 0.47);
      const a = project(x - width / 2, upper, z),
        b = project(x + width / 2, upper + 9, z + 10);
      const c = project(x + width / 2 + endShift, lower, z + 10),
        d = project(x - width / 2 + endShift, lower - 10, z);
      top.push(a);
      bottom.push(d);
      const constellation = filters.mode.value === "constellation";
      if (!constellation)
        ribbons.push(
          `<path class="neural-ribbon" data-depth="${z}" d="M${point(a)}L${point(b)}Q${point(project(x + width / 2 + 6, 325, z + 10))} ${point(c)}L${point(d)}Q${point(project(x - width / 2 + 6, 325, z))} ${point(a)}Z"/>`,
        );
      const [tx, ty] = project(x, upper - 13, z);
      const caption = name.length > 21 ? name.slice(0, 19) + "…" : name;
      titles.push(
        `<g class="neural-hit" data-ng="group" data-group="${safe(name)}" tabindex="0" role="button" aria-label="${safe(name)}, ${members.length} arquivos"><title>${safe(name)}</title><rect x="${tx - caption.length * 3.1 - 8}" y="${ty - 9}" width="${caption.length * 6.2 + 16}" height="18" rx="5"/><text x="${tx}" y="${ty + 4}">${safe(caption)}</text></g>`,
      );
      const important = members.filter(
        (doc) => doc.id === selected || route.includes(doc.id),
      );
      const shown = [
        ...important,
        ...members.filter((doc) => !important.includes(doc)),
      ].slice(0, CLUSTER_LIMIT);
      shown.forEach((doc, i) => {
        const p = (i + 1) / (shown.length + 1);
        const pos = constellation
          ? project(
              675 + Math.cos(t * 6.28) * 340 + Math.cos(i * 2.39) * p * 52,
              320 + Math.sin(t * 6.28) * 205 + Math.sin(i * 2.39) * p * 60,
              z,
            )
          : project(
              x + endShift * p + Math.sin(p * Math.PI) * 6,
              upper + 17 + p * (lower - upper - 34),
              z + 6,
            );
        marks.set(doc.id, pos);
        const [nx, ny] = pos;
        const label = doc.name.split("/").at(-1);
        const person =
          /^people\//i.test(doc.name) && /people\.md$/i.test(doc.name);
        nodes.push(
          `<g class="neural-hit neural-file ${selected === doc.id ? "active" : ""}" data-ng="select" data-id="${safe(doc.id)}" tabindex="0" role="button" aria-label="${safe(doc.name)}"><title>${safe(doc.name)}</title><circle cx="${nx}" cy="${ny}" r="12"/>${person ? `<g transform="translate(${nx} ${ny})">${personGlyph}</g>` : iconAt(nx, ny, fileIcon(doc.name))}${selected === doc.id || (name === "raiz" && /^mapa\.md$|^people\.md$/i.test(label)) ? `<text class="neural-node-label" x="${nx}" y="${ny + 25}">${safe(label.slice(0, 28))}</text>` : ""}</g>`,
        );
      });
      if (members.length > shown.length) {
        const [gx, gy] = project(x + endShift, lower - 10, z);
        nodes.push(
          `<g class="neural-hit" data-ng="group" data-group="${safe(name)}" tabindex="0" role="button" aria-label="Ver todos em ${safe(name)}"><rect x="${gx - 20}" y="${gy - 9}" width="40" height="18" rx="5"/><text x="${gx}" y="${gy + 4}">+${members.length - shown.length}</text></g>`,
        );
      } else if (!constellation) {
        const [gx, gy] = d;
        nodes.push(
          `<g class="neural-hit neural-file" data-ng="group" data-group="${safe(name)}" tabindex="0" role="button" aria-label="Ver ${safe(name)}" transform="translate(${gx} ${gy - 6})"><circle r="10"/>${folderGlyph}</g>`,
        );
      }
    }
    const smooth = (coords) =>
      coords
        .slice(1)
        .map(([x, y], i) => {
          const [px, py] = coords[i],
            mid = (px + x) / 2;
          return `C${mid},${py} ${mid},${y} ${x},${y}`;
        })
        .join("");
    const shell =
      layers.length && filters.mode.value !== "constellation"
        ? `M${point(hub)}${smooth([hub, ...top, ...bottom.reverse(), hub])}Z`
        : "";
    const [hx, hy] = hub;
    const paths = edges
      .filter(
        ([a, b]) =>
          marks.has(a) &&
          marks.has(b) &&
          (filters.edges.checked ||
            a === selected ||
            b === selected ||
            (route.includes(a) && route.includes(b))),
      )
      .map(([a, b]) => {
        const first = marks.get(a),
          last = marks.get(b),
          hot =
            a === selected ||
            b === selected ||
            (route.indexOf(a) >= 0 && route[route.indexOf(a) + 1] === b);
        return `<path class="${hot ? "neural-hot" : ""}" d="M${point(first)}${smooth([first, last])}"/>`;
      });
    const formats = [
      ...new Map(
        queue.map((item) => [
          fileKind(item.name || item.title || ""),
          item.name || item.title || "",
        ]),
      ).entries(),
    ].slice(0, 4);
    if (!formats.length)
      formats.push(
        ["PDF", "arquivo.pdf"],
        ["Markdown", "arquivo.md"],
        ["Texto", "arquivo.txt"],
        ["Nota", ""],
      );
    const input = formats
      .map(([label, name], i) => {
        const pos = project(70, 246 + i * 44),
          [x, y] = pos,
          socket = [x + 45, y];
        return `<g class="neural-input"><path d="M${point(socket)}${smooth([socket, hub])}"/><rect x="${x - 48}" y="${y - 14}" width="93" height="28" rx="5"/>${iconAt(x - 32, y, fileIcon(name))}<text x="${x + 6}" y="${y + 4}">${safe(label)}</text></g>`;
      })
      .join("");
    svg.innerHTML = `<g class="neural-wires">${top.map((p) => `<path d="M${point(hub)}${smooth([hub, p])}"/>`).join("")}${paths.join("")}</g>
      ${ribbons.join("")}<path class="neural-shell" d="${shell}"/><path class="neural-wave" pathLength="100" d="${shell}"/><path class="neural-pulse" pathLength="100" d="${shell}"/>
      ${input}<g class="neural-hub" transform="translate(${hx} ${hy})"><path d="M0-24 22-12V12L0 24-22 12V-12ZM0 0 22-12M0 0-22-12M0 0V24M0-24V0" /><text y="44">JEV + Curador</text></g>${titles.join("")}${nodes.join("")}
      ${!layers.length ? '<text x="690" y="325">Nenhum arquivo para os filtros selecionados</text>' : ""}`;
    root.classList.toggle("neural-paused", paused);
    root.dataset.quality = filters.quality.value;
    root.querySelector("[data-ng=motion]").textContent = paused
      ? "Retomar efeitos"
      : "Pausar efeitos";
    root.querySelector("[data-zoom]").textContent =
      Math.round(zoom * 100) + "%";
    root.querySelector("[data-count]").textContent =
      allowed.size +
      " arquivos · " +
      edges.filter(([a, b]) => allowed.has(a) && allowed.has(b)).length +
      " conexões";
    if (renderer) {
      const scale = Math.min(
        stage.clientWidth / 1200,
        stage.clientHeight / 650,
      );
      renderer.setSize(
        Math.max(1, Math.round(1200 * scale)),
        Math.max(1, Math.round(650 * scale)),
      );
      // The same projected geometry drives the SVG interaction layer and the WebGL depth pass.
      for (const mesh of [...planes.children]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
        planes.remove(mesh);
      }
      const dark = document.body.classList.contains("dark");
      for (const ribbon of svg.querySelectorAll(".neural-ribbon")) {
        const length = ribbon.getTotalLength();
        const shape = new T.Shape();
        for (let i = 0; i <= 40; i++) {
          const p = ribbon.getPointAtLength((length * i) / 40);
          const x = ((p.x - 600) / 600) * camera.aspect,
            y = (325 - p.y) / 325;
          if (!i) shape.moveTo(x, y);
          else shape.lineTo(x, y);
        }
        const geometry = new T.ShapeGeometry(shape);
        const positions = geometry.getAttribute("position");
        for (let i = 0; i < positions.count; i++) {
          const x = positions.getX(i) / camera.aspect;
          const y = positions.getY(i);
          const worldZ = Number(ribbon.dataset.depth) + x * 12;
          const ndcZ = new T.Vector3(0, 0, worldZ).project(camera).z;
          const world = new T.Vector3(x, y, ndcZ).unproject(camera);
          positions.setXYZ(i, world.x, world.y, world.z);
        }
        const mesh = new T.Mesh(
          geometry,
          new T.MeshBasicMaterial({
            color: dark ? 0x247299 : 0x63cadd,
            transparent: true,
            opacity: dark ? 0.12 : 0.17,
            side: T.DoubleSide,
            depthWrite: false,
          }),
        );
        planes.add(mesh);
      }
      renderer.render(scene, camera);
    }
  }
  function select(id, remember = true) {
    if (!byId.has(id)) return;
    if (remember && selected && selected !== id) history.push(selected);
    selected = id;
    selectionOpen = true;
    if (start && start !== id) {
      route = shortest(start, id);
      message = route.length
        ? route.length - 1 + " ligação(ões) no caminho"
        : "Nenhum caminho pelas referências enviadas.";
      start = null;
    }
    results.hidden = true;
    draw();
    updateDetail();
  }
  const reset = () => {
    zoom = 1;
    panX = panY = yaw = 0;
    draw();
  };
  const changeZoom = (value) => {
    zoom = Math.min(3, Math.max(0.65, value));
    draw();
  };
  root.addEventListener("click", async (event) => {
    const el = event.target.closest("[data-ng]");
    if (!el) return;
    switch (el.dataset.ng) {
      case "select": {
        const id = el.dataset.id;
        const now = performance.now();
        if (
          event.detail &&
          lastClick?.id === id &&
          now - lastClick.time < 350
        ) {
          lastClick = null;
          open(byId.get(id));
          break;
        }
        lastClick = { id, time: now };
        select(id);
        if (!event.detail) detail.querySelector(".neural-close")?.focus();
        break;
      }
      case "group":
        groupFilter = el.dataset.group;
        draw();
        updateResults();
        break;
      case "clear":
        search.value = "";
        groupFilter = null;
        draw();
        updateResults();
        break;
      case "minus":
        changeZoom(zoom / 1.15);
        break;
      case "plus":
        changeZoom(zoom * 1.15);
        break;
      case "reset":
        reset();
        break;
      case "fullscreen":
        try {
          if (document.fullscreenElement === root)
            await document.exitFullscreen();
          else await root.requestFullscreen();
        } catch {
          root.classList.toggle("neural-expanded");
        }
        break;
      case "motion":
        paused = !paused;
        draw();
        break;
      case "close":
        selectionOpen = false;
        updateDetail();
        search.focus();
        break;
      case "open":
        open(byId.get(selected));
        break;
      case "locate":
        locate(byId.get(selected));
        break;
      case "back":
        select(history.pop(), false);
        break;
      case "focus":
        filters.mode.value = "focus";
        draw();
        break;
      case "depth":
        depth = depth === 1 ? 2 : 1;
        draw();
        updateDetail();
        break;
      case "route":
        start = start ? null : selected;
        route = [];
        message = start ? "Selecione o arquivo de destino." : "";
        draw();
        updateDetail();
        break;
    }
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      root.classList.remove("neural-expanded");
      if (!results.hidden) results.hidden = true;
      else if (selectionOpen) {
        selectionOpen = false;
        updateDetail();
        search.focus();
      }
    }
    if (
      event.target.closest("svg [role=button]") &&
      ["Enter", " "].includes(event.key)
    ) {
      event.preventDefault();
      event.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  });
  search.addEventListener("input", () => {
    groupFilter = null;
    draw();
    updateResults();
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && visible.length) {
      reset();
      select(visible[0].id);
      const target = locations.get(selected);
      if (target) {
        panX = 600 - target[0];
        panY = 325 - target[1];
        draw();
      }
    }
  });
  for (const filter of Object.values(filters))
    filter.addEventListener("change", () => {
      draw();
      updateResults();
    });
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      changeZoom(zoom * Math.exp(-event.deltaY * 0.001));
    },
    { passive: false },
  );
  stage.addEventListener("contextmenu", (event) => event.preventDefault());
  const touches = new Map();
  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch")
      touches.set(event.pointerId, [event.clientX, event.clientY]);
    if (event.target.closest("[data-ng]") && touches.size < 2) return;
    drag = [event.clientX, event.clientY, event.button];
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag) return;
    if (touches.has(event.pointerId) && touches.size === 2) {
      const other = [...touches].find(([id]) => id !== event.pointerId)[1];
      const old = touches.get(event.pointerId);
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      changeZoom(
        (zoom *
          Math.hypot(event.clientX - other[0], event.clientY - other[1])) /
          Math.max(1, Math.hypot(old[0] - other[0], old[1] - other[1])),
      );
      return;
    }
    if (touches.has(event.pointerId))
      touches.set(event.pointerId, [event.clientX, event.clientY]);
    const scale = Math.min(stage.clientWidth / 1200, stage.clientHeight / 650);
    const dx = (event.clientX - drag[0]) / scale,
      dy = (event.clientY - drag[1]) / scale;
    if (drag[2] === 2) yaw = Math.max(-0.42, Math.min(0.42, yaw + dx * 0.002));
    else {
      panX += dx;
      panY += dy;
    }
    drag = [event.clientX, event.clientY, drag[2]];
    draw();
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
    stage.addEventListener(event, (e) => {
      touches.delete(e.pointerId);
      drag = null;
    });
  draw();
  updateDetail();
  return {
    destroy() {
      observer.disconnect();
      theme.disconnect();
      for (const mesh of planes.children) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      renderer?.dispose();
    },
  };
}
