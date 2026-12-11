---
description: Índice do exemplo que demonstra a trava de autorização humana do servidor
contexto: Mostra, com uma nota real do vault, o que o servidor protege e por quê; leia antes de ligar ou desligar a trava
type: moc
---

# Estratégia Demo

Exemplo mínimo do mecanismo de **autorização humana**: certos campos só são gravados com confirmação explícita de quem manda no vault.

## Notas
- [[a estratégia de rollout gradual da versão 2 é só uma hipótese até haver autorização]] -- nota do tipo estratégia, com status hipótese e campos de autorização vazios

## Como testar
1. Peça a um agente para marcar a estratégia como `aprovada` sem confirmar: o servidor devolve só a prévia e não grava.
2. Repita a chamada com `confirmado: true` e `autorizacao_via: confirmacao-mcp`: agora grava.
