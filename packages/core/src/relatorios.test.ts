import { describe, expect, it } from "vitest";
import {
  dataDoMarco,
  type EntradaRelatorioRfn,
  etapasDasDisciplinas,
  type LinhaDivergencia,
  linhasDivergenciaMarco,
  linhasDivergenciaRfn,
  mediasMoodle,
  prazoLancamentoAberto,
  relatorioDivergencias,
  relatorioRecuperacaoFinal,
} from "./index";

const base = (): EntradaRelatorioRfn => ({
  prazo: "2026-11-30",
  hoje: "2026-11-21",
  disciplinas: [
    { codigo: "BDRC2", nome: "Banco de Dados Relacional", equivalente_a: null },
    { codigo: "AMBC1", nome: "Análise e Modelagem", equivalente_a: "BDRC2" },
    { codigo: "ARQC2", nome: "Arquitetura de Dados", equivalente_a: null },
    { codigo: "MOBC1", nome: "Disciplina antiga", equivalente_a: null },
  ],
  academico: [],
  inscricoes: [
    { aluno_id: "a1", turma_id: "T6", situacao: null },
    { aluno_id: "a2", turma_id: "T6", situacao: null },
    { aluno_id: "a3", turma_id: "T2", situacao: null },
    { aluno_id: "a3", turma_id: "T9", situacao: null },
    { aluno_id: "a4", turma_id: "T7", situacao: null },
    { aluno_id: "a5", turma_id: "T6", situacao: "Desistente" },
  ],
  turmas: [
    { id: "T2", nome: null, periodo: "2020_2", numero: null, cronograma_inicio: null },
    { id: "T6", nome: null, periodo: "2025_2", numero: 6, cronograma_inicio: "2025-08-30" },
    { id: "T7", nome: null, periodo: "2026_1", numero: 7, cronograma_inicio: "2026-02-28" },
    { id: "T9", nome: null, periodo: "2026_2", numero: 9, cronograma_inicio: "2026-09-05" },
  ],
  levas: [
    { turma_id: "T6", disciplina_codigo: "BDRC2", data_rfn: "2026-11-30" },
    { turma_id: "T6", disciplina_codigo: "ARQC2", data_rfn: "2026-11-30" },
    { turma_id: "T7", disciplina_codigo: "ARQC2", data_rfn: null },
  ],
  cursosRecuperacao: [
    { id_curso: 100, disciplina_codigo: "BDRC2" },
    { id_curso: 200, disciplina_codigo: "ARQC2" },
  ],
  inscritosRecuperacao: [
    { id_curso: 200, aluno_id: null, email: "A2@x.com", papel: "Estudante" },
    { id_curso: 100, aluno_id: "a4", email: null, papel: "Professor" },
  ],
  alunos: [
    { id: "a1", nome: "ANA", email: "a1@x.com" },
    { id: "a2", nome: "BIA", email: "a2@x.com" },
    { id: "a3", nome: "CAIO", email: null },
    { id: "a4", nome: "DUDA", email: null },
    { id: "a5", nome: "EVA", email: null },
  ],
  acessos: [{ aluno_id: "a3", ultimo_acesso_seg: 2 * 86_400, extraido_em: "2026-11-11T10:00:00Z" }],
  ofertas: [
    { turma_id: "T9", principal: "BDRC2" },
    { turma_id: "T6", principal: "BDRC2" },
  ],
  cursosMoodle: [
    { id_curso: 1, turma_id: "T6", disciplina_codigo: "BDRC2", recuperacao: false },
    { id_curso: 2, turma_id: "T6", disciplina_codigo: "ARQC2", recuperacao: false },
    { id_curso: 100, turma_id: null, disciplina_codigo: "BDRC2", recuperacao: true },
  ],
  notasMoodle: [],
});

const rep = (
  aluno: string,
  cod: string,
  ta: string,
  media = 0,
  situacao = "Reprovado por Nota",
) => ({
  aluno_id: aluno,
  disciplina_codigo: cod,
  turma_academica: ta,
  media_final: media,
  situacao,
});

