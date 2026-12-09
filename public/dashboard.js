import { fileIcon } from "./file-format.js";
import { collectionLinks, monthlyTotals } from "./collection.js";

const number = new Intl.NumberFormat("pt-BR");
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const month = new Intl.DateTimeFormat("pt-BR", {
  month: "short",
  timeZone: "UTC",
});
const fullMonth = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const size = (bytes) =>
  bytes >= 1e6
    ? decimal.format(bytes / 1e6) + " MB"
    : bytes >= 1000
      ? decimal.format(bytes / 1000) + " kB"
      : number.format(bytes) + " B";

function evolution(history, period) {
  const months = monthlyTotals(history, period);
  const measured = months.filter(({ total }) => total !== undefined);
  if (!measured.length) return "<p>Histórico indisponível neste período.</p>";
  const first = measured[0];
  const last = measured.at(-1);
  const difference = last.total - first.total;
  const summary =
    measured.length === 1
      ? "Histórico iniciado em " + fullMonth.format(first.date)
      : difference === 0
        ? "Sem variação"
        : (difference > 0 ? "+" : "−") +
          number.format(Math.abs(difference)) +
          " no período";
  const ceiling = Math.max(
    4,
    Math.ceil(Math.max(...measured.map(({ total }) => total)) / 4) * 4,
  );
  const x = (i) => 30 + (i * 540) / (period - 1);
  const y = (total) => 146 - (total * 120) / ceiling;
  const points = months.flatMap(({ total }, i) =>
    total === undefined ? [] : [[x(i), y(total)]],
  );
  const coordinates = points.map((point) => point.join(",")).join(" ");
  return `<p><strong>${number.format(last.total)} arquivos</strong> · ${summary}</p>
    <div class="dashboard-plot" aria-hidden="true"><svg class="dashboard-chart" viewBox="0 0 600 154" preserveAspectRatio="none">
      ${[26, 56, 86, 116, 146].map((top) => `<path class="dashboard-gridline" d="M30 ${top}H570"/>`).join("")}
      ${points.length > 1 ? `<polygon points="${points[0][0]},146 ${coordinates} ${points.at(-1)[0]},146"/><polyline points="${coordinates}"/>` : ""}
    </svg>
    ${[26, 86, 146].map((top, i) => `<span class="dashboard-axis" style="top:${(100 * top) / 154}%">${number.format(ceiling * (1 - i / 2))}</span>`).join("")}
    ${points.map(([left, top], i) => `<span class="dashboard-point" style="left:${left / 6}%;top:${(100 * top) / 154}%">${i === points.length - 1 ? `<span>${number.format(last.total)}</span>` : ""}</span>`).join("")}</div>
    <div class="dashboard-months" aria-hidden="true" >${months.map(({ date }, i) => `<span style="left:${x(i) / 6}%">${period < 12 || i % 3 === 0 || i === 11 ? month.format(date).replace(".", "") : ""}</span>`).join("")}</div>
    <details class="dashboard-values"><summary>Ver valores por mês</summary><dl>${months.map(({ date, total }) => `<div><dt>${fullMonth.format(date)}</dt><dd>${total === undefined ? "Sem dados" : number.format(total)}</dd></div>`).join("")}</dl></details>`;
}

