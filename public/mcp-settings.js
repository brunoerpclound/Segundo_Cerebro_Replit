export async function mcpSettings(panel, api, escape) {
  panel.innerHTML = '<h1>Conexões MCP</h1><p role="status">Carregando conexões…</p>';
  const operations = {
    list_companies: "Listou empresas", list_folders: "Listou pastas",
    search_documents: "Pesquisou documentos", get_document: "Consultou documento",
    create_document: "Criou documento", update_document: "Editou documento",
  };
  const date = (value) => new Date(value).toLocaleString("pt-BR");
  async function load(created) {
    const overview = await api("mcp/overview");
    if (!overview || !panel.isConnected) return;
    const { limit, companies, resource, connections, audit } = overview;
    const label = (brand) => companies.find(company => company.brand === brand)?.label || brand;
    const unrevoked = connections.filter(connection => !connection.revokedAt).length;
    const available = unrevoked < limit && companies.length;
    panel.innerHTML = `
      <h1>Conexões MCP</h1>
      <label>Endereço do servidor<input readonly value="${escape(resource)}"></label>
      <p>${Math.min(unrevoked, limit)} de ${limit} conexões ativas no plano</p>
      ${created ? `<section class="mcp-created"><h2>Conexão criada</h2>
        ${created.token
          ? `<label>Token de acesso<input readonly value="${escape(created.token)}"></label>
             <p>Copie o token agora. O agente deve enviá-lo no cabeçalho <code>Authorization: Bearer</code>.</p>`
          : `<label>ID do cliente OAuth<input readonly value="${escape(created.id)}"></label>
             <p>Use este ID no agente e conclua a autorização pelo navegador.</p>`}
        </section>` : ""}
      <form>
        <h2>Nova conexão</h2>
        ${!limit ? "<p>Uma licença ativa com conexões MCP é necessária.</p>"
          : !companies.length ? "<p>Cadastre uma empresa para conceder acesso.</p>"
          : !available ? "<p>Revogue uma conexão para liberar uma vaga.</p>" : ""}
        <fieldset ${available ? "" : "disabled"}>
          <label>Nome do agente<input name="name" maxlength="80" required></label>
          <label>Permissão<select name="permission"><option value="read">Consulta</option><option value="write">Consulta, criação e edição</option></select></label>
          <label>Autenticação<select name="mode"><option value="token">Token de acesso</option><option value="oauth">OAuth com PKCE</option></select></label>
          <label data-mcp-redirect hidden>URL de retorno do agente<input name="redirectUri" type="url" maxlength="2000" disabled></label>
          <fieldset class="mcp-companies"><legend>Empresas autorizadas</legend>${companies.map(company =>
            `<label><input name="brand" type="checkbox" value="${escape(company.brand)}">${escape(company.label)}</label>`).join("")}</fieldset>
          <button type="submit" class="primary">Criar conexão</button>
        </fieldset>
      </form>
      <p role="status" aria-live="polite"></p>
      <section><h2>Conexões</h2>
        ${connections.length ? `<ul class="mcp-list">${connections.map(connection => `<li>
          <div><strong>${escape(connection.name)}</strong> ·
            ${connection.revokedAt ? "Revogada" : connection.rank <= limit ? "Ativa" : "Suspensa pelo plano"}
            <p>${escape(connection.brands.map(label).join(", "))} · ${connection.canWrite ? "Consulta e edição" : "Consulta"}</p>
            ${connection.redirectUri ? `<p>OAuth · ID do cliente ${escape(connection.id)}</p>` : ""}
            ${connection.lastUsedAt ? `<p>Último uso em ${escape(date(connection.lastUsedAt))}</p>` : ""}
          </div>
          ${connection.revokedAt ? "" : `<button type="button" data-mcp-revoke="${escape(connection.id)}"
            aria-label="Revogar acesso de ${escape(connection.name)}">Revogar acesso</button>`}
        </li>`).join("")}</ul>` : "<p>Nenhuma conexão criada.</p>"}
      </section>
      <section><h2>Atividade recente</h2>
        ${audit.length ? `<ul class="mcp-list">${audit.map(item => `<li>
          <span><strong>${escape(item.name)}</strong> · ${escape(operations[item.operation] || item.operation)}
            ${item.brand ? " · " + escape(label(item.brand)) : ""}</span>
          <time datetime="${escape(item.created_at)}">${escape(date(item.created_at))}</time>
        </li>`).join("")}</ul>` : "<p>Nenhuma atividade registrada.</p>"}
      </section>`;
    const info = panel.querySelector("[role=status]");
    const form = panel.querySelector("form");
    const setOAuth = () => {
      const oauth = form.elements.mode.value === "oauth";
      panel.querySelector("[data-mcp-redirect]").hidden = !oauth;
      form.elements.redirectUri.disabled = !oauth;
      form.elements.redirectUri.required = oauth;
    };
    form.elements.mode.onchange = setOAuth;
    form.onsubmit = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const data = new FormData(form);
      const brands = data.getAll("brand");
      if (!brands.length) {
        info.textContent = "Selecione ao menos uma empresa.";
        form.querySelector('input[name="brand"]')?.focus();
        return;
      }
      const button = event.submitter;
      button.disabled = true;
      info.textContent = "Criando conexão…";
      try {
        const next = await api("mcp/create", { name: data.get("name"), brands,
          canWrite: data.get("permission") === "write", mode: data.get("mode"), redirectUri: data.get("redirectUri") });
        if (next) {
          await load(next);
          panel.querySelector(".mcp-created input")?.focus();
        }
      } catch (error) {
        info.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
    panel.querySelectorAll("[data-mcp-revoke]").forEach(button => {
      button.onclick = async () => {
        if (!window.confirm("Revogar esta conexão? O agente perderá o acesso.")) return;
        button.disabled = true;
        try {
          if (await api("mcp/revoke", { id: button.dataset.mcpRevoke })) {
            await load();
            panel.querySelector("[role=status]").textContent = "Acesso revogado.";
            panel.querySelector('[role="status"]').tabIndex = -1;
            panel.querySelector('[role="status"]').focus();
          }
        } catch (error) {
          info.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
    });
  }
  try {
    await load();
  } catch (error) {
    panel.querySelector("[role=status]").textContent = error.message;
  }
}
