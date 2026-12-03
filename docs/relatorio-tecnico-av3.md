# Relatório técnico — Unifor Biblioteca API

## 1. Visão geral

O Unifor Biblioteca é formado por dois sistemas que se comunicam por HTTPS:

1. o aplicativo móvel, responsável pelas telas dos perfis aluno e bibliotecário;
2. esta API REST, responsável pela autenticação, autorização, regras de negócio, integrações externas e acesso ao Firestore.

A API está publicada em <https://api.uni-books.app>, e o contrato interativo está em <https://api.uni-books.app/docs>. O design do aplicativo está no [Style Guide do Figma](https://www.figma.com/design/Xg3hlqOp5v0XGT7P7ZooIp/Unifor-Biblioteca-%E2%80%94-Style-Guide?node-id=0-1).

Este relatório descreve a versão final do código. Mudanças feitas numa branch só passam a representar a produção depois do pull request, da integração na `main` e de um novo deploy.

## 2. Atendimento aos requisitos mínimos da disciplina

| Requisito | Implementação e evidência |
|---|---|
| Integração entre pelo menos dois sistemas | Aplicativo móvel e API REST trocam JSON por HTTPS. O app não acessa o Firestore diretamente. |
| API externa | Open Library e BrasilAPI enriquecem livros por ISBN; FeriadosAPI fornece feriados; Gemini atende o Assistente. |
| Autenticação | Firebase Authentication, passkeys WebAuthn e alternativa de matrícula/senha. Logout revoga os refresh tokens. |
| Três endpoints protegidos | Há dezenas. Exemplos: `POST /loans`, `GET /me/queues` e `POST /librarian/loans/{loanId}/return`. |
| Permissão por perfil | Middlewares distinguem `student` e `librarian`. Sem sessão retorna 401; perfil errado retorna 403. |
| Documentação | README, OpenAPI/Swagger e documentos técnicos em `docs/`. |
| Repositório e versionamento | Código versionado no GitHub, com branches curtas, pull requests e commits por módulo. |
| Implantação | Contêiner Node.js no Google Cloud Run, HTTPS e domínio próprio. Firestore e Firebase Authentication armazenam dados e contas. |

### Observação sobre a fonte de livros

A proposta inicial mencionava Google Books. A implementação final usa **Open Library + BrasilAPI**, que cumprem a mesma integração por ISBN e melhoram a cobertura de sinopse em português. O código, o Swagger e o README já refletem essa decisão. Se a avaliação exigir especificamente o nome “Google Books”, e não apenas uma API externa, essa troca deve ser alinhada com o professor antes da apresentação.

## 3. Arquitetura

```mermaid
flowchart LR
    App[Aplicativo móvel] -->|HTTPS + JSON| API[API Node.js / Express]
    API --> Auth[Firebase Authentication]
    API --> DB[(Firestore)]
    API --> Books[Open Library + BrasilAPI]
    API --> Holidays[FeriadosAPI]
    API --> AI[Gemini]
    API --> Notices[Expo Push + Resend]
    Scheduler[Cloud Scheduler] -->|OIDC| API
```

A requisição percorre as camadas `route → controller → service → repository`. As rotas declaram caminhos e permissões; controllers validam entrada e formam a resposta; services executam regras e transações; repositories concentram o acesso ao Firestore. Regras puras e schemas Zod são reaproveitados entre fluxos e testes.

O projeto está separado nos módulos `auth`, `catalog`, `loans`, `queues`, `fines`, `desk`, `saved`, `notifications`, `library`, `recommendations`, `assistant` e `jobs`.

## 4. Autenticação e autorização

O aluno pode usar passkey como forma principal de entrada. A chave privada permanece no aparelho; a API guarda somente a chave pública e valida desafios de uso único. A alternativa de matrícula e senha usa o Firebase Authentication, sem armazenar senhas no Firestore.

Depois do login, o aplicativo envia `Authorization: Bearer <ID token>`. A API:

1. valida o ID token e sua revogação com o Firebase Admin;
2. lê `users/{uid}`;
3. exige conta ativa;
4. aplica o perfil exigido pela rota.

As rotas reutilizam três conjuntos de middleware: `anySession`, `studentSession` e `librarianSession`. Isso mantém o comportamento consistente:

- 401: token ausente, inválido, vencido ou revogado;
- 403: usuário autenticado sem o perfil exigido, conta desativada ou perfil inexistente.

O logout revoga os refresh tokens. A redefinição de senha também encerra sessões anteriores.

## 5. Regras de negócio principais

