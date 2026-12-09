import { fields } from "./inbox-ui.js";

export function inboxSettings(panel, { data, escape, save }) {
  const params = new URLSearchParams(location.search);
  let brand = data.brands.includes(params.get("marca"))
    ? params.get("marca")
    : data.brands[0];
  const root = document.createElement("div");
  root.className = "inbox-page inbox-settings";
  panel.append(root);
  let message = "";

  function render() {
    const catalog = data.inboxCatalog || [];
    const cards = fields
      .map(([field, label]) => {
        const entries = catalog
          .filter((e) => e.brand === brand && e.field === field)
          .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
        return `<section class="inbox-catalog-card"><h2>${label}</h2>
        <form data-field="${field}"><label>Nova opção de ${label.toLowerCase()}<input name="label" maxlength="160" required></label><button class="lib-primary">Adicionar</button></form>
        ${
          entries.length
            ? `<ul>${entries
                .map(
                  (
                    entry,
                  ) => `<li><form data-field="${field}" data-id="${escape(entry.id)}">
            <label>Opção de ${label.toLowerCase()}<input name="label" maxlength="160" required value="${escape(entry.label)}"></label>
            <button aria-label="Salvar ${escape(entry.label)}">Salvar</button>
            <button type="button" data-delete aria-label="Excluir ${escape(entry.label)}">Excluir</button>
          </form></li>`,
                )
                .join("")}</ul>`
            : "<p>Nenhuma opção cadastrada.</p>"
        }</section>`;
      })
      .join("");
    root.innerHTML = `<h1>Caixa de Entrada</h1><p>Cadastre opções por marca. No envio, você pode selecionar uma opção, digitar outro valor ou deixar o campo em Automático (JEV).</p>
      ${brand ? `<label class="inbox-catalog-brand">Marca<select>${data.brands.map((name) => `<option ${name === brand ? "selected" : ""}>${escape(name)}</option>`).join("")}</select></label>` : "<p>Cadastre uma marca na Caixa de Entrada para começar.</p>"}
      <p class="inbox-catalog-status" role="status">${escape(message)}</p>
      ${brand ? `<div class="inbox-catalog-grid">${cards}</div>` : ""}`;
  }

  async function change(form, action) {
    const body = {
      brand,
      field: form.dataset.field,
      action,
      id: form.dataset.id,
      label: form.elements.label.value,
    };
    const controls = [...root.querySelectorAll("button, select")];
    controls.forEach((control) => (control.disabled = true));
    try {
      data = await save(body);
      message = {
        create: "Opção cadastrada.",
        rename: "Opção atualizada.",
        delete: "Opção excluída.",
      }[action];
      render();
      root.querySelector(`form[data-field="${body.field}"] input`)?.focus();
    } catch (err) {
      root.querySelector("[role=status]").textContent = err.message;
    } finally {
      controls.forEach((control) => (control.disabled = false));
    }
  }
  root.onchange = (event) => {
    if (!event.target.matches("select")) return;
    brand = event.target.value;
    params.set("marca", brand);
    history.replaceState(history.state, "", "?" + params);
    message = "";
    render();
    root.querySelector("select").focus();
  };
  root.onsubmit = (event) => {
    event.preventDefault();
    event.stopPropagation();
    change(event.target, event.target.dataset.id ? "rename" : "create");
  };
  root.onclick = (event) => {
    const button = event.target.closest("[data-delete]");
    if (button && confirm("Excluir esta opção do catálogo?"))
      change(button.form, "delete");
  };
  render();
}
