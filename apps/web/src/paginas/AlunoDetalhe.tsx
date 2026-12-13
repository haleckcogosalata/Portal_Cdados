import { type ColetaMoodle, type NotaFase, notasMoodlePorFase } from "@cdados/core";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { listar, useCarga } from "../lib/dados";
import {
  fmtData,
  fmtDecorrido,
  fmtMomento,
  fmtNota,
  hojeIso,
  linkWhatsapp,
  periodoJanela,
} from "../lib/formato";
import { notaBaixa } from "../lib/matriz";
import { carregarOrdemCronograma } from "../lib/ordemCronograma";
import { supabase } from "../lib/supabase";
import type {
  AlunoResumo,
  Anotacao,
  DisciplinaResumo,
  Inscricao,
  Janela,
  NotaAcademico,
  TurmaDisciplina,
} from "../lib/tipos";
import { EdicaoAluno } from "./alunos/EdicaoAluno";

interface NotaMoodle {
  id_curso: number;
  nota_0_10: number | null;
  extraido_em: string;
}

interface NotaMoodleGuardada extends NotaMoodle {
  fase: "avaliacao" | "recuperacao";
}

/** Participação do aluno em um curso do Moodle (último acesso medido na coleta). */
interface Participacao {
  id_curso: number;
  ultimo_acesso_seg: number | null;
  ultimo_acesso_raw: string | null;
  extraido_em: string;
}

interface CursoMoodle {
  id_curso: number;
  turma_id: string | null;
  disciplina_codigo: string | null;
  recuperacao: boolean;
}

/** Dia da coleta no fuso local ("AAAA-MM-DD"). */
const diaDe = (ts: string) => new Date(ts).toLocaleDateString("sv-SE");
const coletaDe = (n: NotaMoodle): ColetaMoodle => ({
  nota: n.nota_0_10,
  coleta: diaDe(n.extraido_em),
});

/** Notas guardadas por fase. Antes da migração 20261121140000 a view não existe: segue sem elas. */
async function carregarGuardadas(alunoId: string): Promise<NotaMoodleGuardada[] | null> {
  try {
    return await listar<NotaMoodleGuardada>("cdados_v_moodle_notas_fases", {
      colunas: "id_curso,fase,nota_0_10,extraido_em",
      ordem: ["id_curso", "fase"],
      filtro: (q) => q.eq("aluno_id", alunoId),
    });
  } catch {
    return null;
  }
}

/** Fase da disciplina na turma, pelas datas do cronograma. */
type Fase =
  | "recuperacao"
  | "avaliacao"
  | "andamento"
  | "aguardando_rec"
  | "nao_comecou"
  | "encerrada"
  | "sem_cronograma";

const FASES: Record<Fase, { rotulo: string; prioridade: number }> = {
  recuperacao: { rotulo: "Em recuperação", prioridade: 0 },
  avaliacao: { rotulo: "Em avaliação", prioridade: 1 },
  andamento: { rotulo: "Em andamento", prioridade: 2 },
  aguardando_rec: { rotulo: "Aguardando recuperação", prioridade: 3 },
  nao_comecou: { rotulo: "Não começou", prioridade: 4 },
  encerrada: { rotulo: "Encerrada", prioridade: 5 },
  sem_cronograma: { rotulo: "—", prioridade: 6 },
};

function faseDaDisciplina(j: Janela, hoje: string): Fase {
  if (!j.inicio_disciplina) return "sem_cronograma";
  if (hoje < j.inicio_disciplina) return "nao_comecou";
  if (j.rec_inicio && j.rec_fim && j.rec_inicio <= hoje && hoje <= j.rec_fim) return "recuperacao";
  if (j.av_inicio && j.av_fim && j.av_inicio <= hoje && hoje <= j.av_fim) return "avaliacao";
  if (j.fim_disciplina && hoje > j.fim_disciplina) return "encerrada";
  if (j.av_fim && hoje > j.av_fim) return "aguardando_rec";
  return "andamento";
}

