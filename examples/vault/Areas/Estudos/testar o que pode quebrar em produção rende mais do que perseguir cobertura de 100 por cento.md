---
description: Escrever testes para concorrência, pagamento e permissão protege mais que cobrir cada linha
contexto: Critério para decidir onde gastar tempo de teste no Agenda Pro e em qualquer projeto novo
type: nota-recurso
confianca: opiniao-fundamentada
topics: ["estudos"]
---

# testar o que pode quebrar em produção rende mais do que perseguir cobertura de 100 por cento

Cobertura mede linhas executadas, não risco. Priorizo, nesta ordem: **concorrência** (reservas simultâneas), **dinheiro** (cálculo e arredondamento), **permissão** (quem pode ver o quê) e **bordas de data** (virada de mês, horário de verão).

Um teste de 10 linhas sobre a corrida de reservas vale mais que 200 linhas testando getters.

---

Relevant Notes:
- [[a api de agendamento usa postgres porque o conflito de horário precisa de transação]] -- o teste de concorrência nasceu dessa decisão

Topics:
- [[Mapa-Estudos]]