describe("relatório da recuperação final", () => {
  it("lista reprovado elegível e não inscrito; ignora aprovado depois, inscrito e REC futura", () => {
    const e = base();
    e.academico = [
      rep("a1", "BDRC2", "CDADOS6", 2.5), // elegível, não inscrito
      rep("a1", "ARQC2", "CDADOS6"),
      rep("a1", "ARQC2", "CDADOS7", 9, "Aprovado por Nota"), // passou depois
      rep("a2", "ARQC2", "CDADOS6"), // inscrito pelo e-mail
      rep("a3", "AMBC1", "CDADOS2"), // turma antiga, equivalente -> BDRC2
      rep("a3", "MOBC1", "CDADOS2"), // sem curso de recuperação
      rep("a4", "ARQC2", "CDADOS7"), // REC ainda não terminou (sem leva)
      rep("a5", "BDRC2", "CDADOS6"),
    ];
    e.inscricoes.push({ aluno_id: "a1", turma_id: "T7", situacao: null });
    const r = relatorioRecuperacaoFinal(e);
    expect(r.turmasAcademicas).toMatchObject({ CDADOS6: "T6", CDADOS2: "T2" });
    expect(r.pendencias.map((p) => [p.aluno, p.disciplina, p.grupo])).toEqual([
      ["ANA", "BDRC2", "atual"],
      ["EVA", "BDRC2", "atual"],
      ["CAIO", "BDRC2", "antiga"],
    ]);
    expect(r.jaInscritos).toBe(1);
    expect(r.aguardandoRec).toBe(1);
    expect(r.semCurso).toEqual([{ codigo: "MOBC1", nome: "Disciplina antiga", reprovacoes: 1 }]);
    const caio = r.pendencias.find((p) => p.aluno === "CAIO");
    expect(caio?.reinscritoEm).toEqual(["T9"]);
    expect(caio?.ultimoAcessoDias).toBe(12);
    expect(r.pendencias.find((p) => p.aluno === "EVA")?.semMatriculaAtiva).toBe(true);
    expect(r.pendencias.find((p) => p.aluno === "EVA")?.desistente).toBe(true);
    expect(r.pendencias.find((p) => p.aluno === "ANA")?.desistente).toBe(false);
  });
  it("desistente da turma da reprovação, mesmo ativo em outra turma", () => {
    const e = base();
    e.academico = [rep("a1", "BDRC2", "CDADOS6", 2.5)];
    e.inscricoes = e.inscricoes.map((i) =>
      i.aluno_id === "a1" ? { ...i, situacao: "Desistente" } : i,
    );
    e.inscricoes.push({ aluno_id: "a1", turma_id: "T7", situacao: null });
    const ana = relatorioRecuperacaoFinal(e).pendencias.find((p) => p.aluno === "ANA");
    expect(ana?.semMatriculaAtiva).toBe(false);
    expect(ana?.desistente).toBe(true);
  });
  it("desistente na turma mais recente, mesmo com a turma da reprovação em branco", () => {
    const e = base();
    e.academico = [rep("a1", "BDRC2", "CDADOS6", 2.5)];
    e.inscricoes.push({ aluno_id: "a1", turma_id: "T7", situacao: "Desistente" });
    const ana = relatorioRecuperacaoFinal(e).pendencias.find((p) => p.aluno === "ANA");
    expect(ana?.semMatriculaAtiva).toBe(false);
    expect(ana?.desistente).toBe(true);
  });
  it("Moodle: aprovado no Moodle (falta lançar) e sem nota no acadêmico", () => {
    const e = base();
    e.alunos.push({ id: "a6", nome: "FABI", email: null }, { id: "a7", nome: "GUTO", email: null });
    e.inscricoes.push(
      { aluno_id: "a6", turma_id: "T6", situacao: null },
      { aluno_id: "a7", turma_id: "T6", situacao: null },
    );
    e.academico = [
      rep("a1", "BDRC2", "CDADOS6", 0), // 0 no acadêmico, 8 no Moodle
      rep("a6", "ARQC2", "CDADOS6", 0, "Pendência de Lançamentos (1)"),
      rep("a7", "ARQC2", "CDADOS6", 0, "Pendência de Lançamentos (1)"),
    ];
    e.notasMoodle = [
      { id_curso: 1, aluno_id: "a1", nota_0_10: 8 },
      { id_curso: 2, aluno_id: "a6", nota_0_10: 4.5 }, // provável reprovação
      { id_curso: 2, aluno_id: "a7", nota_0_10: 9 }, // passou, só falta lançar
      { id_curso: 2, aluno_id: "a2", nota_0_10: null }, // sem nota: ambíguo, não entra
    ];
    const r = relatorioRecuperacaoFinal(e);
    const ana = r.pendencias.find((p) => p.aluno === "ANA");
    expect(ana?.aprovadoNoMoodle).toBe(true);
    expect(ana?.moodle).toEqual({ nota: 8, turma_id: "T6" });
    const fabi = r.pendencias.find((p) => p.aluno === "FABI");
    expect(fabi?.origem).toBe("moodle");
    expect(fabi?.reprovacoes).toEqual([{ turma_id: "T6", media: 4.5, codigo: "ARQC2" }]);
    expect(r.pendencias.some((p) => p.aluno === "GUTO")).toBe(false);
  });
});

