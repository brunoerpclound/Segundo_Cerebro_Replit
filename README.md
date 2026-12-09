# Segundo Cérebro

Acervo empresarial para equipes e agentes de IA.

## Execução local

Instale as dependências com `pnpm install --frozen-lockfile` e inicie com
`pnpm start`. A aplicação abre em `http://127.0.0.1:4173`. Use `SC_DATA`
para apontar o PGlite para uma pasta separada ao testar migrações.

## Fila de extração

Use Node.js 22.13 ou posterior. A fila roda no processo do servidor e mantém os
trabalhos no banco. Configure `SC_PROCESSING_CONCURRENCY` para o máximo
global (padrão 4) e `SC_PROCESSING_PER_TENANT` para o máximo por cliente
(padrão 2, limitado pelo máximo global). Use os mesmos valores nas réplicas.
Na Replit, mantenha o processo ativo para que a fila avance em segundo plano.

A extração processa notas, TXT, Markdown, CSV e PDFs com texto. PDFs sem
texto e imagens são encaminhados à revisão manual com indicação de OCR.
Cada resultado guarda até 120 mil caracteres e examina até 100 páginas de
PDF. Falhas temporárias têm até três novas tentativas; o original continua
disponível para revisão.

## OpenRouter e cotas de IA

Configure `OPENROUTER_API_KEY` nos Secrets do ambiente e atribua ao cliente
uma licença ativa com saldo mensal. A integração usa Jev 1.14
(`typesafe/jev-1.14`, API de decisões) e, para resumos solicitados no envio,
`openai/gpt-oss-20b` pela API de chat. Use
`SC_OPENROUTER_SUMMARY_MODEL` para escolher outro modelo compatível.
As chamadas solicitam roteamento com retenção zero e sem coleta de dados.

O Jev sugere valores do catálogo e pastas da marca, para campos em branco.
Somente as sugestões que atingem o limiar configurado são preenchidas na
revisão. A aprovação continua humana. A IA recebe um trecho do texto
extraído. Arquivos sem texto seguem o fluxo de revisão manual.

Classificação e resumo compartilham a franquia de tokens de entrada, que
renova no primeiro dia de cada mês no horário de São Paulo. A fila reserva
uma estimativa conservadora antes da chamada e registra o consumo informado
pelo OpenRouter. Falhas de rede com consumo desconhecido deixam a reserva
contabilizada e não disparam uma segunda chamada paga. O painel de
Administração mostra o consumo confirmado e as reservas de cada cliente.

## Ambiente de teste na Replit

Importe o repositório privado, use `pnpm start` como comando de execução e
configure `DATABASE_URL` para o banco desse ambiente. A aplicação usa a
porta fornecida em `PORT` e aceita conexões externas na Replit. Em outros
ambientes, use `HOST=0.0.0.0` quando necessário.

Na publicação, selecione **Reserved VM** e o modo **Servidor web**. O
`.replit` mapeia a porta 4173 e a publicação exige PostgreSQL. Depois de
publicar, confira se `/healthz` retorna HTTP 200.

Execute `pnpm test:stage8` para repetir o teste local com um banco isolado.
O teste usa 12 clientes fictícios, envia 120 documentos e faz 600 consultas
com até 30 requisições simultâneas, sem gerar chamadas externas pagas.

Configure `SC_PUBLIC_URL` com o endereço HTTPS do aplicativo. Para habilitar
Google e Drive, forneça `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e
`SC_TOKEN_KEY` em Secrets. Registre a URL HTTPS com o caminho
`/auth/google/callback` como URI de redirecionamento no Google. Preserve a
chave de criptografia original se importar conexões Drive existentes.

No cadastro Google, o usuário entra com sua conta, aceita os termos e
autoriza o Drive com essa mesma conta. O aplicativo solicita `drive.file`,
prepara a pasta Segundo Cérebro e abre a Caixa de Entrada. O usuário também
pode iniciar sem o Drive e conectá-lo depois em Configurações. A fila copia
os documentos aprovados após a conexão.

A importação Git leva o código. Para preservar contas e documentos locais,
migre o banco separadamente e preserve os IDs e relacionamentos. Faça o
primeiro ensaio com uma cópia do banco ou com dados de teste.

## Proprietário da plataforma

Em Secrets, defina `SC_PLATFORM_OWNER_ACCOUNT_ID` e
`SC_PLATFORM_OWNER_EMAIL` com o ID e o e-mail da conta existente e verificada
no banco desse ambiente. Confira o ID após a migração. O provisionamento de
clientes cria um espaço isolado para cada conta.

Com a sessão dessa conta, `POST /api/platform/access` com corpo JSON
`{}` retorna `{"role":"platform_owner"}`. Uma sessão de cliente comum recebe
HTTP 403. Esta rota verifica o acesso que será usado pela administração de
planos e licenças.

## Fila de documentos em Autoscale

No servidor web, defina `SC_PROCESSING_SCHEDULED=1` quando houver um
agendador ativo. Execute `node server.js --process-queue` no agendador
com a mesma `DATABASE_URL` de produção e as configurações do OpenRouter.
O comando processa um lote de até 16 tentativas por execução
(`SC_PROCESSING_BATCH_SIZE`) e encerra, sem iniciar a API.
Trabalhos com novas tentativas futuras ficam para outra execução.
Valide o agendamento com o banco de produção antes de desativar o
processador contínuo.

## Conexões MCP


Com uma licença ativa que inclua conexões MCP, o responsável pelo espaço
pode abrir **Configurações → Conexões MCP** e autorizar as empresas e o nível
de acesso de um agente. A URL usa o domínio configurado em `SC_PUBLIC_URL` e
o caminho `/mcp`, com transporte Streamable HTTP.

- **Token de acesso.** Configure o agente com a URL e o cabeçalho
  `Authorization: Bearer <token>`. O painel exibe o token uma vez.
- **OAuth com PKCE S256.** Cadastre a URL exata de retorno e use o ID
  mostrado no painel como `client_id` público, sem segredo. O cliente deve
  aceitar registro prévio. A descoberta usa
  `/.well-known/oauth-protected-resource/mcp`; o escopo é `documents`.
  Tokens de acesso valem uma hora e as credenciais de renovação são rotativas.

O agente pode listar empresas e pastas, pesquisar e consultar documentos
salvos. Com permissão de escrita, pode criar notas Markdown e atualizar
documentos editáveis informando a versão retornada pela consulta. A escrita
MCP salva diretamente no acervo do Segundo Cérebro. A leitura de anexos
expõe o texto disponível, como texto extraído de PDF. O MCP opera sobre o
acervo da plataforma e os exemplos ficam fora das consultas.

Cada autorização ocupa uma vaga do plano. Ao reduzir o limite, as conexões
mais novas ficam suspensas até haver vagas. Ao revogar, o agente perde o
acesso e a vaga pode ser usada por outra conexão. O painel mostra as
operações recentes e o último uso de cada conexão.
