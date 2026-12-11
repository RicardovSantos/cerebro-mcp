---
description: Montar um volume vazio sobre a pasta que a imagem Docker preencheu esconde os arquivos copiados no build
contexto: Evita o app que sobe sem dados em produção; consultar ao desenhar volumes de qualquer serviço containerizado
type: nota-recurso
tecnologia: docker
projeto_origem: Agenda Pro
data: "2026-03-30"
confianca: comprovado
topics: ["erros-e-correcoes"]
---

# um volume montado por cima da pasta do código apaga o que a imagem copiou

## Sintoma
Em produção o serviço subia sem nenhum dado inicial; localmente funcionava.

## Causa
O `Dockerfile` copiava os arquivos de exemplo para `/app/vault`, mas o orquestrador montava um volume vazio exatamente nesse caminho. O volume cobre o conteúdo da imagem.

## Correção
Copiar o conteúdo semente para outro caminho (`/app/seed`) e, na primeira subida, popular o volume se ele estiver vazio.

## Como evitar
Regra: o que a imagem traz e o que o volume guarda moram em caminhos diferentes. Conferir com `docker run --rm -v vazio:/app/vault imagem ls /app/vault`.

---

Relevant Notes:
- [[o lançamento da versão 1 do agenda pro depende de três pendências de segurança]] -- o item de segredos fora do repositório foi revisado junto com este deploy

Topics:
- [[Mapa-Erros-e-Correcoes]]
