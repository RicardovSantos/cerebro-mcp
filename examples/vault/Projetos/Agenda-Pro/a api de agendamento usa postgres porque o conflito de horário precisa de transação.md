---
description: O Agenda Pro usa Postgres porque duas reservas no mesmo horário só se evitam com transação e restrição de exclusão
contexto: Decisão de arquitetura que define banco, migrações e testes de concorrência do projeto; reabrir se surgir pedido de multi-região
type: decisao
status: decidido
data: "2026-03-14"
alternativas: "SQLite foi descartado por não aguentar escrita concorrente; MongoDB foi descartado por não ter restrição de exclusão sobre intervalos"
implicacoes: "Migrações versionadas, teste de concorrência obrigatório e ambiente local com Docker"
topics: ["agenda-pro"]
---

# a api de agendamento usa postgres porque o conflito de horário precisa de transação

## Decisão
Banco relacional **PostgreSQL 17**. A regra "um profissional não pode ter duas reservas sobrepostas" vira uma *exclusion constraint* sobre o intervalo de tempo, e a criação da reserva roda numa transação.

## Por que
Duas pessoas clicando no mesmo horário ao mesmo tempo é o caso central do produto. Se a checagem fosse só no código (ler, verificar, gravar), a corrida entre as duas requisições deixaria passar a segunda reserva. Com a restrição no banco, a segunda falha de forma previsível e a API responde 409.

## Como verificar
O teste `reserva-concorrente` dispara 20 requisições simultâneas para o mesmo horário e espera exatamente uma reserva criada.

---

Relevant Notes:
- [[o cálculo de disponibilidade fica no servidor para o app e o site não divergirem]] -- a disponibilidade usa os mesmos intervalos que a restrição protege
- [[uma transação sem rollback no erro deixa a conexão do pool travada]] -- bug real encontrado ao implementar a transação

Topics:
- [[Mapa-Agenda-Pro]]
