/**
 * Cronograma por turma: uma grade semanal (colunas = semanas de sábado a sexta a partir do
 * início da turma; linhas = disciplinas e eventos como "Aula inaugural"). Reproduz as abas
 * "Cronograma turma …" da planilha DADOS.xlsx, inclusive as cores da formatação condicional.
 */

export interface TipoCronograma {
  codigo: string;
  descricao: string;
  /** Cor da célula na grade (formatação condicional da planilha). */
  fundo: string;
  texto: string;
}

export const TIPOS_CRONOGRAMA: readonly TipoCronograma[] = [
  { codigo: "AS", descricao: "Aula ao vivo (aula síncrona)", fundo: "#93c47d", texto: "#000000" },
  { codigo: "AA", descricao: "Aula offline (aula assíncrona)", fundo: "#fff2cc", texto: "#000000" },
  { codigo: "AV", descricao: "Avaliação (prova online)", fundo: "#cfe2f3", texto: "#000000" },
  { codigo: "RC", descricao: "Recesso", fundo: "#f4cccc", texto: "#000000" },
  { codigo: "FE", descricao: "Férias/Feriado", fundo: "#cccccc", texto: "#000000" },
  { codigo: "REC", descricao: "Segunda Chamada e Recuperação", fundo: "#ff9900", texto: "#000000" },
  {
    codigo: "NP",
    descricao: "Nota Parcial no Sistema Acadêmico (sem assinatura de diário)",
    fundo: "#00ffff",
    texto: "#000000",
  },
  {
    codigo: "NF",
    descricao: "Nota Final no Sistema Acadêmico (com assinatura de diário)",
    fundo: "#ff00ff",
    texto: "#000000",
  },
] as const;

/** Semanas já passadas (célula vazia e cabeçalho) e semana atual, como na planilha. */
export const SEMANA_PASSADA_STYLE = { fundo: "#d9d2e9", texto: "#666666" } as const;
export const SEMANA_ATUAL_STYLE = { fundo: "#d5a6bd", texto: "#000000" } as const;

export function tipoCronograma(codigo: string | null | undefined): TipoCronograma | undefined {
  const c = (codigo ?? "").trim().toUpperCase();
  return TIPOS_CRONOGRAMA.find((t) => t.codigo === c);
}

const DIA_MS = 86_400_000;

function paraDia(iso: string): number {
  const [a, m, d] = iso.split("-").map(Number);
  return Date.UTC(a ?? 0, (m ?? 1) - 1, d ?? 1) / DIA_MS;
}

function paraIso(dia: number): string {
  return new Date(dia * DIA_MS).toISOString().slice(0, 10);
}

/** Soma dias a uma data "AAAA-MM-DD" (sem fuso horário). */
export function somarDias(iso: string, dias: number): string {
  return paraIso(paraDia(iso) + dias);
}

export interface Semana {
  indice: number;
  inicio: string;
  fim: string;
}

export function semanasDoCronograma(inicio: string, quantidade: number): Semana[] {
  return Array.from({ length: Math.max(0, quantidade) }, (_, i) => ({
    indice: i,
    inicio: somarDias(inicio, 7 * i),
    fim: somarDias(inicio, 7 * i + 6),
  }));
}

/** Coluna da semana que contém `data`, ou null se estiver fora da grade. */
export function indiceSemana(inicio: string, quantidade: number, data: string): number | null {
  const i = Math.floor((paraDia(data) - paraDia(inicio)) / 7);
  return i >= 0 && i < quantidade ? i : null;
}

/** "passada" | "atual" | "futura" em relação a `hoje` (como a linha 1 da planilha). */
export function situacaoSemana(semana: Semana, hoje: string): "passada" | "atual" | "futura" {
  if (semana.fim < hoje) return "passada";
  if (semana.inicio <= hoje) return "atual";
  return "futura";
}

export interface LinhaGrade {
  disciplina_codigo: string | null;
  titulo: string;
}

export interface EventoGrade {
  disciplina_codigo: string | null;
  titulo: string | null;
  tipo: string;
  data_inicio: string;
}

/** Chave que liga um evento à sua linha: o código da disciplina ou, sem disciplina, o título. */
export function chaveLinha(l: { disciplina_codigo: string | null; titulo: string | null }): string {
  return l.disciplina_codigo ? `d:${l.disciplina_codigo}` : `t:${(l.titulo ?? "").trim()}`;
}

/**
 * Monta as células da grade: para cada linha, um vetor com o código de cada semana ("" = vazia).
 * Eventos fora da grade ou sem linha correspondente são devolvidos em `fora`.
 */
export function montarGrade(
  linhas: readonly LinhaGrade[],
  eventos: readonly EventoGrade[],
  inicio: string,
  semanas: number,
): { celulas: string[][]; fora: EventoGrade[] } {
  const posicao = new Map(linhas.map((l, i) => [chaveLinha(l), i]));
  const celulas = linhas.map(() => Array.from({ length: semanas }, () => ""));
  const fora: EventoGrade[] = [];
  for (const e of eventos) {
    const i = posicao.get(chaveLinha(e));
    const s = indiceSemana(inicio, semanas, e.data_inicio);
    const linha = i === undefined ? undefined : celulas[i];
    if (!linha || s === null) fora.push(e);
    else linha[s] = e.tipo.toUpperCase();
  }
  return { celulas, fora };
}

