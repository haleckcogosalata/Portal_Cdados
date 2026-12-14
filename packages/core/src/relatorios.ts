/**
 * Relatório: alunos reprovados que já podem fazer a recuperação final (RFN) de um prazo e que NÃO
 * estão inscritos no curso "<disciplina> - Recuperação" do Moodle.
 *
 * Regras (definidas com o usuário):
 *  - Reprovação vem do sistema acadêmico (fonte oficial): situação "Reprovado…". Se o aluno tem
 *    "Aprovado…" em qualquer tentativa da disciplina (ou de uma equivalente), ele já passou e sai.
 *  - A disciplina conta pela principal do grupo de equivalência (o curso de recuperação é da
 *    principal: quem reprovou em AMBC1 faz a recuperação de BDRC2).
 *  - Elegível para a RFN do prazo P: a reprovação foi numa turma cuja recuperação regular (REC) da
 *    disciplina terminou antes de P e cuja leva é P; nas turmas antigas, sem cronograma no portal,
 *    a disciplina já terminou há muito tempo e também conta.
 *  - Inscrito na recuperação: aparece como estudante (ou com nota) no curso de recuperação da
 *    disciplina principal, pelo aluno vinculado ou pelo e-mail.
 *  - A turma do acadêmico ("CDADOS5", "CDADOS6"…) é ligada à turma do portal pela maior quantidade
 *    de alunos em comum.
 *  - Notas do Moodle (alguns professores ainda não lançaram no acadêmico):
 *      · reprovado no acadêmico mas com nota >= 7 no Moodle (curso regular, em qualquer turma, ou no
 *        curso de recuperação) → "aprovado no Moodle": confirmar o lançamento antes de inscrever;
 *      · sem resultado no acadêmico (pendência de lançamento) numa turma atual cuja REC já terminou,
 *        aluno inscrito na turma com nota numérica < 7 no Moodle → "sem nota no acadêmico":
 *        provável reprovação (sem nota nenhuma no Moodle não entra: é ambíguo).
 */

export interface AcademicoRel {
  aluno_id: string;
  disciplina_codigo: string;
  turma_academica: string | null;
  media_final: number | null;
  situacao: string | null;
}

export interface TurmaRel {
  id: string;
  nome: string | null;
  periodo: string;
  numero: number | null;
  cronograma_inicio: string | null;
}

export interface EntradaRelatorioRfn {
  prazo: string;
  /** Data de referência para "último acesso há N dias" (AAAA-MM-DD). */
  hoje: string;
  disciplinas: { codigo: string; nome: string; equivalente_a: string | null }[];
  academico: AcademicoRel[];
  inscricoes: { aluno_id: string; turma_id: string; situacao: string | null }[];
  turmas: TurmaRel[];
  levas: { turma_id: string; disciplina_codigo: string; data_rfn: string | null }[];
  /** Cursos de recuperação do Moodle (um por disciplina principal). */
  cursosRecuperacao: { id_curso: number; disciplina_codigo: string | null }[];
  /** Participantes e notas dos cursos de recuperação. */
  inscritosRecuperacao: {
    id_curso: number;
    aluno_id: string | null;
    email: string | null;
    papel?: string | null;
  }[];
  alunos: { id: string; nome: string; email: string | null }[];
  /** Último acesso ao Moodle (qualquer curso), em segundos na data da coleta. */
  acessos: { aluno_id: string; ultimo_acesso_seg: number; extraido_em: string }[];
  /** Disciplinas (principal) oferecidas em cada turma. */
  ofertas: { turma_id: string; principal: string }[];
  /** Cursos do Moodle (regulares e de recuperação). */
  cursosMoodle: {
    id_curso: number;
    turma_id: string | null;
    disciplina_codigo: string | null;
    recuperacao: boolean;
  }[];
  /** Notas do Moodle já na escala 0–10 (null = sem nota). */
  notasMoodle: { id_curso: number; aluno_id: string | null; nota_0_10: number | null }[];
  /** Média para aprovação (padrão 7). */
  notaMinima?: number;
}

