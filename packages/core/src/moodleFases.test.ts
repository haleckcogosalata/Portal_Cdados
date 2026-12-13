import { describe, expect, it } from "vitest";
import { type EntradaNotaFase, notasMoodlePorFase } from "./index";

// AV termina 27/11, REC de 30/01 a 12/02.
const janela = { av_fim: "2026-11-27", rec_inicio: "2027-01-30", rec_fim: "2027-02-12" };

const entrada = (p: Partial<EntradaNotaFase>): EntradaNotaFase => ({
  hoje: "2026-11-21",
  janela,
  turmaComCronograma: true,
  atual: null,
  guardadas: {},
  ...p,
});

describe("notasMoodlePorFase", () => {
  it("esconde a nota parcial enquanto a avaliação não terminou", () => {
    const r = notasMoodlePorFase(entrada({ atual: { nota: 4.5, coleta: "2026-11-20" } }));
    expect(r.avaliacao).toEqual({ tipo: "aguardando_prazo", prazo: "2026-11-27" });
    expect(r.recuperacao).toEqual({ tipo: "aguardando_prazo", prazo: "2027-02-12" });
  });

  it("no último dia da avaliação a nota ainda não aparece", () => {
    const r = notasMoodlePorFase(
      entrada({ hoje: "2026-11-27", atual: { nota: 8, coleta: "2026-11-27" } }),
    );
    expect(r.avaliacao.tipo).toBe("aguardando_prazo");
  });

  it("depois da avaliação, mostra só coleta feita depois do fim da avaliação", () => {
    const antes = notasMoodlePorFase(
      entrada({ hoje: "2026-12-01", atual: { nota: 6, coleta: "2026-11-25" } }),
    );
    expect(antes.avaliacao).toEqual({ tipo: "sem_coleta", prazo: "2026-11-27" });

    const depois = notasMoodlePorFase(
      entrada({ hoje: "2026-12-01", atual: { nota: 7.5, coleta: "2026-11-30" } }),
    );
    expect(depois.avaliacao).toEqual({ tipo: "nota", nota: 7.5, coleta: "2026-11-30" });
    expect(depois.recuperacao.tipo).toBe("aguardando_prazo");
  });

  it("coleta durante a recuperação não vale para nenhuma fase", () => {
    const r = notasMoodlePorFase(
      entrada({ hoje: "2027-02-05", atual: { nota: 7, coleta: "2027-02-04" } }),
    );
    expect(r.avaliacao).toEqual({ tipo: "sem_coleta", prazo: "2026-11-27" });
    expect(r.recuperacao.tipo).toBe("aguardando_prazo");
  });

  it("depois da recuperação usa as notas guardadas de cada fase", () => {
    const r = notasMoodlePorFase(
      entrada({
        hoje: "2027-03-01",
        atual: { nota: 7, coleta: "2027-02-20" },
        guardadas: { avaliacao: { nota: 5, coleta: "2026-12-05" } },
      }),
    );
    expect(r.avaliacao).toEqual({ tipo: "nota", nota: 5, coleta: "2026-12-05" });
    expect(r.recuperacao).toEqual({ tipo: "nota", nota: 7, coleta: "2027-02-20" });
  });

  it("disciplina sem recuperação regular", () => {
    const r = notasMoodlePorFase(
      entrada({
        hoje: "2026-12-01",
        janela: { av_fim: "2026-11-27", rec_inicio: null, rec_fim: null },
        atual: { nota: 10, coleta: "2026-11-30" },
      }),
    );
    expect(r.avaliacao).toEqual({ tipo: "nota", nota: 10, coleta: "2026-11-30" });
    expect(r.recuperacao).toEqual({ tipo: "sem_fase" });
  });

  it("turma antiga, sem cronograma: a nota do Moodle é a final", () => {
    const r = notasMoodlePorFase(
      entrada({
        turmaComCronograma: false,
        janela: null,
        atual: { nota: 9, coleta: "2026-10-01" },
      }),
    );
    expect(r.avaliacao).toEqual({ tipo: "nota", nota: 9, coleta: "2026-10-01", antiga: true });
    expect(r.recuperacao).toEqual({ tipo: "sem_fase" });
  });

  it("disciplina fora do cronograma de uma turma que tem cronograma", () => {
    const r = notasMoodlePorFase(
      entrada({ janela: null, atual: { nota: 3, coleta: "2026-11-30" } }),
    );
    expect(r.avaliacao).toEqual({ tipo: "sem_datas" });
  });
});