/** Formato aceito por cdados_salvar_cronograma. */
export function gradeParaGravar(
  linhas: readonly LinhaGrade[],
  celulas: readonly (readonly string[])[],
): {
  disciplina_codigo: string | null;
  titulo: string;
  celulas: { semana: number; tipo: string }[];
}[] {
  return linhas.map((l, i) => ({
    disciplina_codigo: l.disciplina_codigo,
    titulo: l.titulo.trim(),
    celulas: (celulas[i] ?? []).flatMap((tipo, semana) =>
      tipoCronograma(tipo) ? [{ semana, tipo: tipo.toUpperCase() }] : [],
    ),
  }));
}

// ---------------------------------------------------------------------------
// Leituras da grade para a visão de linha do tempo
// ---------------------------------------------------------------------------

/** Códigos que valem para a turma inteira (pausas). */
export const TIPOS_PAUSA = ["FE", "RC"] as const;

export interface Segmento {
  tipo: string;
  /** Primeira e última semana (índices, inclusive). */
  inicio: number;
  fim: number;
}

/** Junta semanas seguidas com o mesmo código (ex.: 4 semanas de AA viram um trecho). */
export function segmentosDaLinha(linha: readonly string[]): Segmento[] {
  const saida: Segmento[] = [];
  linha.forEach((tipo, s) => {
    if (!tipo) return;
    const ultimo = saida[saida.length - 1];
    if (ultimo && ultimo.tipo === tipo && ultimo.fim === s - 1) ultimo.fim = s;
    else saida.push({ tipo, inicio: s, fim: s });
  });
  return saida;
}

export function ehPausa(tipo: string): boolean {
  return (TIPOS_PAUSA as readonly string[]).includes(tipo);
}

/**
 * Pausa da turma: semana em que a maioria das linhas tem a mesma pausa (FE ou RC). Na planilha, uma
 * disciplina às vezes tem atividade numa semana de férias (ex.: prova no feriado); a semana continua
 * sendo de pausa para a turma e a atividade aparece por cima da faixa.
 */
export function pausasDaTurma(celulas: readonly (readonly string[])[]): Map<number, string> {
  const pausas = new Map<number, string>();
  const [primeira] = celulas;
  if (!primeira) return pausas;
  const minimo = Math.max(1, Math.ceil(celulas.length / 2));
  primeira.forEach((_, s) => {
    for (const tipo of TIPOS_PAUSA) {
      if (celulas.filter((l) => l[s] === tipo).length >= minimo) pausas.set(s, tipo);
    }
  });
  return pausas;
}

/** Família visual: aulas ao vivo e offline formam um trecho só ("Aulas"). */
export function familiaCronograma(tipo: string): string {
  return tipo === "AS" || tipo === "AA" ? "AULAS" : tipo;
}

export interface Faixa {
  inicio: number;
  fim: number;
}

export interface ResumoLinha {
  situacao: "vazia" | "futura" | "andamento" | "concluida";
  /** Do primeiro ao último código que não é pausa. */
  periodo: Faixa | null;
  aulas: (Faixa & { aoVivo: number; offline: number }) | null;
  avaliacao: Faixa | null;
  recuperacao: Faixa | null;
  notaParcial: number[];
  notaFinal: number[];
}

/** Fases de uma disciplina (aulas, avaliação, recuperação, notas) e se já começou/terminou. */
export function resumoDaLinha(
  linha: readonly string[],
  semanas: readonly Semana[],
  hoje: string,
): ResumoLinha {
  const faixa = (tipos: string[]): Faixa | null => {
    const idx = linha.flatMap((t, s) => (tipos.includes(t) ? [s] : []));
    const ini = idx[0];
    const fim = idx[idx.length - 1];
    return ini === undefined || fim === undefined ? null : { inicio: ini, fim };
  };
  const periodo = faixa(["AS", "AA", "AV", "REC", "NP", "NF"]);
  const aulas = faixa(["AS", "AA"]);
  let situacao: ResumoLinha["situacao"] = "vazia";
  if (periodo) {
    const ini = semanas[periodo.inicio];
    const fim = semanas[periodo.fim];
    if (fim && fim.fim < hoje) situacao = "concluida";
    else if (ini && ini.inicio <= hoje) situacao = "andamento";
    else situacao = "futura";
  }
  return {
    situacao,
    periodo,
    aulas: aulas && {
      ...aulas,
      aoVivo: linha.filter((t) => t === "AS").length,
      offline: linha.filter((t) => t === "AA").length,
    },
    avaliacao: faixa(["AV"]),
    recuperacao: faixa(["REC"]),
    notaParcial: linha.flatMap((t, s) => (t === "NP" ? [s] : [])),
    notaFinal: linha.flatMap((t, s) => (t === "NF" ? [s] : [])),
  };
}

// ---------------------------------------------------------------------------
// Recuperação final (RFN): datas universais, fora da grade semanal
// ---------------------------------------------------------------------------

export const RFN_STYLE = {
  codigo: "RFN",
  descricao: "Recuperação final (prazo final, comum a todas as turmas)",
  fundo: "#990000",
  texto: "#ffffff",
} as const;

/**
 * Leva da recuperação final: a primeira RFN cujo PRAZO FINAL (data limite; a prova fica aberta até
 * ela) é posterior ao fim da recuperação regular (REC).
 * Sem REC, ou sem data posterior cadastrada, não há leva (null).
 */
export function levaRecuperacaoFinal(
  recFim: string | null,
  datas: readonly string[],
): string | null {
  if (!recFim) return null;
  return [...datas].sort().find((d) => d > recFim) ?? null;
}

/** Fim da última semana de REC de uma linha da grade (null se a linha não tem REC). */
export function fimDaRecuperacao(
  linha: readonly string[],
  semanas: readonly Semana[],
): string | null {
  for (let s = linha.length - 1; s >= 0; s--) {
    if (linha[s] === "REC") return semanas[s]?.fim ?? null;
  }
  return null;
}