export interface PendenciaRfn {
  aluno_id: string;
  aluno: string;
  email: string | null;
  disciplina: string;
  disciplina_nome: string;
  /** Curso de recuperação da disciplina no Moodle. */
  id_curso_recuperacao: number | null;
  /** Turmas (do portal) em que reprovou, com a média do acadêmico. */
  reprovacoes: { turma_id: string; media: number | null; codigo: string }[];
  /** "atual": turmas com cronograma no portal (2025-1 em diante); "antiga": anteriores. */
  grupo: "atual" | "antiga";
  /** Situação do aluno na turma da reprovação (Desistente, Cancelado...). */
  situacao: string | null;
  /** Nenhuma matrícula ativa em turma alguma (todas desistente/cancelado/trancado). */
  semMatriculaAtiva: boolean;
  /**
   * Desistente: desistente/cancelado/trancado na turma mais recente em que se inscreveu (saiu do
   * curso), em todas as turmas da reprovação (abandonou a turma em que reprovou) ou em todas.
   */
  desistente: boolean;
  /** Turmas POSTERIORES em que o aluno foi inscrito de novo e que têm esta disciplina. */
  reinscritoEm: string[];
  /** Dias desde o último acesso ao Moodle (null = sem registro). */
  ultimoAcessoDias: number | null;
  /** De onde vem a reprovação: do acadêmico ou, sem resultado lá, do Moodle. */
  origem: "academico" | "moodle";
  /** Melhor nota no curso regular do Moodle (qualquer turma, equivalentes incluídas). */
  moodle: { nota: number | null; turma_id: string } | null;
  /** Nota no curso de recuperação final do Moodle. */
  moodleRecuperacao: number | null;
  /** Nota >= mínima no Moodle apesar da reprovação no acadêmico: confirmar o lançamento. */
  aprovadoNoMoodle: boolean;
}

export interface RelatorioRfn {
  pendencias: PendenciaRfn[];
  jaInscritos: number;
  /** Reprovações cuja REC ainda não terminou (vão para uma leva futura). */
  aguardandoRec: number;
  /** Reprovações em disciplinas sem curso de recuperação (currículo antigo sem equivalência). */
  semCurso: { codigo: string; nome: string; reprovacoes: number }[];
  /** Turma do acadêmico -> turma do portal. */
  turmasAcademicas: Record<string, string>;
}

const INATIVA = /desist|cancel|tranc/i;
const DIA_MS = 86_400_000;

function dias(de: string, ate: string): number {
  const d = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((d(ate) - d(de)) / DIA_MS);
}

/** Chave de ordem das turmas: período e número ("2025_1|005" < "2025_2|006" < "2026_1|007"). */
export function ordemTurma(t: Pick<TurmaRel, "periodo" | "numero">): string {
  return `${t.periodo}|${String(t.numero ?? 0).padStart(3, "0")}`;
}

/** Liga cada turma do acadêmico à turma do portal com mais alunos em comum. */
export function mapearTurmasAcademicas(
  academico: readonly AcademicoRel[],
  inscricoes: EntradaRelatorioRfn["inscricoes"],
): Record<string, string> {
  const turmasDo = new Map<string, string[]>();
  for (const i of inscricoes)
    turmasDo.set(i.aluno_id, [...(turmasDo.get(i.aluno_id) ?? []), i.turma_id]);
  const contagem = new Map<string, Map<string, number>>();
  for (const a of academico) {
    if (!a.turma_academica) continue;
    const c = contagem.get(a.turma_academica) ?? new Map<string, number>();
    for (const t of turmasDo.get(a.aluno_id) ?? []) c.set(t, (c.get(t) ?? 0) + 1);
    contagem.set(a.turma_academica, c);
  }
  const mapa: Record<string, string> = {};
  for (const [ta, c] of contagem) {
    const melhor = [...c].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
    if (melhor) mapa[ta] = melhor[0];
  }
  return mapa;
}

