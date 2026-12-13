import { describe, expect, it } from "vitest";
import {
  type Comunicado,
  diaDaSemana,
  type EventoLista,
  juntarTurmas,
  limparNome,
  montarComunicados,
  textoComunicado,
  textoFaltam,
} from "./index";

const ev = (
  origem: string,
  dado: string,
  data: string,
  obs: string | null = null,
  cod = "ARQC2",
): EventoLista => ({
  origem,
  disciplina_codigo: cod,
  disciplina: "Arquitetura de Dados",
  dado,
  data_inicio: data,
  data_fim: "2026-12-04",
  observacoes: obs,
});

describe("comunicados", () => {
  it("turmas com o mesmo evento na mesma data viram um aviso só", () => {
    const c = montarComunicados([
      ev("2026_1_turma_8", "AA", "2026-11-28"),
      ev("2026_1_turma_7", "AA", "2026-11-28"),
      ev("2026_2_turma_9", "AA", "2026-12-05"),
    ]);
    expect(c).toHaveLength(2);
    expect(c[0]?.turmas).toEqual(["2026_1_turma_7", "2026_1_turma_8"]);
  });
  it("início da disciplina, NP e NF; AV, REC e eventos sem disciplina ficam de fora", () => {
    const c = montarComunicados([
      ev("t7", "AS", "2026-11-28", "Início da disciplina"),
      ev("t7", "AV", "2026-11-28"),
      ev("t7", "NP", "2026-11-28"),
      ev("t7", "NF", "2026-11-28"),
      { ...ev("t7", "AS", "2026-11-28"), disciplina_codigo: null, disciplina: "Aula inaugural" },
    ]);
    expect(c.map((x) => x.tipo)).toEqual(["inicio", "AS", "NP", "NF"]);
  });
  it("textos no modelo da planilha", () => {
    const [aa] = montarComunicados([ev("t7", "AA", "2026-11-28"), ev("t8", "AA", "2026-11-28")]);
    if (!aa) throw new Error("sem aviso");
    const texto = textoComunicado(aa, (id) => (id === "t7" ? "TURMA 7" : "TURMA 8"));
    expect(texto).toContain(
      "liberar para este sábado o novo módulo (aula offline) da disciplina de Arquitetura de Dados turma TURMA 7 e TURMA 8.",
    );
    expect(texto).toContain("📅 Data: 28/11/2026");
    const [nf] = montarComunicados([ev("t7", "NF", "2026-11-28")]);
    if (!nf) throw new Error("sem aviso");
    expect(textoComunicado(nf)).toContain("NOTA FINAL");
    expect(textoComunicado(nf)).toContain("📅 Período: 28/11/2026 a 04/12/2026");
  });
  it("auxiliares", () => {
    expect(diaDaSemana("2026-11-28")).toBe("sábado");
    expect(juntarTurmas(["A", "B", "C"])).toBe("A, B e C");
    expect(limparNome("Arquitetura de Dados (2026_1_turma_7)")).toBe("Arquitetura de Dados");
  });
});

describe("comunicados da recuperação final (prazo)", () => {
  const rfn = (origem: string, cod: string, nome: string): EventoLista => ({
    origem,
    disciplina_codigo: cod,
    disciplina: nome,
    dado: "RFN",
    data_inicio: "2026-11-30",
    data_fim: "2026-11-30",
    observacoes: "Prazo final da recuperação final",
  });
  const eventos = [
    rfn("t7", "BDRC2", "Banco de Dados Relacional"),
    rfn("t8", "BDRC2", "Banco de Dados Relacional"),
    rfn("t7", "LPRC2", "Linguagem de Programação"),
    rfn("t8", "LPRC2", "Linguagem de Programação"),
    rfn("t5", "BDRC2", "Banco de Dados Relacional"),
  ];
  it("docentes: um aviso por disciplina no dia seguinte ao prazo", () => {
    const d = montarComunicados(eventos).filter((c) => c.publico === "docentes");
    expect(d.map((c) => [c.disciplina_codigo, c.data_inicio, c.turmas])).toEqual([
      ["BDRC2", "2026-12-01", ["t5", "t7", "t8"]],
      ["LPRC2", "2026-12-01", ["t7", "t8"]],
    ]);
    expect(textoComunicado(d[0] as Comunicado)).toContain("terminou em 30/11/2026");
  });
  it("alunos: um aviso por turma, juntando turmas com as mesmas disciplinas", () => {
    const a = montarComunicados(eventos).filter((c) => c.publico === "alunos");
    expect(a.map((c) => [c.turmas, c.disciplinas?.map((x) => x.codigo)])).toEqual([
      [["t5"], ["BDRC2"]],
      [
        ["t7", "t8"],
        ["BDRC2", "LPRC2"],
      ],
    ]);
    const texto = textoComunicado(a[1] as Comunicado, (id) => id.toUpperCase(), "2026-11-21");
    expect(texto).toContain("termina em 30/11/2026 (segunda-feira) — faltam 9 dias");
    expect(texto).toContain("• Banco de Dados Relacional");
  });
  it("contagem de dias", () => {
    expect(textoFaltam("2026-11-30", "2026-11-30")).toBe("termina HOJE");
    expect(textoFaltam("2026-11-30", "2026-11-29")).toBe("falta 1 dia");
    expect(textoFaltam("2026-11-30", "2026-12-01")).toBe("");
  });
});
