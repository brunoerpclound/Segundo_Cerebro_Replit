import { enrichmentCompanies, enrichmentEntries, enrichmentProgress, stages } from "./enrichment-data.js";

let selectedBrand;
const lastStage = new Map();

export function mountEnrichment(main, getState, save, refresh, escape, icon) {
  const companies = enrichmentCompanies(getState());
  if (!companies.some(company => company.brand === selectedBrand))
    selectedBrand = companies[0]?.brand;
  if (!selectedBrand) return;
  const entries = () => enrichmentEntries(getState(), selectedBrand);
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "enrichment-trigger";
  function updateTrigger() {
    const remaining = 100 - enrichmentProgress(entries());
    const company = companies.find(item => item.brand === selectedBrand);
    trigger.innerHTML = icon("brain-circuit") + "<span>" + remaining + "%</span>";
    const label = "Enriquecimento de " + company.label + " · faltam " + remaining + "%";
    trigger.setAttribute("aria-label", label);
    trigger.title = label;
  }
  updateTrigger();
  main.querySelector(".workspace-header [data-action=theme]").before(trigger);

  trigger.onclick = () => {
    const dialog = document.createElement("dialog");
    dialog.className = "enrichment-dialog";
    dialog.setAttribute("aria-labelledby", "enrichment-title");
    let stageId;
    let busy = false;
    let updated = false;
    const resume = () => {
      const saved = entries();
      const draft = stages.filter(stage => !saved[stage.id]?.completed && saved[stage.id]?.text?.trim())
        .sort((a, b) => saved[b.id].savedAt.localeCompare(saved[a.id].savedAt))[0];
      return lastStage.get(selectedBrand) || draft?.id ||
        stages.find(stage => !saved[stage.id]?.completed)?.id || stages[0].id;
    };
    stageId = resume();

    function draw() {
      const stage = stages.find(item => item.id === stageId);
      const entry = entries()[stageId];
      const complete = enrichmentProgress(entries());
      dialog.innerHTML = `
        <div class="enrichment-heading">
          <h2 id="enrichment-title">Enriquecimento de contexto e dados da empresa</h2>
          <button type="button" data-enrichment-close aria-label="Fechar">${icon("x")}</button>
        </div>
        <label>Empresa<select name="enrichment-company">${companies.map(company =>
          '<option value="' + escape(company.brand) + '"' +
          (company.brand === selectedBrand ? " selected" : "") + ">" +
          escape(company.label) + "</option>").join("")}</select></label>
        <label class="enrichment-progress">Progresso <strong>${complete}% concluído</strong>
          <progress max="100" value="${complete}"></progress>
        </label>
        <div class="enrichment-body">
          <ul aria-label="Etapas">${stages.map(item => {
            const saved = entries()[item.id];
            const status = saved?.completed ? "Concluída" : saved?.text?.trim() ? "Rascunho" : "Pendente";
            return '<li><button type="button" data-stage="' + item.id + '"' +
              (item.id === stageId ? ' aria-current="step"' : "") + ">" +
              item.title + "<small>" + status + "</small></button></li>";
          }).join("")}</ul>
          <form>
            <label><strong>${stage.title}</strong><small>${stage.prompt}</small>
              <textarea name="context" maxlength="12000" rows="6"></textarea>
            </label>
            <div class="enrichment-actions">
              <button type="button" data-enrichment-close>Salvar e continuar depois</button>
              <button type="submit" class="primary">${entry?.completed ? "Atualizar documento" : "Concluir etapa"}</button>
            </div>
          </form>
        </div>
        <p role="status" class="enrichment-feedback" aria-live="polite"></p>`;
      dialog.querySelector("textarea").value = entry?.text || "";
      dialog.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
        event.stopPropagation();
        void persist(true, () => {
          draw();
          dialog.querySelector("textarea").focus();
          dialog.querySelector("[role=status]").textContent = "Documento salvo no acervo.";
        });
      };
    }

    async function persist(publish, next) {
      if (busy) return;
      const text = dialog.querySelector("textarea").value;
      const status = dialog.querySelector("[role=status]");
      if (publish && !text.trim()) {
        status.textContent = "Preencha a etapa antes de concluí-la.";
        dialog.querySelector("textarea").focus();
        return;
      }
      if (publish || text !== (entries()[stageId]?.text || "")) {
        busy = true;
        const controls = [...dialog.querySelectorAll("button, select, textarea")];
        controls.forEach(control => { control.disabled = true; });
        status.textContent = "Salvando…";
        try {
          await save({ brand: selectedBrand, stageId, text, publish });
          updated = true;
          updateTrigger();
        } catch (error) {
          status.textContent = error.message;
          dialog.querySelector("select").value = selectedBrand;
          return;
        } finally {
          busy = false;
          controls.forEach(control => { control.disabled = false; });
        }
      }
      next();
    }

    const close = () => persist(false, () => dialog.close());
    dialog.onclick = (event) => {
      const button = event.target.closest("button");
      if (button?.hasAttribute("data-enrichment-close")) void close();
      else if (button?.dataset.stage && button.dataset.stage !== stageId)
        void persist(false, () => {
          stageId = button.dataset.stage;
          lastStage.set(selectedBrand, stageId);
          draw();
          dialog.querySelector("textarea").focus();
        });
    };
    dialog.onchange = (event) => {
      if (event.target.name !== "enrichment-company") return;
      const brand = event.target.value;
      void persist(false, () => {
        selectedBrand = brand;
        stageId = resume();
        updateTrigger();
        draw();
        dialog.querySelector("select").focus();
      });
    };
    dialog.oncancel = (event) => {
      event.preventDefault();
      void close();
    };
    dialog.onclose = () => {
      dialog.remove();
      if (updated && trigger.isConnected) refresh();
      main.querySelector(".enrichment-trigger")?.focus();
    };
    draw();
    main.append(dialog);
    dialog.showModal();
    dialog.querySelector("select").focus();
  };
}
