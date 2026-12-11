# Decisões de arquitetura

Este documento registra *por que* o servidor é como é. Cada decisão aponta o módulo onde ela vive.

## 1. Busca híbrida com fusão por posição (RRF)

**Onde:** `server/busca.mjs` (`fundirRrf`), `server/server.mjs` (`pensar`).

Busca por palavra (BM25) falha com sinônimo; busca por vetor falha com termo exato e nome próprio. As duas rodam em paralelo e as listas são fundidas por **posição** (`1 / (k + posição)`, com `k = 60`), não por score bruto. O cosseno vive em [0, 1] e o BM25 é ilimitado; somar scores exigiria calibrar escalas incomparáveis a cada mudança do corpus. Com RRF não há nada para calibrar.

## 2. Contextual retrieval

**Onde:** `server/contexto.mjs`.

O texto que vira vetor não é o corpo cru da nota. Ele começa pelo título (a afirmação), depois a `description`, o motivo de a nota existir (`contexto`), as alternativas descartadas e a lista de ligações com a frase de relação. O corpo entra por último e é o que perde espaço quando o texto passa do teto de 3.000 caracteres. Resultado: o vetor representa **o que a nota defende e por quê**, não o vocabulário incidental da prosa.

Os modelos E5 exigem os prefixos `query:` e `passage:`; sem eles a qualidade cai bastante, então o código os aplica.

## 3. Reranker só sobre poucos candidatos

**Onde:** `server/reranker.mjs`.

Um cross-encoder lê o par (pergunta, texto) inteiro e dá uma nota de relevância mais precisa que a fusão por posição, mas custa caro por chamada: medido em CPU, cerca de 4 s para 2.000 caracteres e 0,5 s para 300. Por isso ele só reordena o *pool* de 10 candidatos que o RRF já trouxe, e só lê os 300 primeiros caracteres de cada um (título, descrição e contexto, que é o sinal mais denso).

## 4. Expansão por grafo

**Onde:** `server/busca.mjs` (`expandirPorGrafo`), `server/grafo.mjs`.

Depois do reranking, o servidor acrescenta até 5 notas vizinhas (por ligação de entrada ou de saída) com a frase da relação. Quem lê o resultado vê não só a nota que responde, mas o que a sustenta ou contradiz. Isso é o que a pesquisa puramente vetorial não entrega.

## 5. Escrita direta, com proteções em vez de burocracia

**Onde:** `server/escrita.mjs`.

A decisão foi **gravar direto**, com guardas só onde o erro custa caro, em vez de pedir confirmação a cada escrita.

- Toda escrita exige `justificativa` (validada pelo schema, antes de qualquer acesso a disco) e fica em `ops/escritas/`.
- `simular: true` devolve o efeito sem gravar.
- Exigem `confirmado: true`: zonas protegidas (`ops/`, `Arquivo/`, `templates/`, raiz), pasta nova de primeiro nível, texto que parece credencial e campos de autorização humana.
- `autorizado_por`, `data_autorizacao` e `versao_autorizada` também exigem `autorizacao_via` (`humano-direto` ou `confirmacao-mcp`). Um status `aprovada` exige os três campos. Essa verificação continua valendo mesmo com a trava de confirmação desligada (`TRAVA_AUTORIZACAO=desligada`).

O princípio: o agente é rápido para organizar e lento para decidir. Teste, simulação e relatório são insumos; aprovação é um ato humano registrado.

## 6. Backup com um commit por escrita

**Onde:** `server/sync.mjs`.

O vault mora num volume persistente, não num clone git. O GitHub é backup e histórico: cada escrita vira **um** commit em `main`, montado pela Git Data API (árvore, commit, atualização da referência). A versão anterior fazia um `PUT` por arquivo e reenviava o registro de escritas inteiro a cada vez, gerando vários commits por operação.

Falha de sincronização nunca desfaz a escrita: a nota já está no volume. Rede fora do ar vira `sincronizado: false` no retorno.

## 7. Autenticação que falha fechada

**Onde:** `server/server.mjs`.

- Sem `MCP_TOKEN` o processo **encerra** (código 1). Antes, a ausência do token deixava o endpoint aberto e só imprimia um aviso.
- O modo de desenvolvimento (`MCP_ALLOW_NO_AUTH=1`) escuta só em `127.0.0.1` e só aceita `Host` de loopback, o que também bloqueia *DNS rebinding*.
- O token vale apenas no cabeçalho `Authorization`. Aceitar `?token=` na URL foi removido: URLs vão parar em log de proxy e histórico de navegador.
- Comparação com `timingSafeEqual`.
- `/health` é público para healthchecks, mas só devolve `{"status":"ok"}`; contagens exigem o token.

## 8. Testes que não dependem de rede

**Onde:** `server/tests/`, `server/semantic.mjs`.

Baixar 400 MB de modelos em cada execução de CI não é viável. Com `CEREBRO_MODELOS_FALSOS=1`, o vetor vira uma "sacola de palavras" determinística e o reranker, a fração dos termos da consulta presentes no texto. Isso prova que o encanamento funciona (indexar, buscar, ligar, escrever, sincronizar) sem medir qualidade semântica, e a suíte roda em segundos.