export function dashboard(
  panel,
  { data, escape, icon, open, inbox, graph, integrations },
) {
  const { brands, docs, folders, queue, collectionHistory } = data;
  const { broken, orphans } = collectionLinks(docs);
  const large = docs
    .filter(({ bytes }) => bytes > 1e6)
    .sort((a, b) => b.bytes - a.bytes);
  const metrics = [
    ["folder", "Pastas", number.format(folders.length)],
    ["file", "Arquivos", number.format(docs.length)],
    [
      "hard-drive",
      "Armazenamento",
      size(docs.reduce((total, doc) => total + (doc.bytes ?? 0), 0)),
    ],
    ["inbox", "Aguardando revisão", number.format(queue.length), "inbox"],
  ];
  const fileRow = (doc, description, action) => `<li>${fileIcon(doc.name)}
    <div><strong>${escape(doc.name.split("/").at(-1))}</strong><small>${description}</small></div>
    <button type="button" data-open="${escape(doc.id)}">${action}</button></li>`;
  const issue = (glyph, tone, count, title, description, action, content) => `
    <div class="dashboard-issue">
      <div class="dashboard-issue-heading"><span class="dashboard-badge ${tone}">${icon(glyph)}</span>
      <div><strong>${number.format(count)}</strong> ${title}<small>${description}</small></div></div>
      ${
        count
          ? content
            ? `<details><summary>${action}</summary><ul class="dashboard-files">${content}</ul></details>`
            : `<button type="button" data-dashboard="graph">${action}</button>`
          : ""
      }
    </div>`;
  panel.innerHTML = `<div class="dashboard">
    <header class="dashboard-heading"><h1>Dashboard</h1>
      <details class="dashboard-system"><summary>${icon("layers")} Sistema</summary>
        <div><p>Marcas <strong>${number.format(brands.length)}</strong></p><button type="button" data-dashboard="system">Ver integrações</button></div>
      </details></header>
    <section class="dashboard-metrics" aria-label="Resumo do acervo">
      ${metrics
        .map(([glyph, label, value, action]) => {
          const content = `<span class="dashboard-badge">${icon(glyph)}</span><span><strong>${value}</strong><small>${label}</small></span>`;
          return action
            ? `<button type="button" data-dashboard="${action}">${content}</button>`
            : `<div>${content}</div>`;
        })
        .join("")}
    </section>
    <section class="dashboard-card" aria-labelledby="collection-evolution">
      <header class="dashboard-section-heading"><h2 id="collection-evolution">Evolução do acervo</h2>
        <select aria-label="Período da evolução"><option value="3">Últimos 3 meses</option><option value="6" selected>Últimos 6 meses</option><option value="12">Últimos 12 meses</option></select></header>
      <div class="dashboard-series" aria-live="polite">${evolution(collectionHistory, 6)}</div>
    </section>
    <div class="dashboard-lower">
      <section class="dashboard-card" aria-labelledby="collection-health"><h2 id="collection-health">Saúde do acervo</h2>
        ${issue("unlink", "warning", broken.length, "links internos quebrados", "Referências cujo destino não foi encontrado.", "Ver links", broken.map(({ doc, path }) => fileRow(doc, escape(doc.brand + " · " + doc.name + " → " + path), "Abrir origem")).join(""))}
        ${issue("file-text", "attention", orphans.size, "notas órfãs", "Arquivos sem conexões internas no Grafo.", "Ver no Grafo")}
        ${issue("hard-drive", "", large.length, "arquivos acima de 1 MB", "Arquivos que ocupam mais espaço no acervo.", "Inspecionar", large.map((doc) => fileRow(doc, escape(size(doc.bytes) + " · " + doc.brand + " / " + (doc.name.split("/").slice(0, -1).join("/") || "Raiz")), "Abrir arquivo")).join(""))}
      </section>
      <section class="dashboard-card" aria-labelledby="collection-curation"><h2 id="collection-curation">Curadoria</h2>
        ${
          queue.length
            ? `<dl class="dashboard-queue"><div><dt>A classificar</dt><dd>${number.format(queue.filter(({ stage }) => stage === "classify").length)}</dd></div>
          <div><dt>Para aprovação</dt><dd>${number.format(queue.filter(({ stage }) => stage === "approval").length)}</dd></div></dl>
          <button type="button" data-dashboard="inbox">Abrir fila</button>`
            : `<div class="dashboard-empty"><span class="dashboard-badge">${icon("check")}</span><p>Nenhum item na fila</p></div>`
        }
      </section>
    </div></div>`;
  const root = panel.querySelector(".dashboard");
  root.querySelector("select").onchange = (event) => {
    root.querySelector(".dashboard-series").innerHTML = evolution(
      collectionHistory,
      Number(event.target.value),
    );
  };
  for (const button of root.querySelectorAll("[data-open]")) {
    button.onclick = () =>
      open(docs.find(({ id }) => id === button.dataset.open));
  }
  const actions = { inbox, graph, system: integrations };
  for (const button of root.querySelectorAll("[data-dashboard]")) {
    button.onclick = actions[button.dataset.dashboard];
  }
}
