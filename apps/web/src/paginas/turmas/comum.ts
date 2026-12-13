/** Dados e operações compartilhados pelas subabas do cadastro de turmas. */
import { listar } from "../../lib/dados";
import { supabase } from "../../lib/supabase";
import type { Oferta, OfertaDocente, TurmaCronograma } from "../../lib/tipos";

export interface TurmaCadastro extends TurmaCronograma {
  inscritos: number;
}

/** Identificador = sufixo dos cursos no Moodle: "2027_1_turma_10" (ou "2025_2" nas turmas antigas). */
export const FORMATO_ID = /^\d{4}_\d+(_turma_\d+)?$/;

export function nomeSugerido(id: string): string {
  const m = id.match(/^(\d{4})_(\d+)(?:_turma_(\d+))?$/);
  if (!m) return "";
  return m[3] ? `${m[1]}-${m[2]} - TURMA ${m[3]}` : `${m[1]}-${m[2]}`;
}

export function nomeDaTurma(t: { id: string; nome?: string | null }): string {
  return t.nome?.trim() || t.id;
}

/**
 * Turmas do cadastro: as numeradas, as que têm cronograma e as que têm alunos. Fica de fora só o
 * que não é turma de verdade (ex.: "2026_1", criada pelo curso de Tutoria do Moodle).
 */
export async function carregarTurmasCadastro(): Promise<TurmaCadastro[]> {
  const [turmas, resumo] = await Promise.all([
    listar<TurmaCronograma>("cdados_turmas", {
      colunas: "id,nome,periodo,numero,cronograma_inicio,cronograma_semanas,cronograma_de",
      ordem: ["id"],
    }),
    listar<{ id: string; inscritos: number }>("cdados_v_turmas_resumo", {
      colunas: "id,inscritos",
      ordem: ["id"],
    }),
  ]);
  const inscritos = new Map(resumo.map((r) => [r.id, r.inscritos]));
  return turmas
    .map((t) => ({ ...t, inscritos: inscritos.get(t.id) ?? 0 }))
    .filter((t) => t.numero !== null || t.cronograma_inicio !== null || t.inscritos > 0)
    .sort((a, b) => (b.numero ?? -1) - (a.numero ?? -1) || b.id.localeCompare(a.id));
}

/**
 * Copia as disciplinas (ofertas) de uma turma para outra e, se pedido, a equipe de docentes e
 * tutores de cada uma. Links do Moodle não são copiados: cada turma tem os seus cursos.
 * O que já existe na turma de destino é mantido.
 */
export async function copiarDisciplinas(
  destino: string,
  origem: string,
  comEquipe: boolean,
): Promise<number> {
  const ofertas = await listar<Oferta>("cdados_ofertas", {
    ordem: ["disciplina_codigo"],
    filtro: (q) => q.eq("turma_id", origem),
  });
  if (ofertas.length === 0) return 0;
  const r1 = await supabase.from("cdados_ofertas").upsert(
    ofertas.map((o) => ({
      turma_id: destino,
      disciplina_codigo: o.disciplina_codigo,
      grupo_whatsapp: o.grupo_whatsapp,
    })),
    { onConflict: "turma_id,disciplina_codigo", ignoreDuplicates: true },
  );
  if (r1.error) throw new Error(r1.error.message);
  if (comEquipe) {
    const vinculos = await listar<OfertaDocente>("cdados_oferta_docentes", {
      ordem: ["disciplina_codigo", "docente_id"],
      filtro: (q) => q.eq("turma_id", origem),
    });
    if (vinculos.length > 0) {
      const r2 = await supabase.from("cdados_oferta_docentes").upsert(
        vinculos.map((v) => ({
          turma_id: destino,
          disciplina_codigo: v.disciplina_codigo,
          docente_id: v.docente_id,
          ordem: v.ordem,
        })),
        { onConflict: "turma_id,disciplina_codigo,docente_id", ignoreDuplicates: true },
      );
      if (r2.error) throw new Error(r2.error.message);
    }
  }
  return ofertas.length;
}