export function AlunoDetalhe() {
  const { alunoId = "" } = useParams();
  const [versao, setVersao] = useState(0);
  const [editando, setEditando] = useState(false);

  const carga = useCarga(`aluno:${alunoId}:${versao}`, async () => {
    const [
      resumo,
      inscricoes,
      notas,
      moodle,
      guardadas,
      disciplinas,
      anotacoes,
      ordem,
      participacoes,
    ] = await Promise.all([
      supabase.from("cdados_v_alunos_resumo").select("*").eq("id", alunoId).maybeSingle(),
      listar<Inscricao>("cdados_inscricoes", {
        ordem: ["turma_id"],
        filtro: (q) => q.eq("aluno_id", alunoId),
      }),
      listar<NotaAcademico>("cdados_academico_notas", {
        ordem: ["id"],
        filtro: (q) => q.eq("aluno_id", alunoId),
      }),
      listar<NotaMoodle>("cdados_moodle_notas", {
        colunas: "id_curso,nota_0_10,extraido_em",
        ordem: ["id_curso", "email"],
        filtro: (q) => q.eq("aluno_id", alunoId),
      }),
      carregarGuardadas(alunoId),
      listar<DisciplinaResumo>("cdados_v_disciplinas_resumo", { ordem: ["codigo"] }),
      listar<Anotacao>("cdados_anotacoes", {
        ordem: ["criado_em", "id"],
        filtro: (q) => q.eq("aluno_id", alunoId),
      }),
      carregarOrdemCronograma(),
      listar<Participacao>("cdados_moodle_participantes", {
        colunas: "id_curso,ultimo_acesso_seg,ultimo_acesso_raw,extraido_em",
        ordem: ["id_curso", "email"],
        filtro: (q) => q.eq("aluno_id", alunoId),
      }),
    ]);
    if (resumo.error) throw new Error(resumo.error.message);
    // Cursos do Moodle em que o aluno tem nota ou é participante.
    const idsNotas = new Set([...moodle, ...(guardadas ?? [])].map((n) => n.id_curso));
    const ids = [...new Set([...idsNotas, ...participacoes.map((p) => p.id_curso)])];
    const todosCursos = ids.length
      ? await listar<CursoMoodle>("cdados_moodle_cursos", {
          colunas: "id_curso,turma_id,disciplina_codigo,recuperacao",
          ordem: ["id_curso"],
          filtro: (q) => q.in("id_curso", ids),
        })
      : [];
    // Cursos regulares em que o aluno tem nota (a recuperação FINAL fica de fora).
    const cursos = todosCursos.filter(
      (c) => idsNotas.has(c.id_curso) && c.turma_id && c.disciplina_codigo && !c.recuperacao,
    );
    // Último acesso por curso (regulares e de recuperação final), ligado à disciplina.
    const cursoPorId = new Map(todosCursos.map((c) => [c.id_curso, c]));
    const acessos = participacoes.flatMap((p) => {
      const c = cursoPorId.get(p.id_curso);
      return c?.disciplina_codigo ? [{ ...p, ...c, disciplina_codigo: c.disciplina_codigo }] : [];
    });
    // Disciplinas das turmas do aluno (e das turmas desses cursos), com as datas do cronograma.
    const turmas = [
      ...new Set([
        ...inscricoes.map((i) => i.turma_id),
        ...cursos.map((c) => c.turma_id as string),
      ]),
    ];
    const ofertas = turmas.length
      ? await listar<TurmaDisciplina>("cdados_v_turma_disciplinas", {
          ordem: ["turma_id", "disciplina_codigo"],
          filtro: (q) => q.in("turma_id", turmas),
        })
      : [];
    return {
      aluno: resumo.data as AlunoResumo | null,
      inscricoes,
      notas,
      moodle,
      guardadas,
      cursos,
      acessos,
      disciplinas,
      ofertas,
      ordem,
      anotacoes: anotacoes.reverse(),
    };
  });

  if (carga.carregando && !carga.dados) return <p>Carregando aluno…</p>;
  if (carga.erro) return <p className="erro">{carga.erro}</p>;
  const d = carga.dados;
  if (!d?.aluno)
    return (
      <p>
        Aluno não encontrado. <Link to="/alunos">Voltar</Link>
      </p>
    );
  const a = d.aluno;
  const zap = linkWhatsapp(a.whatsapp);

  // Uma linha por disciplina: as das turmas do aluno e as que já têm nota (Moodle ou acadêmico).
  const nomes = new Map(d.disciplinas.map((x) => [x.codigo, x]));
  const codigos = new Set<string>([
    ...d.ofertas.map((o) => o.disciplina_codigo),
    ...d.notas.flatMap((n) => (n.disciplina_codigo ? [n.disciplina_codigo] : [])),
    ...d.cursos.map((c) => c.disciplina_codigo as string),
  ]);
  // Na ordem do cronograma da turma mais recente do aluno; as de turmas anteriores vêm depois.
  const posicao = d.ordem.doAluno(d.inscricoes.map((i) => i.turma_id));
  const disciplinas = [...codigos].sort((x, y) => posicao(x) - posicao(y) || x.localeCompare(y));

  // Status: a fase mais "viva" entre as turmas do aluno que têm a disciplina.
  const hoje = hojeIso();
  const ofertas = d.ofertas;
  function statusDe(cod: string, temResultado: boolean): { fase: Fase; detalhe?: string } {
    const opcoes = ofertas
      .filter((o) => o.disciplina_codigo === cod)
      .map((o) => ({ o, fase: faseDaDisciplina(o, hoje) }))
      .sort((x, y) => FASES[x.fase].prioridade - FASES[y.fase].prioridade);
    const melhor = opcoes[0];
    if (!melhor || melhor.fase === "sem_cronograma")
      // Sem cronograma, mas com aprovação/reprovação no acadêmico: a disciplina já terminou.
      return temResultado
        ? { fase: "encerrada" }
        : { fase: "sem_cronograma", detalhe: "Sem cronograma cadastrado" };
    const o = melhor.o;
    return {
      fase: melhor.fase,
      detalhe:
        `Turma ${o.turma_id} · Disciplina: ${periodoJanela(o.inicio_disciplina, o.fim_disciplina)}` +
        ` · Avaliação: ${periodoJanela(o.av_inicio, o.av_fim)}` +
        ` · Recuperação: ${periodoJanela(o.rec_inicio, o.rec_fim)}`,
    };
  }

  // Nota do Moodle de cada curso regular, só depois do fim de cada fase (antes disso é parcial).
  const turmasComCronograma = new Set(
    ofertas.filter((o) => o.inicio_disciplina).map((o) => o.turma_id),
  );
  const notasMoodle = d.cursos.map((c) => {
    const turma = c.turma_id as string;
    const atual = d.moodle.find((n) => n.id_curso === c.id_curso);
    const guardada = (fase: NotaMoodleGuardada["fase"]) => {
      const g = d.guardadas?.find((n) => n.id_curso === c.id_curso && n.fase === fase);
      return g ? coletaDe(g) : undefined;
    };
    const fases = notasMoodlePorFase({
      hoje,
      janela:
        ofertas.find((o) => o.turma_id === turma && o.disciplina_codigo === c.disciplina_codigo) ??
        null,
      turmaComCronograma: turmasComCronograma.has(turma),
      atual: atual ? coletaDe(atual) : null,
      guardadas: { avaliacao: guardada("avaliacao"), recuperacao: guardada("recuperacao") },
    });
    return { id: c.id_curso, turma, disciplina: c.disciplina_codigo as string, ...fases };
  });

  return (
    <>
      <p className="migalha">
        <Link to="/alunos">← Alunos</Link>
      </p>
      <div className="cabecalho">
        <h1>{a.nome}</h1>
        {a.desistente && <span className="selo escuro">Desistente</span>}
        {a.tipo === "Servidor" && <span className="selo">Servidor</span>}
        {!editando && (
          <button type="button" onClick={() => setEditando(true)}>
            Editar
          </button>
        )}
      </div>

      {editando && (
        <EdicaoAluno
          aluno={a}
          inscricoes={d.inscricoes}
          aoSalvar={() => setVersao((v) => v + 1)}
          aoFechar={() => setEditando(false)}
        />
      )}

      <section className="ficha cartao">
        <dl>
          <dt>E-mail</dt>
          <dd>{a.email ?? "—"}</dd>
          <dt>WhatsApp</dt>
          <dd>
            {zap ? (
              <a href={zap} target="_blank" rel="noreferrer">
                {a.whatsapp}
              </a>
            ) : (
              "—"
            )}
          </dd>
          <dt>Cidade</dt>
          <dd>{[a.cidade, a.uf].filter(Boolean).join("/") || "—"}</dd>
          <dt>Formação</dt>
          <dd>{a.formacao ?? "—"}</dd>
          <dt>Turmas</dt>
          <dd>
            {d.inscricoes.length === 0 && "—"}
            {d.inscricoes.map((i) => (
              <Link key={i.turma_id} className="selo" to={`/acompanhamento/${i.turma_id}`}>
                {i.turma_id}
                {i.situacao ? ` · ${i.situacao}` : ""}
              </Link>
            ))}
          </dd>
          <dt>Último acesso</dt>
          <dd>
            {a.ultimo_acesso_seg === null
              ? "—"
              : `${fmtDecorrido(a.ultimo_acesso_seg)} (${a.ultimo_acesso_turma})`}
          </dd>
          <dt>Média acadêmica</dt>
          <dd>
            {fmtNota(a.media_acad) || "—"} · {a.aprovadas} aprovadas · {a.reprovadas} reprovadas ·{" "}
            {a.pendentes} pendentes
          </dd>
        </dl>
      </section>

      <h2>Notas por disciplina</h2>
      <div className="rolagem simples">
        <table className="lista-tabela notas-aluno">
          <thead>
            <tr>
              <th>Disciplina</th>
              <th>Status</th>
              <th title="Tempo desde o último acesso do aluno ao curso da disciplina no Moodle, na data da coleta">
                Último acesso
              </th>
              <th
                className="col-nota"
                title="Nota do Moodle depois do fim da avaliação (antes disso ela é parcial)"
              >
                Moodle · avaliação
              </th>
              <th className="col-nota" title="Nota do Moodle depois do fim da recuperação regular">
                Moodle · recuperação regular
              </th>
              <th className="col-nota">Nota no sistema acadêmico</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {disciplinas.length === 0 && (
              <tr>
                <td colSpan={7}>Nenhuma disciplina encontrada.</td>
              </tr>
            )}
            {disciplinas.map((cod) => {
              const moodle = notasMoodle.filter((m) => m.disciplina === cod);
              // A turma só aparece junto da nota quando a disciplina tem curso em mais de uma turma.
              const variasTurmas = new Set(moodle.map((m) => m.turma)).size > 1;
              const acad = d.notas.filter((n) => n.disciplina_codigo === cod);
              // Cursos regulares primeiro (da turma mais recente), depois o de recuperação final.
              const acessos = d.acessos
                .filter((p) => p.disciplina_codigo === cod)
                .sort(
                  (x, y) =>
                    Number(x.recuperacao) - Number(y.recuperacao) ||
                    (y.turma_id ?? "").localeCompare(x.turma_id ?? ""),
                );
              const acessosRegulares = acessos.filter((p) => !p.recuperacao);
              const variasTurmasAcesso = new Set(acessosRegulares.map((p) => p.turma_id)).size > 1;
              const status = statusDe(
                cod,
                acad.some((n) => n.situacao),
              );
              return (
                <tr key={cod} className={status.fase === "nao_comecou" ? "nao-comecou" : undefined}>
                  <td>
                    <Link to={`/disciplinas/${cod}`}>
                      <strong>{cod}</strong>
                    </Link>{" "}
                    {nomes.get(cod)?.nome}
                  </td>
                  <td>
                    {status.fase === "sem_cronograma" ? (
                      <span className="suave" title={status.detalhe}>
                        —
                      </span>
                    ) : (
                      <span className={`selo fase-${status.fase}`} title={status.detalhe}>
                        {FASES[status.fase].rotulo}
                      </span>
                    )}
                  </td>
                  <td>
                    {acessos.length === 0 && <span className="suave">—</span>}
                    {acessos.map((p) => (
                      <span
                        key={p.id_curso}
                        className={`selo ${p.ultimo_acesso_seg === null ? "suave" : ""}`}
                        title={`Moodle: “${p.ultimo_acesso_raw ?? "Nunca"}” na coleta de ${fmtMomento(p.extraido_em)}`}
                      >
                        {p.recuperacao
                          ? "Rec. final: "
                          : variasTurmasAcesso
                            ? `${p.turma_id}: `
                            : ""}
                        {p.ultimo_acesso_seg === null
                          ? "nunca"
                          : `há ${fmtDecorrido(p.ultimo_acesso_seg)}`}
                      </span>
                    ))}
                  </td>
                  <td className="col-nota">
                    {moodle.length === 0 && <span className="suave">—</span>}
                    {moodle.map((m) => (
                      <NotaDaFase
                        key={m.id}
                        turma={variasTurmas ? m.turma : undefined}
                        nota={m.avaliacao}
                        fase="avaliação"
                      />
                    ))}
                  </td>
                  <td className="col-nota">
                    {moodle.length === 0 && <span className="suave">—</span>}
                    {moodle.map((m) => (
                      <NotaDaFase
                        key={m.id}
                        turma={variasTurmas ? m.turma : undefined}
                        nota={m.recuperacao}
                        fase="recuperação regular"
                      />
                    ))}
                  </td>
                  <td className="col-nota">
                    {acad.length === 0 && <span className="suave">—</span>}
                    {acad.map((n) => (
                      <span
                        key={n.id}
                        className={`selo ${notaBaixa(n.media_final) ? "baixa" : ""}`}
                        title={n.turma_academica ?? undefined}
                      >
                        {n.pendente ? "*" : fmtNota(n.media_final) || "—"}
                      </span>
                    ))}
                  </td>
                  <td>
                    {acad
                      .map((n) => n.situacao)
                      .filter(Boolean)
                      .join(" · ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Anotacoes
        alunoId={alunoId}
        anotacoes={d.anotacoes}
        aoMudar={() => setVersao((v) => v + 1)}
      />
    </>
  );
}

/**
 * Nota do Moodle de uma fase; antes do fim da fase mostra só quando ela vai aparecer.
 * `turma` só é informada quando o aluno tem a disciplina em mais de uma turma.
 */
function NotaDaFase({ turma, nota, fase }: { turma?: string; nota: NotaFase; fase: string }) {
  const prefixo = turma ? `${turma}: ` : "";
  switch (nota.tipo) {
    case "nota":
      return (
        <span
          className={`selo ${notaBaixa(nota.nota) ? "baixa" : ""}`}
          title={
            nota.antiga
              ? `Turma sem cronograma no portal: nota final do Moodle (avaliação e recuperação juntas). Coleta de ${fmtData(nota.coleta)}.`
              : `Coleta do Moodle de ${fmtData(nota.coleta)}`
          }
        >
          {prefixo}
          {nota.nota === null ? "sem nota" : fmtNota(nota.nota)}
        </span>
      );
    case "aguardando_prazo":
      return (
        <span
          className="selo suave"
          title={`A ${fase} termina em ${fmtData(nota.prazo)}. Até lá, a nota do Moodle é parcial.`}
        >
          {prefixo}após {fmtData(nota.prazo)}
        </span>
      );
    case "sem_coleta":
      return (
        <span
          className="selo suave"
          title={`A ${fase} terminou em ${fmtData(nota.prazo)}, mas não há coleta do Moodle feita depois disso${
            fase === "avaliação" ? " (e antes do início da recuperação)" : ""
          }.`}
        >
          {prefixo}sem coleta
        </span>
      );
    case "sem_fase":
      return (
        <span className="suave" title="Sem recuperação regular para esta disciplina">
          —
        </span>
      );
    case "sem_datas":
      return (
        <span
          className="selo suave"
          title="A disciplina não tem datas no cronograma desta turma: não dá para saber se a nota do Moodle é final."
        >
          {prefixo}sem datas
        </span>
      );
  }
}

function Anotacoes({
  alunoId,
  anotacoes,
  aoMudar,
}: {
  alunoId: string;
  anotacoes: Anotacao[];
  aoMudar: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  async function adicionar(evento: FormEvent) {
    evento.preventDefault();
    if (!texto.trim()) return;
    const { error } = await supabase
      .from("cdados_anotacoes")
      .insert({ aluno_id: alunoId, texto: texto.trim() });
    if (error) return setErro(error.message);
    setErro(null);
    setTexto("");
    aoMudar();
  }

  async function remover(id: string) {
    if (!window.confirm("Remover esta anotação?")) return;
    const { error } = await supabase.from("cdados_anotacoes").delete().eq("id", id);
    if (error) return setErro(error.message);
    aoMudar();
  }

  return (
    <>
      <h2>Anotações</h2>
      <form className="anotar" onSubmit={adicionar}>
        <textarea
          rows={2}
          placeholder="Escreva uma anotação sobre o aluno…"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
        />
        <button type="submit" disabled={!texto.trim()}>
          Adicionar
        </button>
      </form>
      {erro && <p className="erro">{erro}</p>}
      <ul className="anotacoes">
        {anotacoes.length === 0 && <li className="vazio">Nenhuma anotação.</li>}
        {anotacoes.map((n) => (
          <li key={n.id}>
            <span>{n.texto}</span>
            <small>{fmtData(n.criado_em.slice(0, 10))}</small>
            <button type="button" className="secundario" onClick={() => remover(n.id)}>
              Remover
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