export function relatorioRecuperacaoFinal(e: EntradaRelatorioRfn): RelatorioRfn {
  const disc = new Map(e.disciplinas.map((d) => [d.codigo, d]));
  const principal = (c: string) => disc.get(c)?.equivalente_a ?? c;
  const turmas = new Map(e.turmas.map((t) => [t.id, t]));
  const levas = new Map(e.levas.map((l) => [`${l.turma_id}|${l.disciplina_codigo}`, l.data_rfn]));
  const alunos = new Map(e.alunos.map((a) => [a.id, a]));
  const porEmail = new Map(
    e.alunos.filter((a) => a.email).map((a) => [(a.email ?? "").toLowerCase(), a.id]),
  );
  const mapaTa = mapearTurmasAcademicas(e.academico, e.inscricoes);

  // Curso de recuperação de cada disciplina principal e quem está inscrito nele.
  const cursoDe = new Map<string, number>();
  const disciplinaDoCurso = new Map<number, string>();
  for (const c of e.cursosRecuperacao) {
    if (!c.disciplina_codigo) continue;
    cursoDe.set(c.disciplina_codigo, c.id_curso);
    disciplinaDoCurso.set(c.id_curso, c.disciplina_codigo);
  }
  const inscritos = new Map<string, Set<string>>();
  for (const r of e.inscritosRecuperacao) {
    const d = disciplinaDoCurso.get(r.id_curso);
    if (!d) continue;
    if (r.papel !== undefined && !/estud/i.test(r.papel ?? "")) continue; // docentes e tutores
    const aid = r.aluno_id ?? porEmail.get((r.email ?? "").toLowerCase());
    if (!aid) continue;
    const s = inscritos.get(d) ?? new Set<string>();
    s.add(aid);
    inscritos.set(d, s);
  }

  const turmasDo = new Map<string, string[]>();
  const situacao = new Map<string, string | null>();
  for (const i of e.inscricoes) {
    turmasDo.set(i.aluno_id, [...(turmasDo.get(i.aluno_id) ?? []), i.turma_id]);
    situacao.set(`${i.aluno_id}|${i.turma_id}`, i.situacao);
  }
  const ofertas = new Set(e.ofertas.map((o) => `${o.turma_id}|${o.principal}`));
  const acesso = new Map<string, number>();
  for (const a of e.acessos) {
    const d = Math.floor(a.ultimo_acesso_seg / 86_400) + dias(a.extraido_em.slice(0, 10), e.hoje);
    acesso.set(a.aluno_id, Math.min(acesso.get(a.aluno_id) ?? Number.POSITIVE_INFINITY, d));
  }

  // Notas do Moodle por aluno e disciplina principal: por turma (cursos regulares) e na recuperação.
  const minima = e.notaMinima ?? 7;
  const cursosMoodle = new Map(e.cursosMoodle.map((c) => [c.id_curso, c]));
  const moodlePorTurma = new Map<string, Map<string, number | null>>();
  const moodleRec = new Map<string, number>();
  for (const n of e.notasMoodle) {
    const c = cursosMoodle.get(n.id_curso);
    if (!n.aluno_id || !c?.disciplina_codigo) continue;
    const k = `${n.aluno_id}|${principal(c.disciplina_codigo)}`;
    if (c.recuperacao) {
      if (n.nota_0_10 !== null) moodleRec.set(k, Math.max(moodleRec.get(k) ?? 0, n.nota_0_10));
      continue;
    }
    if (!c.turma_id) continue;
    const porTurma = moodlePorTurma.get(k) ?? new Map<string, number | null>();
    const atual = porTurma.get(c.turma_id);
    porTurma.set(
      c.turma_id,
      n.nota_0_10 === null ? (atual ?? null) : Math.max(atual ?? 0, n.nota_0_10),
    );
    moodlePorTurma.set(k, porTurma);
  }
  const melhorMoodle = (k: string): { nota: number | null; turma_id: string } | null => {
    let melhor: { nota: number | null; turma_id: string } | null = null;
    for (const [turma_id, nota] of moodlePorTurma.get(k) ?? []) {
      if (!melhor || (nota !== null && (melhor.nota === null || nota > melhor.nota)))
        melhor = { nota, turma_id };
    }
    return melhor;
  };

  const grupos = new Map<string, AcademicoRel[]>();
  for (const a of e.academico) {
    const k = `${a.aluno_id}|${principal(a.disciplina_codigo)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), a]);
  }

  const pendencias: PendenciaRfn[] = [];
  const semCurso = new Map<string, number>();
  let jaInscritos = 0;
  let aguardandoRec = 0;

  const chaves = new Set([...grupos.keys(), ...moodlePorTurma.keys()]);
  for (const chave of chaves) {
    const linhas = grupos.get(chave) ?? [];
    const [alunoId = "", p = ""] = chave.split("|");
    if (linhas.some((l) => /^aprovado/i.test(l.situacao ?? ""))) continue;
    const reprov = linhas.filter((l) => /^reprovado/i.test(l.situacao ?? ""));
    const moodle = melhorMoodle(chave);
    const notaRec = moodleRec.get(chave) ?? null;
    const elegiveis: { turma_id: string; media: number | null; codigo: string }[] = [];
    let origem: PendenciaRfn["origem"] = "academico";

    if (reprov.length > 0) {
      if (!cursoDe.has(p)) {
        semCurso.set(p, (semCurso.get(p) ?? 0) + reprov.length);
        continue;
      }
      for (const r of reprov) {
        const t = r.turma_academica ? mapaTa[r.turma_academica] : undefined;
        if (!t) continue;
        const antiga = !turmas.get(t)?.cronograma_inicio;
        if (antiga || levas.get(`${t}|${p}`) === e.prazo)
          elegiveis.push({ turma_id: t, media: r.media_final, codigo: r.disciplina_codigo });
        else aguardandoRec++;
      }
    } else {
      // Sem resultado no acadêmico: olha o Moodle nas turmas atuais cuja REC já terminou.
      if (!cursoDe.has(p)) continue;
      if (moodle?.nota != null && moodle.nota >= minima) continue; // passou; só falta lançar
      if (notaRec !== null && notaRec >= minima) continue;
      // Só aluno inscrito na turma, com nota numérica abaixo da mínima: sem nota ("-") é ambíguo
      // (tutores, contas de teste, quem nunca entrou) e o registro "NÃO ENCONTRADO" não é aluno.
      if (/^n[aã]o encontrado$/i.test((alunos.get(alunoId)?.nome ?? "").trim())) continue;
      const minhasTurmas = new Set(turmasDo.get(alunoId) ?? []);
      for (const [t, nota] of moodlePorTurma.get(chave) ?? []) {
        if (nota === null || nota >= minima || !minhasTurmas.has(t)) continue;
        if (turmas.get(t)?.cronograma_inicio && levas.get(`${t}|${p}`) === e.prazo)
          elegiveis.push({ turma_id: t, media: nota, codigo: p });
      }
      origem = "moodle";
    }
    if (elegiveis.length === 0) continue;
    if (inscritos.get(p)?.has(alunoId)) {
      jaInscritos++;
      continue;
    }
    const aluno = alunos.get(alunoId);
    const turmaRef = elegiveis[0]?.turma_id ?? "";
    const minhas = turmasDo.get(alunoId) ?? [];
    const semMatriculaAtiva =
      minhas.length > 0 && minhas.every((t) => INATIVA.test(situacao.get(`${alunoId}|${t}`) ?? ""));
    const maisRecente = minhas
      .filter((t) => turmas.has(t))
      .sort((a, b) =>
        ordemTurma(turmas.get(a) as TurmaRel).localeCompare(ordemTurma(turmas.get(b) as TurmaRel)),
      )
      .pop();
    const ultimaReprovacao = elegiveis
      .map((x) => turmas.get(x.turma_id))
      .filter((t): t is TurmaRel => !!t)
      .map(ordemTurma)
      .sort()
      .pop();
    pendencias.push({
      aluno_id: alunoId,
      aluno: aluno?.nome ?? alunoId,
      email: aluno?.email ?? null,
      disciplina: p,
      disciplina_nome: disc.get(p)?.nome ?? p,
      id_curso_recuperacao: cursoDe.get(p) ?? null,
      reprovacoes: elegiveis,
      grupo: elegiveis.every((x) => turmas.get(x.turma_id)?.cronograma_inicio) ? "atual" : "antiga",
      situacao: situacao.get(`${alunoId}|${turmaRef}`) ?? null,
      semMatriculaAtiva,
      desistente:
        semMatriculaAtiva ||
        INATIVA.test(situacao.get(`${alunoId}|${maisRecente}`) ?? "") ||
        elegiveis.every((x) => INATIVA.test(situacao.get(`${alunoId}|${x.turma_id}`) ?? "")),
      reinscritoEm: minhas
        .filter((t) => {
          const tt = turmas.get(t);
          return (
            tt &&
            ofertas.has(`${t}|${p}`) &&
            !elegiveis.some((x) => x.turma_id === t) &&
            (!ultimaReprovacao || ordemTurma(tt) > ultimaReprovacao)
          );
        })
        .sort((a, b) =>
          ordemTurma(turmas.get(a) as TurmaRel).localeCompare(
            ordemTurma(turmas.get(b) as TurmaRel),
          ),
        ),
      ultimoAcessoDias: acesso.has(alunoId) ? (acesso.get(alunoId) as number) : null,
      origem,
      moodle,
      moodleRecuperacao: notaRec,
      aprovadoNoMoodle:
        origem === "academico" &&
        ((moodle?.nota != null && moodle.nota >= minima) ||
          (notaRec !== null && notaRec >= minima)),
    });
  }

  pendencias.sort(
    (a, b) =>
      (a.grupo === b.grupo ? 0 : a.grupo === "atual" ? -1 : 1) ||
      a.aluno.localeCompare(b.aluno, "pt-BR") ||
      a.disciplina.localeCompare(b.disciplina),
  );
  return {
    pendencias,
    jaInscritos,
    aguardandoRec,
    semCurso: [...semCurso]
      .map(([codigo, reprovacoes]) => ({
        codigo,
        nome: disc.get(codigo)?.nome ?? codigo,
        reprovacoes,
      }))
      .sort((a, b) => b.reprovacoes - a.reprovacoes),
    turmasAcademicas: mapaTa,
  };
}

/**
 * Média do Moodle por aluno: a melhor nota de cada disciplina (principal do grupo de equivalência)
 * nos cursos regulares, e a média dessas notas. Cursos de recuperação e notas vazias não entram.
 */
export function mediasMoodle(
  cursos: EntradaRelatorioRfn["cursosMoodle"],
  notas: EntradaRelatorioRfn["notasMoodle"],
  disciplinas: EntradaRelatorioRfn["disciplinas"],
): Map<string, { media: number; disciplinas: number }> {
  const principal = new Map(disciplinas.map((d) => [d.codigo, d.equivalente_a ?? d.codigo]));
  const porCurso = new Map(cursos.map((c) => [c.id_curso, c]));
  const melhor = new Map<string, Map<string, number>>();
  for (const n of notas) {
    const c = porCurso.get(n.id_curso);
    if (!n.aluno_id || n.nota_0_10 === null || !c?.disciplina_codigo || c.recuperacao) continue;
    const p = principal.get(c.disciplina_codigo) ?? c.disciplina_codigo;
    const doAluno = melhor.get(n.aluno_id) ?? new Map<string, number>();
    doAluno.set(p, Math.max(doAluno.get(p) ?? 0, n.nota_0_10));
    melhor.set(n.aluno_id, doAluno);
  }
  const saida = new Map<string, { media: number; disciplinas: number }>();
  for (const [aluno, porDisc] of melhor) {
    const valores = [...porDisc.values()];
    const media = valores.reduce((s, v) => s + v, 0) / valores.length;
    saida.set(aluno, { media: Math.round(media * 100) / 100, disciplinas: valores.length });
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Relatório: nota no Moodle sem o lançamento correspondente no acadêmico
// ---------------------------------------------------------------------------

export type TipoDivergencia = "nao_lancada" | "zerada" | "divergente";

export const TIPOS_DIVERGENCIA: readonly {
  tipo: TipoDivergencia;
  rotulo: string;
  descricao: string;
}[] = [
  {
    tipo: "nao_lancada",
    rotulo: "Não lançada",
    descricao: "Tem nota no Moodle e nenhuma nota no acadêmico (pendência de lançamento).",
  },
  {
    tipo: "zerada",
    rotulo: "Zerada no acadêmico",
    descricao: "Acadêmico com 0 e nota maior que 0 no Moodle.",
  },
  {
    tipo: "divergente",
    rotulo: "Divergente",
    descricao: "Acadêmico e Moodle com notas diferentes (acima da tolerância).",
  },
] as const;

/** Uma linha da matriz (aluno x disciplina x turma), como em cdados_matriz_turma. */
export interface LinhaDivergencia {
  turma_id: string;
  aluno_id: string;
  aluno_nome: string;
  disciplina_codigo: string;
  disciplina_nome: string;
  /** Nota que vale no Moodle: a maior entre o curso normal e a recuperação final (0–10). */
  moodle: number | null;
  /** A nota de `moodle` veio do curso "<disciplina> - Recuperação" (recuperação final). */
  da_recuperacao_final: boolean;
  /** Nota no curso normal da turma (null = sem nota). */
  moodle_normal: number | null;
  /** Nota na recuperação final, mesmo quando não é a maior (null = não fez). */
  moodle_recuperacao_final: number | null;
  acad: number | null;
  acad_situacao: string | null;
  /** Disciplina de onde veio a nota do acadêmico (difere quando é uma equivalente). */
  acad_codigo: string | null;
  /**
   * Fim da etapa considerada no relatório: a REC (foco na recuperação final) ou o marco escolhido
   * (AV, NP ou NF). null = turma sem cronograma.
   */
  av_fim: string | null;
  /** A turma tem cronograma no portal. */
  turma_com_cronograma: boolean;
  /** Situação do aluno na turma (Desistente, Cancelado...). */
  situacao: string | null;
}

export interface Divergencia extends LinhaDivergencia {
  tipo: TipoDivergencia;
  /** Moodle - acadêmico (null quando não há nota no acadêmico). */
  diferenca: number | null;
  /** Nota do Moodle acima de 10: provável problema de escala do curso. */
  foraDaEscala: boolean;
  /** Com a nota do Moodle estaria aprovado, mas foi lançado abaixo da média no acadêmico. */
  reprovadoComNotaNoMoodle: boolean;
}

/**
 * Notas que existem no Moodle mas não estão (ou estão diferentes) no acadêmico, nas disciplinas
 * cuja avaliação já terminou (antes disso a nota do Moodle ainda é parcial). Turmas sem cronograma
 * são antigas: a disciplina já terminou. Diferenças abaixo da tolerância são arredondamento, menos
 * quando mudam o resultado (aprovado no Moodle e reprovado no acadêmico): essas entram sempre.
 */
export function relatorioDivergencias(
  linhas: readonly LinhaDivergencia[],
  opcoes: {
    hoje: string;
    tolerancia?: number;
    incluirDesistentes?: boolean;
    /** Média para aprovação (padrão 7). */
    notaMinima?: number;
  },
): Divergencia[] {
  const tolerancia = opcoes.tolerancia ?? 0.5;
  const minima = opcoes.notaMinima ?? 7;
  const saida: Divergencia[] = [];
  for (const l of linhas) {
    if (l.moodle === null) continue;
    const terminou = l.av_fim ? l.av_fim < opcoes.hoje : !l.turma_com_cronograma;
    if (!terminou) continue;
    if (!opcoes.incluirDesistentes && /desist|cancel|tranc/i.test(l.situacao ?? "")) continue;
    const reprovadoComNotaNoMoodle =
      l.acad !== null &&
      l.acad < minima &&
      l.moodle >= minima &&
      !/^aprovado/i.test(l.acad_situacao ?? "");
    let tipo: TipoDivergencia | null = null;
    if (l.acad === null) tipo = "nao_lancada";
    else if (l.acad === 0 && l.moodle > 0) tipo = "zerada";
    else if (reprovadoComNotaNoMoodle || Math.abs(l.moodle - l.acad) >= tolerancia - 1e-9)
      tipo = "divergente";
    if (!tipo) continue;
    saida.push({
      ...l,
      tipo,
      diferenca: l.acad === null ? null : Math.round((l.moodle - l.acad) * 100) / 100,
      foraDaEscala: l.moodle > 10,
      reprovadoComNotaNoMoodle,
    });
  }
  // A recuperação final não tem turma: quem cursou a disciplina em mais de uma apareceria repetido com
  // a mesma nota. Fica só a turma mais recente.
  const turmaDaRec = new Map<string, string>();
  for (const d of saida) {
    if (!d.da_recuperacao_final) continue;
    const k = `${d.aluno_id}|${d.disciplina_codigo}`;
    const atual = turmaDaRec.get(k);
    if (!atual || d.turma_id > atual) turmaDaRec.set(k, d.turma_id);
  }
  const unicas = saida.filter(
    (d) =>
      !d.da_recuperacao_final ||
      turmaDaRec.get(`${d.aluno_id}|${d.disciplina_codigo}`) === d.turma_id,
  );
  return unicas.sort(
    (a, b) =>
      a.aluno_nome.localeCompare(b.aluno_nome, "pt-BR") ||
      a.turma_id.localeCompare(b.turma_id) ||
      a.disciplina_codigo.localeCompare(b.disciplina_codigo),
  );
}

/** Tabelas usadas para montar as linhas dos relatórios de notas não lançadas. */
export interface BaseDivergencia {
  disciplinas: EntradaRelatorioRfn["disciplinas"];
  academico: AcademicoRel[];
  inscricoes: EntradaRelatorioRfn["inscricoes"];
  turmas: TurmaRel[];
  cursosMoodle: EntradaRelatorioRfn["cursosMoodle"];
  notasMoodle: EntradaRelatorioRfn["notasMoodle"];
  alunos: EntradaRelatorioRfn["alunos"];
  incluirAntigas?: boolean;
}

/**
 * Linhas para o relatório de notas não lançadas, só nas disciplinas que entram na recuperação final
 * do prazo (turmas cuja REC terminou antes dele) e, se pedido, nas turmas antigas (sem cronograma).
 */
export function linhasDivergenciaRfn(
  e: BaseDivergencia & {
    prazo: string;
    levas: {
      turma_id: string;
      disciplina_codigo: string;
      rec_fim: string | null;
      data_rfn: string | null;
    }[];
  },
): LinhaDivergencia[] {
  const recFim = new Map<string, string | null>();
  for (const l of e.levas)
    if (l.data_rfn === e.prazo) recFim.set(`${l.turma_id}|${l.disciplina_codigo}`, l.rec_fim);
  return montarLinhas(e, recFim);
}

/** Etapa do cronograma a partir da qual a nota é cobrada no acadêmico. */
export type MarcoNota = "AV" | "NP" | "NF";

export const MARCOS_NOTA: readonly { marco: MarcoNota; rotulo: string; descricao: string }[] = [
  {
    marco: "AV",
    rotulo: "Fim da avaliação (AV)",
    descricao: "Disciplinas cuja avaliação já terminou, mesmo com o prazo de lançamento em aberto.",
  },
  {
    marco: "NP",
    rotulo: "Depois da nota parcial (NP)",
    descricao: "Disciplinas em que a semana de lançamento da nota parcial já passou.",
  },
  {
    marco: "NF",
    rotulo: "Depois da nota final (NF)",
    descricao: "Disciplinas em que a semana de lançamento da nota final já passou.",
  },
] as const;

type EtapaNota = MarcoNota | "REC";

/** Último dia de cada etapa da disciplina na turma (ausente = não está no cronograma). */
export type DatasEtapas = Partial<Record<EtapaNota, string>>;

/** Fim de AV, NP, REC e NF por "turma|disciplina" (cada etapa pode ocupar várias semanas). */
export function etapasDasDisciplinas(
  eventos: readonly {
    turma_id: string;
    disciplina_codigo: string | null;
    tipo: string;
    data_fim: string;
  }[],
): Map<string, DatasEtapas> {
  const saida = new Map<string, DatasEtapas>();
  for (const ev of eventos) {
    if (!ev.disciplina_codigo || !/^(AV|NP|REC|NF)$/.test(ev.tipo)) continue;
    const tipo = ev.tipo as EtapaNota;
    const k = `${ev.turma_id}|${ev.disciplina_codigo}`;
    const datas = saida.get(k) ?? {};
    const atual = datas[tipo];
    if (!atual || ev.data_fim > atual) datas[tipo] = ev.data_fim;
    saida.set(k, datas);
  }
  return saida;
}

const ETAPAS_DO_MARCO: Record<MarcoNota, readonly EtapaNota[]> = {
  AV: ["AV", "NP", "REC", "NF"],
  NP: ["NP", "REC", "NF", "AV"],
  NF: ["NF", "REC", "NP", "AV"],
};

/**
 * Data em que o marco termina. Nem toda disciplina tem NP ou NF no cronograma (a Turma 5 não tem
 * nenhuma; a AEBC1 não tem NF): nesses casos vale a etapa mais próxima que existir, normalmente o
 * fim da REC, para a disciplina não sumir do relatório. `etapa` diz qual foi usada.
 */
export function dataDoMarco(
  marco: MarcoNota,
  datas: DatasEtapas,
): { etapa: EtapaNota; data: string } | null {
  for (const etapa of ETAPAS_DO_MARCO[marco]) {
    const data = datas[etapa];
    if (data) return { etapa, data };
  }
  return null;
}

/**
 * Prazo de lançamento ainda aberto: até o fim da NP (ou da NF, quando não há NP) o professor não
 * está atrasado. null = o prazo já passou ou não está no cronograma.
 */
export function prazoLancamentoAberto(
  datas: DatasEtapas,
  hoje: string,
): { etapa: "NP" | "NF"; data: string } | null {
  const etapa = datas.NP ? "NP" : "NF";
  const data = datas[etapa];
  return data && data >= hoje ? { etapa, data } : null;
}

/**
 * Linhas para o relatório de notas por etapa do cronograma: todas as disciplinas, com a data do
 * marco escolhido em `av_fim` (relatorioDivergencias deixa só as que já passaram dela).
 */
export function linhasDivergenciaMarco(
  e: BaseDivergencia & { marco: MarcoNota; etapas: ReadonlyMap<string, DatasEtapas> },
): LinhaDivergencia[] {
  const datas = new Map<string, string | null>();
  for (const [par, d] of e.etapas) datas.set(par, dataDoMarco(e.marco, d)?.data ?? null);
  return montarLinhas(e, datas);
}

/**
 * Monta as linhas das disciplinas em `fimDaEtapa` ("turma|disciplina" -> data) a partir das tabelas
 * (sem a matriz por turma, que é pesada para todas as turmas de uma vez).
 * Nota do acadêmico: a melhor do aluno na disciplina ou em uma equivalente (como na matriz).
 * Nota do Moodle: a da recuperação final substitui a do curso normal quando é maior. Para achar quem
 * só tem nota na recuperação, `notasMoodle` precisa trazer também as linhas sem nota do curso normal.
 */
function montarLinhas(
  e: BaseDivergencia,
  fimDaEtapa: ReadonlyMap<string, string | null>,
): LinhaDivergencia[] {
  const disc = new Map(e.disciplinas.map((d) => [d.codigo, d]));
  const principal = (c: string) => disc.get(c)?.equivalente_a ?? c;
  const turmas = new Map(e.turmas.map((t) => [t.id, t]));
  const antiga = (t: string) => !turmas.get(t)?.cronograma_inicio;

  // Nota do Moodle por aluno, turma e disciplina (cursos normais elegíveis) e na recuperação final.
  const cursos = new Map(e.cursosMoodle.map((c) => [c.id_curso, c]));
  const moodle = new Map<string, number | null>();
  const recFinal = new Map<string, number>();
  for (const n of e.notasMoodle) {
    const c = cursos.get(n.id_curso);
    if (!n.aluno_id || !c?.disciplina_codigo) continue;
    if (c.recuperacao) {
      const k = `${n.aluno_id}|${principal(c.disciplina_codigo)}`;
      if (n.nota_0_10 !== null) recFinal.set(k, Math.max(recFinal.get(k) ?? 0, n.nota_0_10));
      continue;
    }
    if (!c.turma_id) continue;
    const par = `${c.turma_id}|${c.disciplina_codigo}`;
    if (!fimDaEtapa.has(par) && !(e.incluirAntigas && antiga(c.turma_id))) continue;
    const k = `${n.aluno_id}|${par}`;
    const atual = moodle.get(k);
    moodle.set(k, n.nota_0_10 === null ? (atual ?? null) : Math.max(atual ?? 0, n.nota_0_10));
  }

  // Melhor resultado do acadêmico por aluno e disciplina principal.
  const acad = new Map<string, AcademicoRel>();
  for (const a of e.academico) {
    if (a.media_final === null) continue;
    const k = `${a.aluno_id}|${principal(a.disciplina_codigo)}`;
    const atual = acad.get(k);
    if (!atual || (atual.media_final ?? -1) < a.media_final) acad.set(k, a);
  }
  const situacao = new Map(e.inscricoes.map((i) => [`${i.aluno_id}|${i.turma_id}`, i.situacao]));
  const nomes = new Map(e.alunos.map((a) => [a.id, a.nome]));

  const saida: LinhaDivergencia[] = [];
  for (const [k, normal] of moodle) {
    const [alunoId = "", turma = "", codigo = ""] = k.split("|");
    const a = acad.get(`${alunoId}|${principal(codigo)}`);
    const rec = recFinal.get(`${alunoId}|${principal(codigo)}`);
    const daRec = rec !== undefined && (normal === null || rec > normal);
    saida.push({
      turma_id: turma,
      aluno_id: alunoId,
      aluno_nome: nomes.get(alunoId) ?? alunoId,
      disciplina_codigo: codigo,
      disciplina_nome: disc.get(codigo)?.nome ?? codigo,
      moodle: daRec ? rec : normal,
      da_recuperacao_final: daRec,
      moodle_normal: normal,
      moodle_recuperacao_final: rec ?? null,
      acad: a?.media_final ?? null,
      acad_situacao: a?.situacao ?? null,
      acad_codigo: a?.disciplina_codigo ?? null,
      av_fim: fimDaEtapa.get(`${turma}|${codigo}`) ?? null,
      turma_com_cronograma: !antiga(turma),
      situacao: situacao.get(`${alunoId}|${turma}`) ?? null,
    });
  }
  return saida;
}
