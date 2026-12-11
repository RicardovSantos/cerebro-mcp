---
description: A lista de horários livres é calculada só na API; app e site apenas exibem o resultado
contexto: Evita que duas telas mostrem horários diferentes; consultar antes de colocar qualquer regra de horário no front-end
type: decisao
status: decidido
data: "2026-03-21"
alternativas: "Calcular no cliente foi descartado: cada tela reimplementaria feriados, intervalos e duração do serviço"
implicacoes: "Endpoint GET /disponibilidade com cache curto; front-end sem regra de negócio de horário"
topics: ["agenda-pro"]
---

# o cálculo de disponibilidade fica no servidor para o app e o site não divergirem

## Decisão
Existe um único endpoint, `GET /disponibilidade?profissional=&servico=&dia=`, que devolve os horários livres. Nenhum cliente recalcula nada.

## Por que
A regra tem muitas exceções (almoço, feriado, duração do serviço, buffer entre atendimentos). Duplicar isso em duas telas garante divergência em algum momento, e o usuário descobre quando já reservou um horário que não existia.

## Custo aceito
Mais uma requisição por tela e um cache de 15 segundos para aliviar o banco.

---

Relevant Notes:
- [[a api de agendamento usa postgres porque o conflito de horário precisa de transação]] -- a restrição do banco é a última linha de defesa se o cache servir um horário já tomado

Topics:
- [[Mapa-Agenda-Pro]]
