---
description: Se o código lança erro no meio de uma transação e não faz rollback, a conexão volta ao pool aberta e o pool esgota
contexto: Evita a API que para de responder depois de poucos erros; aplicar em toda função que abre transação manualmente
type: nota-recurso
tecnologia: postgres
projeto_origem: Agenda Pro
data: "2026-03-18"
confianca: comprovado
topics: ["erros-e-correcoes"]
---

# uma transação sem rollback no erro deixa a conexão do pool travada

## Sintoma
Depois de alguns erros de validação, todas as requisições passavam a dar timeout. Reiniciar o servidor resolvia por uns minutos.

## Causa
A função abria a transação, lançava erro na validação e saía sem `ROLLBACK` nem `release()`. Cada erro prendia uma conexão do pool; com 10 conexões, 10 erros bastavam.

## Correção
Envolver a transação num helper que sempre libera a conexão:

```ts
async function emTransacao<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
```

## Como evitar
Ninguém chama `BEGIN` diretamente: só pelo helper. Teste que força erro dentro da transação e confere que o pool volta ao tamanho inicial.

## Onde aconteceu
Agenda Pro, março de 2026, ao implementar a reserva com restrição de exclusão.

---

Relevant Notes:
- [[a api de agendamento usa postgres porque o conflito de horário precisa de transação]] -- a decisão que introduziu a transação onde o bug apareceu

Topics:
- [[Mapa-Erros-e-Correcoes]]
