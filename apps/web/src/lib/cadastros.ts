import { listar } from "./dados";
import type {
  DisciplinaCadastro,
  Docente,
  LinhaCronograma,
  Oferta,
  OfertaDocente,
  RecuperacaoFinal,
  TurmaCronograma,
} from "./tipos";

/** Turmas que têm (ou podem ter) cronograma: as numeradas, mais recentes primeiro. */
export const carregarTurmasCronograma = async () =>
  (
    await listar<TurmaCronograma>("cdados_turmas", {
      colunas: "id,nome,periodo,numero,cronograma_inicio,cronograma_semanas,cronograma_de",
      ordem: ["id"],
    })
  )
    .filter((t) => t.numero !== null || t.cronograma_inicio !== null)
    .sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0) || b.id.localeCompare(a.id));

export const carregarDisciplinasCadastro = () =>
  listar<DisciplinaCadastro>("cdados_disciplinas", {
    colunas: "codigo,nome,carga_horaria,ordem,rec_final_url",
    ordem: ["codigo"],
  });

export interface Equipe {
  docentes: Docente[];
  ofertas: Oferta[];
  vinculos: OfertaDocente[];
  turmas: TurmaCronograma[];
  disciplinas: DisciplinaCadastro[];
  linhas: LinhaCronograma[];
}

export async function carregarEquipe(): Promise<Equipe> {
  const [docentes, ofertas, vinculos, turmas, disciplinas, linhas] = await Promise.all([
    listar<Docente>("cdados_docentes", {
      colunas: "id,nome,email,papel,ativo",
      ordem: ["nome", "id"],
    }),
    listar<Oferta>("cdados_ofertas", { ordem: ["turma_id", "disciplina_codigo"] }),
    listar<OfertaDocente>("cdados_oferta_docentes", {
      ordem: ["turma_id", "disciplina_codigo", "docente_id"],
    }),
    carregarTurmasCronograma(),
    carregarDisciplinasCadastro(),
    listar<LinhaCronograma>("cdados_cronograma_linhas", { ordem: ["turma_id", "posicao"] }),
  ]);
  return { docentes, ofertas, vinculos, turmas, disciplinas, linhas };
}

export const carregarRecuperacoesFinais = () =>
  listar<RecuperacaoFinal>("cdados_recuperacoes_finais", {
    colunas: "id,data,descricao",
    ordem: ["data", "id"],
  });
