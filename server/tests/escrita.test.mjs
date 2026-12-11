import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, afterEach, test } from "node:test";
import { arquivarNota, criarNota, editarNota, renomearNota } from "../escrita.mjs";

let vault;

beforeEach(async () => {
  vault = await mkdtemp(path.join(tmpdir(), "escrita-"));
  await mkdir(path.join(vault, "Projetos"), { recursive: true });
  await mkdir(path.join(vault, "ops"), { recursive: true });
  await writeFile(
    path.join(vault, "Projetos", "alvo.md"),
    `---
description: "Nota alvo"
---

# alvo

corpo original`,
    "utf8",
  );
  await writeFile(
    path.join(vault, "Projetos", "quem-cita.md"),
    `---
description: "Cita a alvo"
---

# quem cita

Relevant Notes:
- [[alvo]] -- referência a ser reescrita
- [[alvo|com alias]] -- forma com alias
`,
    "utf8",
  );
});

afterEach(async () => {
  await rm(vault, { recursive: true, force: true });
});

const existe = async (rel) => access(path.join(vault, rel)).then(() => true, () => false);
const ler = (rel) => readFile(path.join(vault, rel), "utf8");
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const lerRegistro = () => ler(`ops/escritas/${hoje()}.md`);

test("simular devolve preview e não escreve", async () => {
  const resultado = await criarNota(vault, {
    caminho: "Projetos/nova.md",
    conteudo: "# nova\ncorpo",
    justificativa: "teste de preview",
    simular: true,
  });
  assert.equal(resultado.aplicado, false);
  assert.ok(resultado.preview);
  assert.equal(await existe("Projetos/nova.md"), false);
});

test("com confirmado cria a nota", async () => {
  const resultado = await criarNota(vault, {
    caminho: "Projetos/nova.md",
    conteudo: "# nova\ncorpo",
    justificativa: "criar nota de teste",
    confirmado: true,
  });
  assert.equal(resultado.aplicado, true);
  assert.ok((await ler("Projetos/nova.md")).includes("corpo"));
});

test("criar registra em ops/escritas/<data>.md com justificativa", async () => {
  await criarNota(vault, {
    caminho: "Projetos/nova.md",
    conteudo: "# nova",
    justificativa: "motivo registrado",
    confirmado: true,
  });
  const registro = await lerRegistro();
  assert.ok(registro.includes("criar_nota"));
  assert.ok(registro.includes("Projetos/nova.md"));
  assert.ok(registro.includes("motivo registrado"));
});

test("criar recusa sobrescrever nota existente", async () => {
  await assert.rejects(
    criarNota(vault, {
      caminho: "Projetos/alvo.md",
      conteudo: "x",
      justificativa: "tentativa",
      confirmado: true,
    }),
    /já existe/i,
  );
});

test("editar substitui o conteúdo e registra o diff", async () => {
  await editarNota(vault, {
    caminho: "Projetos/alvo.md",
    conteudo: `---
description: "Nota alvo"
---

# alvo

corpo novo`,
    justificativa: "atualizar corpo",
    confirmado: true,
  });
  assert.ok((await ler("Projetos/alvo.md")).includes("corpo novo"));
  const registro = await lerRegistro();
  assert.ok(registro.includes("corpo original"), "o diff deve mostrar o que saiu");
  assert.ok(registro.includes("corpo novo"), "o diff deve mostrar o que entrou");
});

test("arquivar move para Arquivo/ preservando o subcaminho", async () => {
  await arquivarNota(vault, {
    caminho: "Projetos/alvo.md",
    justificativa: "não é mais ativo",
    confirmado: true,
  });
  assert.equal(await existe("Projetos/alvo.md"), false);
  assert.equal(await existe("Arquivo/Projetos/alvo.md"), true);
});

test("renomear reescreve links simples e com alias", async () => {
  await renomearNota(vault, {
    caminho: "Projetos/alvo.md",
    novo_nome: "alvo renomeado",
    justificativa: "nome mais claro",
    confirmado: true,
  });
  assert.equal(await existe("Projetos/alvo renomeado.md"), true);
  const citador = await ler("Projetos/quem-cita.md");
  assert.ok(citador.includes("[[alvo renomeado]]"));
  assert.ok(citador.includes("[[alvo renomeado|com alias]]"));
  assert.ok(!citador.includes("[[alvo]]"));
});

test("editar recusa preencher autorizado_por sem autorizacao_via", async () => {
  await assert.rejects(
    editarNota(vault, {
      caminho: "Projetos/alvo.md",
      conteudo: `---
description: "x"
autorizado_por: "Alice"
---

# alvo`,
      justificativa: "tentativa de autorizar sem procedência",
      confirmado: true,
    }),
    /autorizacao_via/i,
  );
});

test("editar recusa status aprovada sem os três campos de autorização", async () => {
  await assert.rejects(
    editarNota(vault, {
      caminho: "Projetos/alvo.md",
      conteudo: `---
description: "x"
type: estrategia
status: aprovada
---

# alvo`,
      justificativa: "tentativa de aprovar sem autorização",
      confirmado: true,
    }),
    /aprovada/i,
  );
});

test("editar preenche autorizado_por quando autorizacao_via está presente", async () => {
  const resultado = await editarNota(vault, {
    caminho: "Projetos/alvo.md",
    conteudo: `---
description: "x"
autorizado_por: "Alice"
autorizacao_via: confirmacao-mcp
---

# alvo`,
    justificativa: "Alice confirmou a autorização nesta chamada",
    confirmado: true,
  });
  assert.equal(resultado.aplicado, true);
});

test("editar aprova estratégia quando os três campos e autorizacao_via estão presentes", async () => {
  const resultado = await editarNota(vault, {
    caminho: "Projetos/alvo.md",
    conteudo: `---
description: "x"
type: estrategia
status: aprovada
autorizado_por: "Alice"
data_autorizacao: "2026-08-24"
versao_autorizada: "1.0"
autorizacao_via: confirmacao-mcp
---

# alvo`,
    justificativa: "Alice autorizou via confirmação no MCP",
    confirmado: true,
  });
  assert.equal(resultado.aplicado, true);
});

test("editar recusa autorizacao_via com valor fora do enum", async () => {
  await assert.rejects(
    editarNota(vault, {
      caminho: "Projetos/alvo.md",
      conteudo: `---
description: "x"
autorizado_por: "Alice"
autorizacao_via: inventado
---

# alvo`,
      justificativa: "valor inválido",
      confirmado: true,
    }),
    /autorizacao_via/i,
  );
});
