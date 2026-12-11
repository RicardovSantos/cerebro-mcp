<p align="center">
  <img src="docs/images/banner.svg" alt="Cérebro MCP" width="100%">
</p>

<p align="center">
  <a href="https://github.com/RicardovSantos/cerebro-mcp/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/RicardovSantos/cerebro-mcp/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node 22" src="https://img.shields.io/badge/node-%E2%89%A522-339933?logo=node.js&logoColor=white">
  <img alt="MCP" src="https://img.shields.io/badge/protocolo-MCP-6d28d9">
  <img alt="Licença MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-blue">
</p>

> **EN:** An MCP server that turns a folder of Markdown notes (an Obsidian-style vault) into long-term memory for AI assistants. Hybrid retrieval (BM25 + multilingual embeddings → RRF → cross-encoder reranker → graph neighbours), safe writes with human-in-the-loop authorization, and one Git commit per write. Documentation below is in Portuguese.

# Cérebro MCP

Servidor [MCP](https://modelcontextprotocol.io) que transforma uma pasta de notas em Markdown em **memória de longo prazo para assistentes de IA**. O assistente consulta, cria, liga e corrige notas do seu vault: você conversa, ele lembra.

Nasceu de uso real: é o servidor por trás do meu segundo cérebro pessoal, rodando em produção. Este repositório é a versão aberta, com um **vault de exemplo fictício** para você testar em um minuto.

## Por que eu fiz este MCP

| Problema | Solução |
|---|---|
| Toda conversa com IA começava do zero: eu repetia o contexto dos meus projetos, das decisões já tomadas e das minhas preferências. | Transformei uma pasta de notas em Markdown em memória de longo prazo consultável por MCP, com busca que combina palavra exata e significado, e escrita com justificativa que vira um commit. |

## Por que existe

Uma conversa com IA esquece tudo quando termina. Soluções de memória prontas costumam guardar fatos soltos num formato que você não controla. Aqui a memória é:

- **Sua**: arquivos `.md` comuns, abrem no Obsidian, no VS Code ou no `cat`.
- **Conectada**: notas ligadas por `[[wiki-links]]`, cada ligação com uma frase explicando *por que* as duas se relacionam.
- **Auditável**: toda escrita tem justificativa, fica registrada e vira um commit.
- **Controlada por humano**: o agente escreve, mas decisões sensíveis só valem com a sua confirmação explícita.

## Da pergunta à resposta

<p align="center">
  <img src="docs/images/fluxo-pergunta-resposta.png" alt="Fluxo: pergunta, busca híbrida com BM25 e embeddings, fusão RRF, reranker, notas vizinhas, leitura da nota e resposta" width="620">
</p>

A busca principal (`pensar_no_cerebro`) combina duas visões e depois refina:

1. **BM25** acha a palavra exata; **embeddings** (`multilingual-e5-small`) acham o significado, mesmo com sinônimos.
2. **RRF** (Reciprocal Rank Fusion) funde as duas listas por posição, sem precisar calibrar escalas de score incomparáveis.
3. Um **reranker** cross-encoder (`jina-reranker-v2`) relê os 10 melhores candidatos junto com a pergunta e reordena.
4. O **grafo** traz as notas vizinhas, que sustentam ou contradizem o resultado.
5. O agente abre a nota com `ler_nota` antes de afirmar. Se não achar, reformula uma vez; se continuar sem resultado, diz que não há registro, em vez de inventar.

## Arquitetura

<p align="center">
  <img src="docs/images/arquitetura.svg" alt="Diagrama de arquitetura do Cérebro MCP" width="100%">
</p>

## Destaques técnicos

| Tema | O que foi feito |
|---|---|
| **Recuperação** | Busca híbrida com fusão RRF, *contextual retrieval* (o vetor da nota é calculado sobre título, descrição, motivo e ligações, não só sobre o corpo), reranker e expansão por grafo |
| **Modelos locais** | Embeddings e reranker rodam no próprio servidor via ONNX (`@huggingface/transformers`). Nenhum texto das notas sai para API de terceiros |
| **Escrita segura** | `simular: true` mostra o efeito sem gravar; justificativa obrigatória (validada pelo schema Zod); zonas protegidas; detecção de texto que parece credencial |
| **Autorização humana** | Campos como `autorizado_por` só gravam com `confirmado: true` **e** `autorizacao_via`; um status `aprovada` exige os três campos. Teste e simulação nunca contam como aprovação |
| **Backup e histórico** | Cada escrita vira **um** commit pela Git Data API (árvore, commit e referência). Falha de rede não desfaz a escrita |
| **Segurança** | Token Bearer obrigatório (o servidor se recusa a subir sem ele), comparação em tempo constante, checagem de `Host`, container sem root. Veja [SECURITY.md](SECURITY.md) |
| **Qualidade** | 89 testes (`node:test`) cobrindo busca, grafo, escrita, sincronização e autenticação. Rodam offline, com modelos substituídos por vetores determinísticos |
| **Saúde do vault** | `saude_do_cerebro` aponta links quebrados, notas órfãs, nomes repetidos e notas sem descrição |

## Ferramentas MCP (19)

| Grupo | Ferramentas |
|---|---|
| **Buscar e ler** | `pensar_no_cerebro` (principal), `buscar_no_cerebro` (palavra exata), `buscar_semantico` (significado), `ler_nota`, `listar_pastas`, `listar_notas` |
| **Escrever** | `criar_nota`, `editar_nota`, `editar_trecho`, `acrescentar_na_nota`, `renomear_nota`, `mover_nota`, `arquivar_nota`, `apagar_nota` |
| **Organizar** | `sugerir_conexoes`, `conectar_notas`, `adicionar_ao_mapa`, `saude_do_cerebro`, `reconstruir_indice` |

`renomear_nota` e `mover_nota` reescrevem todos os links que apontavam para a nota. `arquivar_nota` é o caminho reversível; `apagar_nota` apaga de verdade (a nota continua só no histórico do git, se o backup estiver ligado).

## Início rápido

Pré-requisito: Node 22 ou superior.

### 1. Local, com o vault de exemplo

```bash
git clone https://github.com/RicardovSantos/cerebro-mcp.git
cd cerebro-mcp/server
npm ci

# Sem token: só para testar na sua máquina. O servidor escuta apenas em 127.0.0.1.
MCP_ALLOW_NO_AUTH=1 npm start
```

Na primeira busca por significado o servidor baixa os modelos (cerca de 400 MB) e monta o índice. Para só ver o encanamento funcionando, sem baixar nada, use `CEREBRO_MODELOS_FALSOS=1` (a busca por palavra funciona; a semântica fica sem sentido).

Teste:

```bash
curl -s localhost:3000/health
# {"status":"ok"}
```

### 2. Com Docker

```bash
cp .env.example .env
# edite o .env e troque o MCP_TOKEN por um valor gerado com: openssl rand -hex 32
docker compose up --build
```

A primeira subida semeia o volume com o vault de exemplo. A porta só abre em `127.0.0.1`; para publicar na internet, coloque um proxy reverso com HTTPS na frente.

> O `Dockerfile` baixa os modelos no build, então precisa de acesso à internet e de espaço em disco. A imagem não foi publicada em nenhum registro.

## Configuração: onde entram as chaves e os segredos

Toda configuração é por variável de ambiente. O arquivo [`.env.example`](.env.example) lista todas, comentadas, **sem nenhum valor real**.

| Variável | Obrigatória | O que é | Onde pôr |
|---|---|---|---|
| `MCP_TOKEN` | **Sim** | Senha de acesso ao `/mcp`. Os clientes mandam `Authorization: Bearer <valor>`. Gere com `openssl rand -hex 32` | `.env` local (ignorado pelo git) ou painel de segredos do orquestrador |
| `GITHUB_TOKEN` | Não | PAT *fine-grained* do GitHub para o backup. Permissão **Contents: Read and write**, limitado a **um** repositório | Só no painel de segredos / `.env`. Nunca em nota, código ou issue |
| `GITHUB_REPO` | Não | `usuario/repositorio` de backup. Use um repositório **privado** | `.env` |
| `GITHUB_BRANCH`, `GITHUB_AUTOR`, `GITHUB_EMAIL` | Não | Branch e assinatura dos commits (padrão: `main`, `Cerebro MCP`) | `.env` |
| `MCP_PUBLIC_HOST` | Não | Hostname público atrás do proxy; outros `Host` são recusados | `.env` |
| `VAULT_DIR` / `INDEX_DIR` | Não | Pastas do vault e do índice. No Docker já apontam para volumes | `.env` |
| `VAULT_OWNER` | Não | Como o agente chama quem manda no vault nas instruções | `.env` |
| `TRAVA_AUTORIZACAO` | Não | `desligada` tira a exigência de `confirmado: true` nos campos de autorização. Padrão: ligada | `.env` |
| `MCP_ALLOW_NO_AUTH` | Não | `1` permite subir sem token, **só em loopback**. Uso local | linha de comando |
| `CEREBRO_MODELOS_FALSOS` | Não | `1` troca os modelos por vetores falsos (testes e demo offline) | linha de comando |

Regras de ouro:

- O `.env` está no `.gitignore`. Confirme com `git status` antes de cada commit.
- Em produção prefira o painel de segredos do seu orquestrador (Docker secrets, Easypanel, Coolify, Fly.io, Railway) a um arquivo no disco.
- O servidor **recusa gravar** texto que pareça credencial (`senha=...`, `token: ...`) em uma nota, a menos que o dono confirme. Mantenha segredos fora do vault.
- Vazou um token? Revogue no GitHub, gere outro e troque o valor. Para o `MCP_TOKEN`, basta mudar a variável e reiniciar.

## Conectar um cliente

Claude Code:

```bash
claude mcp add --transport http cerebro https://SEU-HOST/mcp \
  --header "Authorization: Bearer $MCP_TOKEN"
```

Qualquer cliente MCP que fale HTTP e permita cabeçalho customizado funciona com a mesma URL e o mesmo cabeçalho. Clientes que **não** permitem cabeçalho (algumas telas de "conector" de apps) precisam de um proxy na frente que injete o `Authorization`.

## Usar o seu próprio vault

1. Aponte `VAULT_DIR` para a sua pasta de notas, ou monte-a no volume do Docker.
2. Rode `npm run build:index` (dentro de `server/`) para montar o índice. O servidor também monta sozinho, em segundo plano, se achar o índice vazio.
3. Siga as convenções do [vault de exemplo](examples/vault): um `Mapa-*.md` por pasta, título que **afirma algo**, frontmatter com `description` (o que a nota afirma) e `contexto` (por que importa), e uma frase explicando cada link.

## Veja funcionando

Saída real contra o vault de exemplo (modo `CEREBRO_MODELOS_FALSOS=1`, então a classificação da busca reflete só palavras):

```text
$ buscar_no_cerebro { "consulta": "transação rollback", "limite": 3 }
 1. uma transação sem rollback no erro deixa a conexão do pool travada
 2. Mapa-Erros-e-Correcoes
 3. a api de agendamento usa postgres porque o conflito de horário precisa de transação

$ saude_do_cerebro
 notas: 21   indexadas: 16   links quebrados: 0   órfãs: 0   sem description: 0
```

E a trava de autorização em ação: um agente tenta criar uma estratégia já `aprovada`, com os campos de autorização preenchidos por conta própria, e **não grava nada**:

```text
$ criar_nota { "caminho": "Projetos/Estrategia-Demo/teste.md",
               "conteudo": "...type: estrategia, status: aprovada, autorizado_por: Alice...",
               "justificativa": "demonstracao da trava" }
{
  "aplicado": false,
  "exige_confirmacao_explicita": ["mexe nos campos de autorização humana (só com confirmado:true do dono do vault nesta chamada)"],
  "preview": "  + ---\n  + description: d ..."
}
```

## Testes

```bash
cd server
npm ci
npm test        # 89 testes, rodam offline
```

A suíte sobe o servidor de verdade em portas de teste e fala com ele por HTTP, além de testar os módulos isoladamente. A CI (GitHub Actions) roda os testes e uma varredura de segredos com gitleaks a cada push.

## Estrutura do repositório

```text
cerebro-mcp/
├── server/                 Servidor MCP (Node 22, ESM)
│   ├── server.mjs          Rotas HTTP, autenticação, registro das 19 ferramentas
│   ├── busca.mjs           Fusão RRF, expansão por grafo, formato compacto/completo
│   ├── semantic.mjs        Embeddings e índice vetorial
│   ├── bm25.mjs            Índice lexical
│   ├── reranker.mjs        Cross-encoder
│   ├── contexto.mjs        Texto contextualizado que vira vetor
│   ├── grafo.mjs, links.mjs  Grafo de notas e resolução de [[links]]
│   ├── escrita.mjs         Escrita com zonas protegidas e trava de autorização
│   ├── sync.mjs            Um commit por escrita via Git Data API
│   ├── organizacao.mjs     Saúde do vault e sugestão de conexões
│   └── tests/              89 testes
├── examples/vault/         Vault fictício para demonstração
├── docs/                   Arquitetura e imagens
├── Dockerfile · docker-compose.yml · .env.example
└── SECURITY.md · LICENSE
```

Mais detalhes sobre as decisões de projeto em [docs/arquitetura.md](docs/arquitetura.md).

## Limitações conhecidas

- **Sem benchmark de recuperação.** Os modelos foram escolhidos por critério técnico (E5 é treinado para *retrieval*; o reranker é multilíngue), mas não há conjunto de avaliação medindo precisão. É o próximo passo natural.
- **Token único compartilhado**, sem papéis nem expiração. Adequado para uso pessoal ou de equipe pequena, não para multiusuário.
- **Sem TLS nem limite de requisições embutidos.** Use um proxy reverso.
- **Latência do reranker.** O cross-encoder roda em CPU; por isso só reordena os 10 melhores candidatos e lê apenas os primeiros 300 caracteres de cada um.
- **Dependências com avisos.** Depois do `npm audit fix`, restam 4 avisos no `npm audit` (1 moderado, 3 altos) em dependências transitivas (`sharp`, `tar`, `@hono/node-server`). Dois deles só se resolvem migrando para o `@huggingface/transformers` v4, que muda de versão maior e ainda não foi validado aqui. O Dependabot está ligado para acompanhar.
- **Foco em português.** As instruções que o servidor entrega ao agente estão em PT-BR; os modelos de busca são multilíngues.

## Autor

**Ricardo Santos** · [github.com/RicardovSantos](https://github.com/RicardovSantos)

Licença [MIT](LICENSE).
