import { listar } from "./dados";

/**
 * Ordem padrão de exibição das disciplinas: a das linhas do cronograma de cada turma.
 * A posição vem de cdados_v_turma_disciplinas.ordem, que já segue as linhas do cronograma; o que
 * não está na grade da turma vem depois, na ordem geral do curso.
 */
export interface OrdemCronograma {
  /** Posição da disciplina no cronograma da turma (1, 2, …); undefined se a turma não a tem. */
  naTurma(turma: string, codigo: string): number | undefined;
  /** Fora de uma turma: a ordem do cronograma mais recente; o que não está nele vem depois. */
  geral(codigo: string): number;
  /** Para um aluno: a ordem do cronograma da turma mais recente dele; depois, as turmas anteriores. */
  doAluno(turmas: readonly string[]): (codigo: string) => number;
}

interface Posicao {
  turma_id: string;
  disciplina_codigo: string;
  ordem: number;
}

interface TurmaData {
  id: string;
  cronograma_inicio: string | null;
}

const SEM_POSICAO = 1_000_000;

export async function carregarOrdemCronograma(): Promise<OrdemCronograma> {
  const [posicoes, turmas] = await Promise.all([
    listar<Posicao>("cdados_v_turma_disciplinas", {
      colunas: "turma_id,disciplina_codigo,ordem",
      ordem: ["turma_id", "disciplina_codigo"],
    }),
    listar<TurmaData>("cdados_turmas", { colunas: "id,cronograma_inicio", ordem: ["id"] }),
  ]);

  const porTurma = new Map<string, Map<string, number>>();
  for (const p of posicoes) {
    const m = porTurma.get(p.turma_id) ?? new Map<string, number>();
    m.set(p.disciplina_codigo, p.ordem);
    porTurma.set(p.turma_id, m);
  }

  // Da mais recente para a mais antiga: primeiro as que têm cronograma (pela data de início).
  const recentes = turmas
    .filter((t) => porTurma.has(t.id))
    .sort(
      (a, b) =>
        (b.cronograma_inicio ?? "").localeCompare(a.cronograma_inicio ?? "") ||
        b.id.localeCompare(a.id),
    )
    .map((t) => t.id);
  const recencia = new Map(recentes.map((id, i) => [id, i]));

  /** Primeira turma da lista (já em ordem de prioridade) que tem a disciplina. */
  const nasTurmas = (lista: readonly string[], codigo: string): number => {
    for (const [i, turma] of lista.entries()) {
      const pos = porTurma.get(turma)?.get(codigo);
      if (pos !== undefined) return i * 1000 + pos;
    }
    return SEM_POSICAO;
  };

  const geral = (codigo: string) => nasTurmas(recentes, codigo);

  return {
    naTurma: (turma, codigo) => porTurma.get(turma)?.get(codigo),
    geral,
    doAluno(turmasDoAluno) {
      const lista = [...turmasDoAluno].sort(
        (a, b) => (recencia.get(a) ?? 9999) - (recencia.get(b) ?? 9999),
      );
      return (codigo) => {
        const pos = nasTurmas(lista, codigo);
        return pos < SEM_POSICAO ? pos : SEM_POSICAO + geral(codigo);
      };
    },
  };
}
