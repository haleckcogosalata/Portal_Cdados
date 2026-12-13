// Linhas devolvidas pelas views cdados_v_* (ver supabase/migrations/*_cdados_views.sql).
// Datas chegam como "AAAA-MM-DD"; numeric chega como number.

export interface Janela {
  inicio_disciplina: string | null;
  fim_disciplina: string | null;
  av_inicio: string | null;
  av_fim: string | null;
  rec_inicio: string | null;
  rec_fim: string | null;
}

export interface TurmaDisciplina extends Janela {
  turma_id: string;
  disciplina_codigo: string;
  nome: string;
  nome_curto: string | null;
  ordem: number;
  /** Código principal do grupo de equivalência (o próprio código quando não há equivalência). */
  principal: string;
}

export interface LinhaMatriz {
  turma_id: string;
  aluno_id: string;
  aluno_nome: string;
  disciplina_codigo: string;
  moodle_avaliacao: number | null;
  moodle_pos_rec: number | null;
  acad_media: number | null;
  acad_pendente: boolean;
  acad_situacao: string | null;
  ultimo_acesso_seg: number | null;
  ultimo_acesso_raw: string | null;
  inscrito_moodle: boolean;
  /** Disciplina de onde veio a nota do acadêmico (difere da coluna quando é uma equivalente). */
  acad_codigo: string | null;
}

export interface Historico {
  aluno_id: string;
  disciplina_codigo: string;
  turma: string;
  nota: number | null;
  /** Código principal do grupo de equivalência. */
  principal: string;
}

export interface AlunoResumo {
  id: string;
  nome: string;
  email: string | null;
  whatsapp: string | null;
  cidade: string | null;
  uf: string | null;
  formacao: string | null;
  tipo: "Comum" | "Servidor";
  turmas: string[];
  desistente: boolean;
  media_acad: number | null;
  aprovadas: number;
  reprovadas: number;
  pendentes: number;
  ultimo_acesso_seg: number | null;
  ultimo_acesso_raw: string | null;
  ultimo_acesso_turma: string | null;
}

export interface DisciplinaResumo {
  codigo: string;
  nome: string;
  nome_curto: string | null;
  carga_horaria: number | null;
  ordem: number;
  ativa: boolean;
  turmas: number;
  alunos: number;
  media_acad: number | null;
  aprovados: number;
  reprovados: number;
  pendentes: number;
  /** Código da disciplina principal, quando esta é equivalente a outra. */
  equivalente_a: string | null;
}

export interface Inscricao {
  aluno_id: string;
  turma_id: string;
  situacao: string | null;
}

export interface NotaAcademico {
  id: string;
  disciplina_codigo: string | null;
  disciplina_nome: string | null;
  turma_academica: string | null;
  media_final: number | null;
  pendente: boolean;
  situacao: string | null;
  observacoes: string | null;
}

export interface Anotacao {
  id: string;
  aluno_id: string;
  turma_id: string | null;
  texto: string;
  criado_em: string;
}

export type TipoColeta = "moodle" | "academico" | "pipeline" | "sheets";
export type StatusColeta =
  | "pendente"
  | "aguardando"
  | "executando"
  | "concluido"
  | "erro"
  | "cancelado";

export interface Coleta {
  id: string;
  tipo: TipoColeta;
  params: Record<string, unknown>;
  status: StatusColeta;
  progresso: number;
  erro: string | null;
  resultado: {
    etapa?: string;
    pergunta?: PerguntaRetomada;
    moodle?: Record<string, number>;
    academico?: Record<string, number>;
    sheets?: { enviados: number; falhas: number };
  };
  criado_em: string;
  iniciado_em: string | null;
  finalizado_em: string | null;
}

export interface PerguntaRetomada {
  tipo: "retomar";
  processados: number;
  total: number;
  ultimo: string;
  percentual: number;
}

export type NivelLog = "info" | "ok" | "aviso" | "falha" | "erro";

export interface LogColeta {
  id: number;
  job_id: string;
  nivel: NivelLog;
  mensagem: string;
  contexto: string | null;
  criado_em: string;
}

export interface RoboStatus {
  visto_em: string;
  info: {
    maquina?: string;
    ocupado?: boolean;
    job?: string | null;
    arquivos?: Record<string, string[]>;
  };
}

export interface Apelido {
  alias_chave: string;
  alias: string;
  aluno: { nome: string } | null;
}

export interface NomeSemVinculo {
  nome: string;
  registros: number;
  cursos: number;
  email: string | null;
  visto_em: string;
}

export interface Pendente {
  aluno_id: string | null;
  nome: string;
  email: string | null;
  moodle_em: string | null;
  acad_em: string | null;
  motivo: "sem_registro" | "desatualizado" | "sem_vinculo";
}

// ---- Docentes, ofertas e cronograma (migração 20261121100000_cdados_docentes_cronograma) ----

export type Papel = "docente" | "tutor";

export interface Docente {
  id: string;
  nome: string;
  email: string | null;
  papel: Papel;
  ativo: boolean;
}

export interface Oferta {
  turma_id: string;
  disciplina_codigo: string;
  nome_moodle: string | null;
  nome_abreviado: string | null;
  moodle_url: string | null;
  moodle_id_curso: number | null;
  grupo_whatsapp: string | null;
}

export interface OfertaDocente {
  turma_id: string;
  disciplina_codigo: string;
  docente_id: string;
  ordem: number;
}

export interface TurmaCronograma {
  id: string;
  nome: string | null;
  periodo: string;
  numero: number | null;
  cronograma_inicio: string | null;
  cronograma_semanas: number | null;
  /** Turma cujo cronograma esta espelha (ex.: a 8 espelha a 7). */
  cronograma_de: string | null;
}

export interface LinhaCronograma {
  turma_id: string;
  posicao: number;
  disciplina_codigo: string | null;
  titulo: string;
}

export interface EventoCronograma {
  turma_id: string;
  disciplina_codigo: string | null;
  titulo: string | null;
  tipo: string;
  data_inicio: string;
  data_fim: string;
}

export interface DisciplinaCadastro {
  codigo: string;
  nome: string;
  carga_horaria: number | null;
  ordem: number;
  rec_final_url: string | null;
}

/** Data da recuperação FINAL (universal: vale para todas as turmas). */
export interface RecuperacaoFinal {
  id: string;
  data: string;
  descricao: string | null;
}