describe("média do Moodle por aluno", () => {
  it("melhor nota por disciplina (equivalentes juntas), sem recuperação e sem notas vazias", () => {
    const m = mediasMoodle(
      [
        { id_curso: 1, turma_id: "T5", disciplina_codigo: "BDRC2", recuperacao: false },
        { id_curso: 2, turma_id: "T2", disciplina_codigo: "AMBC1", recuperacao: false },
        { id_curso: 3, turma_id: "T5", disciplina_codigo: "ARQC2", recuperacao: false },
        { id_curso: 9, turma_id: null, disciplina_codigo: "ARQC2", recuperacao: true },
      ],
      [
        { id_curso: 1, aluno_id: "a", nota_0_10: 5 },
        { id_curso: 2, aluno_id: "a", nota_0_10: 8 },
        { id_curso: 3, aluno_id: "a", nota_0_10: 6 },
        { id_curso: 9, aluno_id: "a", nota_0_10: 10 },
        { id_curso: 3, aluno_id: "b", nota_0_10: null },
      ],
      [
        { codigo: "BDRC2", nome: "BD", equivalente_a: null },
        { codigo: "AMBC1", nome: "AM", equivalente_a: "BDRC2" },
        { codigo: "ARQC2", nome: "ARQ", equivalente_a: null },
      ],
    );
    expect(m.get("a")).toEqual({ media: 7, disciplinas: 2 });
    expect(m.has("b")).toBe(false);
  });
});

