import {
  buildObservacoes,
  classifyObservacao,
  type MoodleEnrollment,
  type RuleSet,
  type StatusDef,
} from "@cdados/core";
import { NOTA_MINIMA } from "./formato";
import type { Historico, LinhaMatriz, TurmaDisciplina } from "./tipos";

/** Valor já com as regras de data da planilha aplicadas. `null` = célula em branco. */
export interface Bloco {
  avaliacao: number | null;
  posRec: number | null;
  /** Número, "*" (lançamento pendente) ou null. */
  acad: number | "*" | null;
  /** Código da disciplina equivalente que forneceu a nota do acadêmico (null = a própria). */
  acadEquivalente: string | null;
  observacoes: string;
  status: StatusDef | null;
}

export interface EntradaBloco {
  turma: string;
  disciplina: TurmaDisciplina;
  linha: LinhaMatriz;
  /** Situação do aluno na turma (ex.: "Desistente"). */
  situacao: string | null;
  historico: Historico[];
  regras: RuleSet | null;
  /** "AAAA-MM-DD" */
  hoje: string;
}

/**
 * Um bloco (aluno x disciplina x turma). As datas seguem a aba Notas_Turma_N:
 *  - Moodle Avaliação aparece quando hoje >= fim da avaliação;
 *  - Pós-recuperação aparece quando hoje > fim da recuperação;
 *  - Sistema Acadêmico aparece quando hoje > fim da avaliação.
 * Sem cronograma ("Não se aplica") a coluna fica em branco.
 */
export function calcularBloco(e: EntradaBloco): Bloco {
  const { disciplina: d, linha, hoje } = e;
  const avEncerrada = d.av_fim !== null && hoje >= d.av_fim;
  const provaExpirada = d.av_fim !== null && hoje > d.av_fim;
  const recEncerrada = d.rec_fim !== null && hoje > d.rec_fim;

  // A planilha usa MAXIFS, que devolve 0 quando não há nota: quem está inscrito e não fez a
  // avaliação aparece com 0 (e as regras, como "Abandono?", dependem disso).
  const avaliacao = avEncerrada && linha.inscrito_moodle ? (linha.moodle_avaliacao ?? 0) : null;
  const posRec = recEncerrada ? linha.moodle_pos_rec : null;
  const acad = provaExpirada ? (linha.acad_media ?? (linha.acad_pendente ? "*" : null)) : null;
  const acadEquivalente =
    acad !== null && linha.acad_codigo && linha.acad_codigo !== linha.disciplina_codigo
      ? linha.acad_codigo
      : null;

  let observacoes = "";
  if (e.regras) {
    // Tentativas na própria disciplina e, em outras turmas, na equivalência direta: a principal
    // (coluna de uma equivalente) ou as equivalentes (coluna da principal). Equivalentes "irmãs"
    // (duas disciplinas antigas da mesma principal) não contam.
    const ehPrincipal = linha.disciplina_codigo === d.principal;
    const doAluno = e.historico.filter(
      (h) =>
        h.aluno_id === linha.aluno_id &&
        (h.disciplina_codigo === linha.disciplina_codigo ||
          (h.turma !== e.turma &&
            (ehPrincipal ? h.principal === d.principal : h.disciplina_codigo === d.principal))),
    );
    const matriculas: MoodleEnrollment[] = doAluno.map((h) => ({
      turma: h.turma,
      nota0a10: h.nota,
    }));
    if (linha.inscrito_moodle) {
      const acesso = linha.ultimo_acesso_raw ? `${e.turma}: ${linha.ultimo_acesso_raw}` : undefined;
      const atual = matriculas.find((m) => m.turma === e.turma);
      if (atual) atual.ultimoAcesso = acesso;
      else
        matriculas.push({ turma: e.turma, nota0a10: linha.moodle_avaliacao, ultimoAcesso: acesso });
    }
    observacoes = buildObservacoes(e.regras, {
      turmaAtual: e.turma,
      disciplina: linha.disciplina_codigo,
      avaliacao,
      posRec,
      sistAcad: acad,
      statusG: e.situacao,
      historico: matriculas,
      provaExpirada,
    });
  }

  return {
    avaliacao,
    posRec,
    acad,
    acadEquivalente,
    observacoes,
    status: classifyObservacao(observacoes),
  };
}

export function notaBaixa(n: number | "*" | null): boolean {
  return typeof n === "number" && n < NOTA_MINIMA;
}
