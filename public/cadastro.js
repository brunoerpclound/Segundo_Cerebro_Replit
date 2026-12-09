const main = document.querySelector("main");
const labels = ["Conta", "Integração", "Perfil", "Ativação"];
const profiles = {
  personal: ["Pessoal", "Estudos, ideias e projetos pessoais."],
  professional: ["Profissional", "Clientes, processos e projetos de trabalho."],
  both: [
    "Pessoal e profissional",
    "Uma Caixa de Entrada e um Grafo, com pastas por finalidade.",
  ],
};
const escape = (text = "") =>
  String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
async function api(action, data = {}) {
  const response = await fetch("/api/onboarding/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

let status, draft, step, method;
const googleError = new URLSearchParams(location.search).get("erro");
let message = googleError === "conta-drive"
  ? "Autorize o Drive com a mesma conta Google que você usou para entrar."
  : googleError
    ? "A autorização do Google não foi concluída. Tente novamente ou escolha outra opção."
    : "";
history.replaceState(null, "", "/cadastro/");
const terms = () => `<label class="consent"><input type="checkbox" name="terms" required ${draft.accepted ? "checked" : ""}> <span>Aceito os <a href="/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</span></label>`;
function choice(name, value, label, description) {
  return `<label class="choice"><input required type="radio" name="${name}" value="${value}" ${draft[name] === value ? "checked" : ""}><span><strong>${label}</strong><small>${description}</small></span></label>`;
}
function screen() {
  if (draft.googleAccount)
    return `
      <h1>${status.driveAvailable && !status.drive ? "Conecte seu Google Drive" : "Seu Segundo Cérebro está quase pronto"}</h1>
      <p>Conectado ao Google como <strong>${escape(draft.email)}</strong></p>
      ${status.driveAvailable && !status.drive ? "<p>Os documentos aprovados na Caixa de Entrada serão copiados para a pasta Segundo Cérebro no seu Drive.</p>" : ""}
      ${status.drive ? `<p>Drive conectado a <strong>${escape(status.drive)}</strong></p>` : ""}
      ${draft.accepted ? "" : terms()}`;
  if (step === 0)
    return `
    <h1>Vamos criar seu Segundo Cérebro</h1><p>Organize suas ideias, documentos e conhecimentos em um só lugar.</p>
    ${
      status.draft
        ? `<p>Conta selecionada <strong>${escape(draft.email)}</strong></p>`
        : `
      ${status.google ? '<a class="button wide" href="/auth/google/account">Continuar com Google</a>' : ""}
      ${method ? "" : '<button class="wide" type="button" data-action="email">Continuar com e-mail</button>'}`
    }
    ${
      method || status.draft
        ? `<label>Nome completo<input name="name" required autocomplete="name" maxlength="120" value="${escape(draft.name)}"></label>
      ${status.draft ? "" : '<label>E-mail<input name="email" type="email" required autocomplete="email" maxlength="254"></label><label>Senha<input name="password" type="password" required autocomplete="new-password" minlength="8" maxlength="128"><small>Use pelo menos 8 caracteres.</small></label>'}
      ${terms()}`
        : ""
    }`;
  if (step === 1)
    return `
    <h1>Conecte seu Google Drive</h1><p>Os novos arquivos aprovados serão copiados para uma pasta do Segundo Cérebro no seu Drive.</p>
    ${status.drive ? `<p role="status">✓ Google Drive conectado<br><strong>${escape(status.drive)}</strong></p>` : ""}
    ${status.driveAvailable ? `<a class="button wide" href="/auth/google/drive">${status.drive ? "Trocar conta do Drive" : "Conectar Google Drive"}</a>` : "<p>Você poderá conectar o Drive em Configurações quando a integração estiver disponível.</p>"}`;
  if (step === 2)
    return `
    <h1>Como você pretende usar o Segundo Cérebro?</h1><p>Vamos preparar as pastas para sua rotina.</p>
    ${Object.entries(profiles)
      .map(([value, [label, description]]) =>
        choice("profile", value, label, description),
      )
      .join("")}
    <label id="company" ${draft.profile && draft.profile !== "personal" ? "" : "hidden"}>Nome da empresa ou marca <small>Opcional</small>
    <input name="company" maxlength="120" placeholder="Minha Empresa" value="${escape(draft.company)}"></label>`;
  return `<h1>Como deseja começar, ${escape(draft.name.split(/\s+/)[0])}?</h1><p>Escolha o conteúdo inicial das suas pastas.</p>
    ${choice("examples", "yes", "Começar com exemplos", "Explore pastas e documentos fictícios que você pode editar.")}
    ${choice("examples", "no", "Começar do zero", "Inicie com pastas vazias para seus próprios arquivos.")}
    <details><summary>Revisar minhas escolhas</summary><dl>
    <dt>Conta</dt><dd>${escape(draft.email)}</dd>
    <dt>Google Drive</dt><dd>${status.drive ? escape(status.drive) : "Configurar depois"}</dd>
    <dt>Perfil</dt><dd>${profiles[draft.profile][0]}</dd>
    ${draft.profile !== "personal" ? `<dt>Empresa</dt><dd>${escape(draft.company || "Profissional")}</dd>` : ""}
    </dl></details>`;
}
function render(focus = true) {
  const quick = draft.googleAccount;
  const connect = quick && status.driveAvailable && !status.drive;
  main.innerHTML = `
    <a class="wordmark" href="/"><img src="/layers.svg" alt=""> Segundo Cérebro</a>
    <section class="signup-card" aria-label="Cadastro">
      ${quick ? "" : `<ol class="steps" aria-label="Etapas do cadastro">${labels
        .map(
          (name, index) =>
            `<li ${index === step ? 'aria-current="step"' : index < step ? 'class="done"' : ""}><span aria-hidden="true">${index < step ? "✓" : index + 1}</span>${name}</li>`,
        )
        .join("")}</ol>`}
      <form>${screen()}<div role="alert">${escape(message)}</div>
      <footer>${quick
        ? connect
          ? '<button type="submit" value="later">Configurar depois</button><button type="submit" class="primary" value="connect">Autorizar Google Drive</button>'
          : '<button type="submit" class="primary" value="later">Abrir Caixa de Entrada</button>'
        : `${step ? '<button type="button" data-action="back">Voltar</button>' : ""}
      ${step || method || status.draft ? `<button class="${step === 1 && !status.drive && status.driveAvailable ? "" : "primary"}">${step === 3 ? "Ativar meu Segundo Cérebro" : step === 1 && !status.drive ? "Configurar depois" : "Continuar →"}</button>` : ""}`}</footer>
      </form>
    </section>
    <a href="/">Já tenho uma conta. Entrar</a>`;
  const heading = main.querySelector("h1");
  heading.tabIndex = -1;
  if (focus) heading.focus();
}

main.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if (action === "back") step--;
  if (action === "email") method = true;
  message = "";
  render();
});
main.addEventListener("change", (event) => {
  if (event.target.name === "profile")
    main.querySelector("#company").hidden = event.target.value === "personal";
  if (event.target.name === "examples") draft.examples = event.target.value;
});
main.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  const button = event.submitter;
  const buttons = [...form.querySelectorAll('button:not([type]), button[type="submit"]')];
  buttons.forEach((control) => { control.disabled = true; });
  try {
    if (draft.googleAccount) {
      const result = await api("start", {
        terms: fields.terms === "on",
        connect: button?.value === "connect",
      });
      location.assign(result.authorize ? "/auth/google/start" : "/?aba=caixa");
      return;
    }
    if (step === 0) {
      await api("account", { ...fields, terms: fields.terms === "on" });
      status = await api("status");
      Object.assign(draft, status.draft);
    } else if (step === 1) {
      await api("draft", { driveDone: true });
    } else if (step === 2) {
      await api("draft", fields);
      Object.assign(draft, fields);
      if (draft.profile === "personal") draft.company = "";
    } else {
      if (button) button.textContent = "Preparando suas pastas…";
      await api("activate", {
        profile: draft.profile,
        company: draft.company,
        examples: fields.examples === "yes",
      });
      location.replace("/?aba=caixa");
      return;
    }
    message = "";
    step++;
    render();
  } catch (error) {
    form.querySelector("[role=alert]").textContent = error.message;
    buttons.forEach((control) => { control.disabled = false; });
    if (button) {
      if (step === 3) button.textContent = "Ativar meu Segundo Cérebro";
    }
  }
});
try {
  status = await api("status");
  if (status.complete) location.replace("/?aba=caixa");
  else {
    draft = status.draft || {};
    step = !draft.accepted
      ? 0
      : message
        ? 1
        : draft.profile
          ? 3
          : draft.driveDone
            ? 2
            : 1;
    render(false);
  }
} catch {
  main.innerHTML =
    '<p role="alert">Não foi possível carregar o cadastro.</p><a href="/cadastro/">Tentar novamente</a>';
}