describe("relatório de notas não lançadas no acadêmico", () => {
  const l = (o: Partial<LinhaDivergencia>): LinhaDivergencia => ({
    turma_id: "T6",
    aluno_id: "a",
    aluno_nome: "ANA",
    disciplina_codigo: "ARQC2",
    disciplina_nome: "Arquitetura",
    moodle: 8,
    da_recuperacao_final: false,
    moodle_normal: 8,
    moodle_recuperacao_final: null,
    acad: null,
    acad_situacao: null,
    acad_codigo: null,
    av_fim: "2026-04-17",
    turma_com_cronograma: true,
    situacao: null,
    ...o,
  });
  it("classifica e respeita fim da avaliação, tolerância e desistentes", () => {
    const r = relatorioDivergencias(
      [
        l({ disciplina_codigo: "A1" }), // não lançada
        l({ disciplina_codigo: "A2", acad: 0 }), // zerada
        l({ disciplina_codigo: "A3", acad: 6.4, moodle: 8.6 }), // divergente
        l({ disciplina_codigo: "A4", acad: 8.7, moodle: 8.63 }), // arredondamento
        l({ disciplina_codigo: "A5", av_fim: "2026-12-18" }), // avaliação não terminou
        l({ disciplina_codigo: "A6", moodle: null }), // sem nota no Moodle
        l({ disciplina_codigo: "A7", situacao: "Desistente" }),
        l({
          disciplina_codigo: "A8",
          av_fim: null,
          turma_com_cronograma: false,
          moodle: 19,
          acad: 10,
        }),
      ],
      { hoje: "2026-11-21" },
    );
    expect(r.map((x) => [x.disciplina_codigo, x.tipo])).toEqual([
      ["A1", "nao_lancada"],
      ["A2", "zerada"],
      ["A3", "divergente"],
      ["A8", "divergente"],
    ]);
    expect(r.find((x) => x.disciplina_codigo === "A3")?.diferenca).toBe(2.2);
    expect(r.find((x) => x.disciplina_codigo === "A8")?.foraDaEscala).toBe(true);
    const comDesistentes = relatorioDivergencias([l({ situacao: "Desistente" })], {
      hoje: "2026-11-21",
      incluirDesistentes: true,
    });
    expect(comDesistentes).toHaveLength(1);
  });

  it("aprovado no Moodle e reprovado no acadêmico entra mesmo abaixo da tolerância", () => {
    const r = relatorioDivergencias(
      [
        l({ disciplina_codigo: "B1", moodle: 7.1, acad: 6.8 }), // diferença pequena, muda o resultado
        l({ disciplina_codigo: "B2", moodle: 10, acad: 0 }),
        l({ disciplina_codigo: "B3", moodle: 6.9, acad: 5 }), // reprovado nos dois
        l({ disciplina_codigo: "B4", moodle: 10, acad: 7 }), // aprovado nos dois
        l({ disciplina_codigo: "B5", moodle: 6.8, acad: 7.1 }), // o contrário: arredondamento
        l({ disciplina_codigo: "B6", moodle: 9, acad: null }), // não lançada
        l({ disciplina_codigo: "B7", moodle: 9, acad: 6, acad_situacao: "Aprovado por Nota" }),
      ],
      { hoje: "2026-11-21" },
    );
    expect(r.map((x) => [x.disciplina_codigo, x.reprovadoComNotaNoMoodle])).toEqual([
      ["B1", true],
      ["B2", true],
      ["B3", false],
      ["B4", false],
      ["B6", false],
      ["B7", false],
    ]);
  });
});

describe("linhas do relatório de notas (foco na recuperação final)", () => {
  it("só disciplinas da leva do prazo; antigas só se pedido; melhor nota do grupo no acadêmico", () => {
    const entrada = {
      prazo: "2026-11-30",
      disciplinas: [
        { codigo: "BDRC2", nome: "BD", equivalente_a: null },
        { codigo: "AMBC1", nome: "AM", equivalente_a: "BDRC2" },
        { codigo: "ARQC2", nome: "ARQ", equivalente_a: null },
      ],
      academico: [
        {
          aluno_id: "a",
          disciplina_codigo: "AMBC1",
          turma_academica: "X",
          media_final: 6,
          situacao: "Reprovado por Nota",
        },
        {
          aluno_id: "a",
          disciplina_codigo: "BDRC2",
          turma_academica: "Y",
          media_final: null,
          situacao: "Pendência",
        },
      ],
      inscricoes: [{ aluno_id: "a", turma_id: "T6", situacao: null }],
      turmas: [
        { id: "T2", nome: null, periodo: "2020_2", numero: null, cronograma_inicio: null },
        { id: "T6", nome: null, periodo: "2025_2", numero: 6, cronograma_inicio: "2025-08-30" },
      ],
      levas: [
        {
          turma_id: "T6",
          disciplina_codigo: "BDRC2",
          rec_fim: "2026-03-20",
          data_rfn: "2026-11-30",
        },
        { turma_id: "T6", disciplina_codigo: "ARQC2", rec_fim: "2027-02-26", data_rfn: null },
      ],
      cursosMoodle: [
        { id_curso: 1, turma_id: "T6", disciplina_codigo: "BDRC2", recuperacao: false },
        { id_curso: 2, turma_id: "T6", disciplina_codigo: "ARQC2", recuperacao: false },
        { id_curso: 3, turma_id: "T2", disciplina_codigo: "BDRC2", recuperacao: false },
      ],
      notasMoodle: [
        { id_curso: 1, aluno_id: "a", nota_0_10: 8 },
        { id_curso: 2, aluno_id: "a", nota_0_10: 9 },
        { id_curso: 3, aluno_id: "a", nota_0_10: 7 },
      ],
      alunos: [{ id: "a", nome: "ANA", email: null }],
    };
    const l = linhasDivergenciaRfn(entrada);
    expect(l.map((x) => [x.turma_id, x.disciplina_codigo, x.moodle, x.acad, x.av_fim])).toEqual([
      ["T6", "BDRC2", 8, 6, "2026-03-20"],
    ]);
    expect(linhasDivergenciaRfn({ ...entrada, incluirAntigas: true })).toHaveLength(2);
  });
});

