/**
 * Notas do Moodle -> escala 0-10. Mesma regra de public.cdados_recalcular_notas_moodle (SQL), que
 * substitui as fórmulas `Aux_Nota_de_0_a_10` e `Nota_de_0_a_10` da planilha Notas_DB: a planilha
 * dividia por 10 qualquer escala acima de 10 (0-300 virava 0-30 e 0-70 virava 0-7).
 */

/** Escalas usuais acima de 10. Sem 90: entre 80 e 100 a escala quase sempre é 100. */
const ESCALAS_USUAIS = [20, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200, 250, 300, 400, 500, 1000];

/** Percentil contínuo (como percentile_cont do Postgres) de uma lista em ordem crescente. */
function percentil(crescente: number[], p: number): number {
  if (crescente.length === 0) return 0;
  const pos = p * (crescente.length - 1);
  const baixo = Math.floor(pos);
  const alto = Math.ceil(pos);
  const a = crescente[baixo] as number;
  const b = crescente[alto] as number;
  return a + (b - a) * (pos - baixo);
}

/** Escala a partir da maior nota confiável: até 10 -> 10; múltiplo de 10 -> ela; senão a usual acima. */
export function escalaPadrao(referencia: number | null): number {
  if (referencia === null || referencia <= 10) return 10;
  if (Number.isInteger(referencia) && referencia % 10 === 0) return referencia;
  return ESCALAS_USUAIS.find((s) => s >= referencia) ?? Math.ceil(referencia);
}

export interface EscalaCurso {
  escala: number;
  /** Maior nota usada para decidir a escala (sem as notas fora da curva). */
  referencia: number | null;
  /** Quantas notas fora da curva foram desconsideradas. */
  foraDaCurva: number;
}

/**
 * Escala do curso a partir das notas numéricas. Notas acima de 1,5x o percentil 90 não definem a
 * escala quando são poucas (até 15% das notas positivas, com ao menos 5 notas): num curso 0-10 em
 * que alguns ganharam 20, a escala continua 10.
 */
export function detectarEscala(notas: number[]): EscalaCurso {
  const positivas = notas.filter((n) => n > 0).sort((a, b) => a - b);
  if (positivas.length === 0) return { escala: 10, referencia: null, foraDaCurva: 0 };
  const limite = 1.5 * percentil(positivas, 0.9);
  const fora = positivas.filter((n) => n > limite).length;
  const exclui = positivas.length >= 5 && fora > 0 && fora <= 0.15 * positivas.length;
  const consideradas = exclui ? positivas.filter((n) => n <= limite) : positivas;
  const referencia = consideradas[consideradas.length - 1] ?? null;
  return { escala: escalaPadrao(referencia), referencia, foraDaCurva: exclui ? fora : 0 };
}

/** Atalho: só a escala. */
export function courseScale(grades: number[]): number {
  return detectarEscala(grades).escala;
}

/**
 * Nota crua do Moodle -> 0-10 com duas casas.
 * - vazio, "-" ou texto não numérico (ex.: "Erro") -> null (sem nota);
 * - usa a primeira palavra do texto ("9,9 Ações da célula Ver feedback" -> 9,9);
 * - divide pela escala do curso; notas acima da escala ficam acima de 10 (a tela destaca).
 */
export function moodleNota0a10(
  raw: string | number | null | undefined,
  scale: number,
): number | null {
  if (raw === null || raw === undefined) return null;
  const token = String(raw).trim().split(/\s+/)[0] ?? "";
  if (!/^-?\d+(?:[.,]\d+)?$/.test(token)) return null;
  const valor = Number(token.replace(",", "."));
  // valor * 1000 / escala = nota x 100; multiplicar antes de dividir evita erro de ponto flutuante.
  return Math.round((valor * 1000) / (scale > 0 ? scale : 10)) / 100;
}
