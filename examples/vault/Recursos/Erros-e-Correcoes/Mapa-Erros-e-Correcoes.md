---
description: Bugs já resolvidos, agrupados por tecnologia, com causa e como evitar
contexto: Consultar antes de repetir um tipo de trabalho (banco, deploy, front-end); cada nota evita redescobrir o mesmo erro
type: moc
---

# Erros e correções

## Banco de dados
- [[uma transação sem rollback no erro deixa a conexão do pool travada]] -- a API parava de responder depois de alguns erros

## Docker e deploy
- [[um volume montado por cima da pasta do código apaga o que a imagem copiou]] -- app subia vazio em produção

## Front-end
- [[uma grade de uma coluna sem grid-cols-1 estoura a largura no celular]] -- layout quebrado só no celular