- Até 10 empréstimos ativos por aluno.
- Prazo de empréstimo de 14 dias e uma renovação, desde que não exista atraso nem fila.
- Pedido aguardando retirada por 2 dias úteis.
- Até 7 filas ativas por aluno.
- Quem ganha a vez na fila tem 24 horas para confirmar.
- Multa de R$ 2,00 por dia útil de atraso, congelada na devolução.
- Fins de semana, feriados, recessos e horário de fechamento participam do cálculo dos prazos.
- Operações que alteram vários documentos usam transações do Firestore.
- O bibliotecário pode listar livros com fila por `GET /librarian/books?filter=with_queue`; o filtro acontece antes da paginação.

## 6. Integrações externas

### Open Library e BrasilAPI

O endpoint de ISBN consulta as duas fontes em paralelo e combina os resultados. A Open Library tem prioridade para título, autores, capa e assuntos; a BrasilAPI preenche lacunas e fornece sinopse. Falha de uma fonte não impede a outra. Busca e página do acervo usam somente dados salvos, portanto continuam funcionando quando os serviços externos estão fora do ar.

### FeriadosAPI

Os feriados são armazenados por ano no Firestore. Os cálculos de prazo usam esse cache, e uma rotina semanal o atualiza. Isso reduz dependência da rede e evita ultrapassar o limite da API externa.

### Gemini

O Assistente ensina a usar o aplicativo, pesquisa o acervo e propõe empréstimo ou fila. Uma proposta só é executada depois de confirmação do aluno, usando os mesmos services e regras das rotas normais. Dados pessoais desnecessários não são enviados ao modelo.

### Resend e Expo Push

Resend envia tokens e avisos por e-mail. Expo envia push no Android. Cada aviso também é salvo dentro do aplicativo; assim uma falha externa não apaga a notificação.

## 7. Segurança

Além do controle de sessão e perfil, a API contém:

- validação Zod para corpo, parâmetros, query e ambiente;
- tokens de e-mail armazenados como hash e com validade, uso único e limite de tentativas;
- desafios de passkey de uso único;
- segredos no Secret Manager em produção e `.env` ignorado pelo Git localmente;
- regras do Firestore que negam acesso direto de clientes;
- logs sem corpo, senha ou cabeçalho de autorização;
- limite de requisições em cadastro, senha, passkeys, consulta por ISBN e mensagens ao Assistente;
- respostas 429 com `Retry-After`;
- auditoria de dependências de produção no CI.

O limitador de requisições é local a cada instância do Cloud Run. Ele contém rajadas e reduz abuso acidental, mas uma implantação de maior escala deveria acrescentar limitação distribuída na borda.

## 8. Qualidade e testes

A suíte tem mais de 1.600 testes e cobre regras, schemas, datas, serviços, repositories e permissões das rotas. O Firestore dos testes é uma implementação em memória; nenhum teste acessa produção.

O teste de integração `src/integration/circulation-flow.integration.test.ts` sobe um servidor HTTP local, monta os roteadores reais e verifica:

- 401 para chamadas sem sessão;
- 403 para perfil errado;
- pedido de empréstimo pelo aluno;
- retirada pelo bibliotecário;
- devolução pelo bibliotecário;
- atualização coerente de exemplar, livro e contadores do aluno.

O GitHub Actions executa, em cada pull request e push para `main`:

```text
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm audit --omit=dev --audit-level=high
```

## 9. Implantação e operação

O build TypeScript é empacotado em um contêiner e publicado no Google Cloud Run. O serviço usa HTTPS, domínio próprio, no máximo duas instâncias e segredos do Secret Manager. O Cloud Scheduler chama as rotinas com token OIDC de uma conta de serviço exclusiva.

Depois de cada deploy devem ser conferidos:

1. `GET /health` responde 200;
2. `/docs` abre o Swagger;
3. uma rota protegida sem token responde 401;
4. aluno em rota de bibliotecário responde 403;
5. consulta de ISBN e FeriadosAPI funcionam;
6. pedido, retirada e devolução funcionam no aplicativo;
7. logs não expõem dados sensíveis.

## 10. Organização da etapa final

Com a redução da equipe, as pendências finais foram concentradas em uma pessoa: correção das dependências, rate limiting, filtro de livros com fila, testes de integração, CI e relatório. O histórico anterior do repositório continua preservando a autoria das partes já implementadas.

Cada grupo de mudanças deve permanecer em commit próprio e entrar na `main` por pull request. O deploy deve ser feito somente depois da revisão e da integração, para que produção e repositório permaneçam alinhados.

## 11. Limitações e próximos passos

- O rate limiting não compartilha contadores entre instâncias.
- Os testes de integração usam Firestore em memória; um teste de fumaça pós-deploy ainda depende do ambiente publicado.
- O login por senha acontece pelo SDK do Firebase no aplicativo; a API cria a conta, protege os recursos e revoga a sessão no logout.
- Mudanças da branch final só estarão na URL pública depois do merge e do deploy.
- A descrição do repositório no GitHub deve mencionar Open Library e BrasilAPI, não Google Books.
