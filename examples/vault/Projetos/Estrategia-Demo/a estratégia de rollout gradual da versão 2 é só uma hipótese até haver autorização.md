---
description: O plano de liberar a v2 para 5%, 25% e 100% dos clientes é uma hipótese e nenhum teste substitui a autorização de quem decide
contexto: Exemplo da trava de autorização; os campos autorizado_por, data_autorizacao e versao_autorizada ficam vazios até haver confirmação humana
type: estrategia
status: hipotese
autorizado_por: ""
data_autorizacao: ""
versao_autorizada: ""
topics: ["estrategia-demo"]
---

# a estratégia de rollout gradual da versão 2 é só uma hipótese até haver autorização

## Hipótese
Liberar a v2 em três ondas (5%, 25%, 100%), com 48 horas entre elas, reduz o risco de um defeito atingir todos os clientes de uma vez.

## O que já existe
- Teste em ambiente de homologação com dados sintéticos: passou.
- Teste de carga: passou com 50 reservas por segundo.

## O que **não** existe
Nenhuma dessas evidências aprova a estratégia. Teste e carga são insumos; a aprovação é uma decisão humana, registrada com nome, data e versão.

## Para aprovar
Quem decide confirma na própria chamada de escrita, e o servidor exige os três campos preenchidos mais a nota de decisão linkada. Sem isso, o status continua `hipotese`.

---

Relevant Notes:
- [[o lançamento da versão 1 do agenda pro depende de três pendências de segurança]] -- a v2 só entra em pauta depois da v1 aberta

Topics:
- [[Mapa-Estrategia-Demo]]
