/**
 * Nota do Moodle por fase: avaliação e recuperação regular.
 *
 * O Moodle tem uma nota só por curso. Durante a disciplina ela é parcial (atividades e trabalhos
 * entregues até ali) e, depois da recuperação regular, já inclui a recuperação. Por isso a nota só é
 * exibida quando a fase terminou e a coleta foi feita depois disso:
 *  - avaliação: hoje depois do fim da avaliação (AV), com coleta depois do fim da AV e antes do
 *    início da recuperação (REC); sem REC no cronograma, qualquer coleta depois do fim da AV;
 *  - recuperação regular: hoje depois do fim da REC, com coleta depois do fim da REC.
 * As coletas que se encaixam são guardadas no banco (cdados_moodle_notas_fases) para não se perderem
 * quando a coleta seguinte substitui a nota.
 */

export interface ColetaMoodle {
  nota: number | null;
  /** Dia da coleta, "AAAA-MM-DD". */
  coleta: string;
}

export interface JanelaMoodle {
  av_fim: string | null;
  rec_inicio: string | null;
  rec_fim: string | null;
}

export type NotaFase =
  | { tipo: "nota"; nota: number | null; coleta: string; antiga?: boolean }
  /** A fase ainda não terminou: a nota do Moodle seria parcial. */
  | { tipo: "aguardando_prazo"; prazo: string }
  /** A fase terminou, mas não há coleta do Moodle feita depois disso. */
  | { tipo: "sem_coleta"; prazo: string }
  /** A disciplina não tem recuperação regular no cronograma. */
  | { tipo: "sem_fase" }
  /** Sem datas no cronograma: não dá para saber se a nota é final. */
  | { tipo: "sem_datas" };

export interface EntradaNotaFase {
  hoje: string;
  /** Datas da disciplina na turma (null = a disciplina não está no cronograma da turma). */
  janela: JanelaMoodle | null;
  /** A turma tem cronograma no portal. Turmas sem cronograma são antigas (já terminaram). */
  turmaComCronograma: boolean;
  /** Coleta atual do curso regular no Moodle. */
  atual: ColetaMoodle | null;
  /** Coletas guardadas de cada fase. */
  guardadas: { avaliacao?: ColetaMoodle; recuperacao?: ColetaMoodle };
}

/** A coleta vale como nota da avaliação (feita entre o fim da AV e o início da REC)? */
export function coletaDaAvaliacao(coleta: string, j: JanelaMoodle): boolean {
  return !!j.av_fim && coleta > j.av_fim && (!j.rec_inicio || coleta < j.rec_inicio);
}

/** A coleta vale como nota da recuperação regular (feita depois do fim da REC)? */
export function coletaDaRecuperacao(coleta: string, j: JanelaMoodle): boolean {
  return !!j.rec_fim && coleta > j.rec_fim;
}

export function notasMoodlePorFase(e: EntradaNotaFase): {
  avaliacao: NotaFase;
  recuperacao: NotaFase;
} {
  const { hoje, janela: j, atual, guardadas } = e;

  // Turma antiga, sem cronograma: a disciplina já terminou e a nota do Moodle é a final (o Moodle
  // não separa avaliação e recuperação).
  if (!e.turmaComCronograma) {
    return {
      avaliacao: atual
        ? { tipo: "nota", nota: atual.nota, coleta: atual.coleta, antiga: true }
        : { tipo: "sem_datas" },
      recuperacao: { tipo: "sem_fase" },
    };
  }
  if (!j?.av_fim) return { avaliacao: { tipo: "sem_datas" }, recuperacao: { tipo: "sem_datas" } };

  const escolher = (
    guardada: ColetaMoodle | undefined,
    vale: (coleta: string) => boolean,
    prazo: string,
  ): NotaFase => {
    if (hoje <= prazo) return { tipo: "aguardando_prazo", prazo };
    const c = guardada ?? (atual && vale(atual.coleta) ? atual : undefined);
    return c ? { tipo: "nota", nota: c.nota, coleta: c.coleta } : { tipo: "sem_coleta", prazo };
  };

  return {
    avaliacao: escolher(guardadas.avaliacao, (c) => coletaDaAvaliacao(c, j), j.av_fim),
    recuperacao: j.rec_fim
      ? escolher(guardadas.recuperacao, (c) => coletaDaRecuperacao(c, j), j.rec_fim)
      : { tipo: "sem_fase" },
  };
}