describe("linhas do relatório de notas por etapa (AV, NP ou NF)", () => {
  const ev = (turma_id: string, disciplina_codigo: string | null, tipo: string, fim: string) => ({
    turma_id,
    disciplina_codigo,
    tipo,
    data_fim: fim,
  });
  // PLNC2: avaliação terminada, NP em janeiro. RNDC2: NP já passou. BDRC2: sem NP nem NF, REC antiga.
  // APMC2: NF já passou. AEBC1: só avaliação. PGBC1: avaliação em andamento.
  const etapas = etapasDasDisciplinas([
    ev("T6", "PLNC2", "AV", "2026-12-11"),
    ev("T6", "PLNC2", "AV", "2026-12-04"),
    ev("T6", "PLNC2", "NP", "2027-01-08"),
    ev("T6", "PLNC2", "REC", "2027-02-12"),
    ev("T6", "PLNC2", "NF", "2027-03-05"),
    ev("T6", "RNDC2", "AV", "2026-11-13"),
    ev("T6", "RNDC2", "NP", "2026-12-11"),
    ev("T6", "RNDC2", "REC", "2027-02-26"),
    ev("T6", "RNDC2", "NF", "2027-03-19"),
    ev("T6", "BDRC2", "AV", "2025-11-21"),
    ev("T6", "BDRC2", "REC", "2026-02-13"),
    ev("T6", "APMC2", "AV", "2026-04-17"),
    ev("T6", "APMC2", "REC", "2026-07-31"),
    ev("T6", "APMC2", "NF", "2026-08-21"),
    ev("T6", "AEBC1", "AV", "2025-10-03"),
    ev("T6", "PGBC1", "AV", "2026-12-18"),
    ev("T6", null, "REC", "2026-08-07"),
    ev("T6", "PGBC1", "FE", "2026-01-02"),
  ]);
  const codigos = ["PLNC2", "RNDC2", "BDRC2", "APMC2", "AEBC1", "PGBC1"];
  const entrada = {
    disciplinas: codigos.map((codigo) => ({ codigo, nome: codigo, equivalente_a: null })),
    academico: [],
    inscricoes: [{ aluno_id: "a", turma_id: "T6", situacao: null }],
    turmas: [
      { id: "T2", nome: null, periodo: "2020_2", numero: null, cronograma_inicio: null },
      { id: "T6", nome: null, periodo: "2025_2", numero: 6, cronograma_inicio: "2025-08-30" },
    ],
    cursosMoodle: [
      ...codigos.map((c, i) => ({
        id_curso: i + 1,
        turma_id: "T6",
        disciplina_codigo: c,
        recuperacao: false,
      })),
      { id_curso: 50, turma_id: "T2", disciplina_codigo: "BDRC2", recuperacao: false },
    ],
    notasMoodle: [1, 2, 3, 4, 5, 6, 50].map((id_curso) => ({
      id_curso,
      aluno_id: "a",
      nota_0_10: 9.95,
    })),
    alunos: [{ id: "a", nome: "ANA", email: null }],
    etapas,
  };
  const casos = (marco: "AV" | "NP" | "NF", hoje = "2026-12-13", incluirAntigas = false) =>
    relatorioDivergencias(linhasDivergenciaMarco({ ...entrada, marco, incluirAntigas }), {
      hoje,
    }).map((d) => d.disciplina_codigo);

  it("cada marco é mais restrito que o anterior; sem NP/NF a disciplina não some", () => {
    expect(casos("AV")).toEqual(["AEBC1", "APMC2", "BDRC2", "PLNC2", "RNDC2"]);
    expect(casos("NP")).toEqual(["AEBC1", "APMC2", "BDRC2", "RNDC2"]);
    expect(casos("NF")).toEqual(["AEBC1", "APMC2", "BDRC2"]);
  });

  it("só entra no dia seguinte ao fim da etapa", () => {
    expect(casos("AV", "2026-12-11")).not.toContain("PLNC2");
    expect(casos("AV", "2026-12-12")).toContain("PLNC2");
  });

  it("turmas antigas só se pedido", () => {
    expect(casos("NF", "2026-12-13", true)).toHaveLength(4);
  });

  it("usa a nota da recuperação final quando é maior e diz de onde veio", () => {
    const rec = (nota: number, normal: number | null, acad: number | null) =>
      relatorioDivergencias(
        linhasDivergenciaMarco({
          ...entrada,
          marco: "AV",
          // BDRC2 também na turma 2 (antiga): a mesma recuperação não pode aparecer duas vezes.
          incluirAntigas: true,
          cursosMoodle: [
            ...entrada.cursosMoodle,
            { id_curso: 99, turma_id: null, disciplina_codigo: "BDRC2", recuperacao: true },
          ],
          notasMoodle: [
            { id_curso: 3, aluno_id: "a", nota_0_10: normal },
            { id_curso: 50, aluno_id: "a", nota_0_10: null },
            { id_curso: 99, aluno_id: "a", nota_0_10: nota },
          ],
          academico:
            acad === null
              ? []
              : [
                  {
                    aluno_id: "a",
                    disciplina_codigo: "BDRC2",
                    turma_academica: "X",
                    media_final: acad,
                    situacao: acad >= 7 ? "Aprovado por Nota" : "Reprovado por Nota",
                  },
                ],
        }),
        { hoje: "2026-12-13" },
      ).map((d) => [d.turma_id, d.moodle, d.da_recuperacao_final, d.moodle_normal, d.tipo]);
    expect(rec(10, 5, 10)).toEqual([]); // lançada a nota da recuperação: não é divergência
    expect(rec(10, null, 0)).toEqual([["T6", 10, true, null, "zerada"]]); // só fez a recuperação
    expect(rec(9, 5, null)).toEqual([["T6", 9, true, 5, "nao_lancada"]]);
  });

  it("recuperação final com nota menor que a do curso normal não é usada", () => {
    const [d] = linhasDivergenciaMarco({
      ...entrada,
      marco: "AV",
      cursosMoodle: [
        { id_curso: 1, turma_id: "T6", disciplina_codigo: "RNDC2", recuperacao: false },
        { id_curso: 99, turma_id: null, disciplina_codigo: "RNDC2", recuperacao: true },
      ],
      notasMoodle: [
        { id_curso: 1, aluno_id: "a", nota_0_10: 6 },
        { id_curso: 99, aluno_id: "a", nota_0_10: 5 },
      ],
    });
    expect([d?.moodle, d?.da_recuperacao_final, d?.moodle_recuperacao_final]).toEqual([
      6,
      false,
      5,
    ]);
  });

  it("informa a etapa usada no lugar da que falta e o prazo de lançamento aberto", () => {
    expect(dataDoMarco("NP", etapas.get("T6|BDRC2") ?? {})).toEqual({
      etapa: "REC",
      data: "2026-02-13",
    });
    expect(dataDoMarco("NF", etapas.get("T6|AEBC1") ?? {})?.etapa).toBe("AV");
    expect(dataDoMarco("AV", {})).toBeNull();
    expect(prazoLancamentoAberto(etapas.get("T6|PLNC2") ?? {}, "2026-12-13")).toEqual({
      etapa: "NP",
      data: "2027-01-08",
    });
    expect(prazoLancamentoAberto(etapas.get("T6|RNDC2") ?? {}, "2026-12-13")).toBeNull();
    expect(prazoLancamentoAberto(etapas.get("T6|BDRC2") ?? {}, "2026-12-13")).toBeNull();
  });
});
