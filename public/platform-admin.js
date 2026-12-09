export async function platformAdmin(section, api, escape) {
  section.innerHTML = '<h1>Administração da plataforma</h1><p role="status">Carregando planos e licenças…</p>';
  try {
    const overview = await api("platform/overview");
    if (!overview || !section.isConnected) return;
    const { plans, clients } = overview;
    const options = (items, label) => items.map((item) =>
      '<option value="' + escape(item.id) + '">' + escape(label(item)) + '</option>').join("");
    const limit = (name, label, max) =>
      '<label>' + label + '<input name="' + name + '" type="number" min="0" max="' +
      max + '" step="1" required></label>';
    section.innerHTML = `
      <h1>Administração da plataforma</h1>
      <form>
        <h2>Planos e cotas</h2>
        <label>Plano<select name="id"><option value="">Novo plano</option>${options(plans, p => p.name)}</select></label>
        <label>Nome do plano<input name="name" maxlength="80" required></label>
        ${limit("companies", "Empresas", 2147483647)}
        ${limit("tokens", "Tokens de entrada por mês", Number.MAX_SAFE_INTEGER)}
        ${limit("mcp", "Conexões MCP ativas", 2147483647)}
        <button class="primary">Salvar plano</button>
      </form>
      <form>
        <h2>Licenças</h2>
        <label>Cliente<select name="tenantId" required><option value="">Selecione</option>
          ${options(clients, c => c.company ? c.company + " · " + c.email : c.email)}
        </select></label>
        <label>Plano atribuído<select name="planId" required><option value="">Selecione</option>${options(plans, p => p.name)}</select></label>
        <label>Situação<select name="active"><option value="true">Ativa</option><option value="false">Suspensa</option></select></label>
        <p data-token-usage hidden></p>
        <button class="primary" ${plans.length && clients.length ? "" : "disabled"}>Salvar licença</button>
        ${!plans.length ? "<p>Crie um plano para atribuir licenças.</p>" : ""}
      </form>
      <p role="status" aria-live="polite"></p>`;
    const [planForm, licenseForm] = section.querySelectorAll("form");
    const status = section.querySelector("[role=status]");
    const planFields = planForm.elements;
    const licenseFields = licenseForm.elements;
    planFields.id.onchange = () => {
      const plan = plans.find(p => String(p.id) === planFields.id.value);
      for (const field of ["name", "companies", "tokens", "mcp"])
        planFields[field].value = plan?.[field] ?? "";
    };
    licenseFields.tenantId.onchange = () => {
      const client = clients.find(c => c.id === licenseFields.tenantId.value);
      licenseFields.planId.value = client?.planId ?? "";
      licenseFields.active.value = String(client?.active ?? true);
      const usage = licenseForm.querySelector("[data-token-usage]");
      usage.hidden = !client;
      if (client) {
        const number = (value) => BigInt(value).toLocaleString("pt-BR");
        const plan = plans.find(p => p.id === client.planId);
        usage.textContent = number(client.tokensUsed) + " tokens confirmados neste mês" +
          (plan ? " de " + number(plan.tokens) : "") +
          " · " + number(client.tokensReserved) + " reservados ou sem confirmação.";
      }
    };
    const submit = (form, action, payload, message) => {
      form.onsubmit = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const button = form.querySelector("button");
        button.disabled = true;
        status.textContent = "Salvando…";
        try {
          const response = await api("platform/" + action, payload());
          if (!response || !section.isConnected) return;
          const selectedPlan = action === "plan" ? response.id : planFields.id.value;
          const selectedClient = licenseFields.tenantId.value;
          await platformAdmin(section, api, escape);
          const [nextPlan, nextLicense] = section.querySelectorAll("form");
          if (!nextLicense) return;
          nextPlan.elements.id.value = selectedPlan;
          nextPlan.elements.id.onchange();
          nextLicense.elements.tenantId.value = selectedClient;
          nextLicense.elements.tenantId.onchange();
          section.querySelector("[role=status]").textContent = message;
          (action === "plan" ? nextPlan : nextLicense).querySelector("button").focus();
        } catch (error) {
          status.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
    };
    submit(planForm, "plan", () => ({
      id: planFields.id.value ? Number(planFields.id.value) : null,
      name: planFields.name.value,
      companies: planFields.companies.valueAsNumber,
      tokens: planFields.tokens.valueAsNumber,
      mcp: planFields.mcp.valueAsNumber,
    }), "Plano salvo. As cotas valem para todas as licenças vinculadas.");
    submit(licenseForm, "license", () => ({
      tenantId: licenseFields.tenantId.value,
      planId: Number(licenseFields.planId.value),
      active: licenseFields.active.value === "true",
    }), "Licença salva.");
  } catch (error) {
    section.querySelector("[role=status]").textContent = error.message;
  }
}
