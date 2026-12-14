/**
 * Relatórios: área com vários relatórios, cada um no seu endereço (/relatorios/<id>).
 *  - recuperacao-final: reprovados que já podem fazer a recuperação final (RFN) de um prazo e que não
 *    estão inscritos no curso "<disciplina> - Recuperação" do Moodle;
 *  - notas-academico: notas do Moodle sem lançamento (ou zeradas/diferentes) no acadêmico, nas
 *    disciplinas da recuperação final;
 *  - notas-por-etapa: o mesmo, em todas as disciplinas que já passaram do fim da AV, da NP ou da NF.
 * As regras estão em packages/core/src/relatorios.ts (com testes).
 */
import {
  type EntradaRelatorioRfn,
  type PendenciaRfn,
  relatorioRecuperacaoFinal,
} from "@cdados/core";
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { carregarRecuperacoesFinais } from "../lib/cadastros";
import { listar, useCarga } from "../lib/dados";
import { fmtData, fmtMomento, fmtNota, hojeIso } from "../lib/formato";
import { RelatorioNotasAcademico } from "./relatorios/NotasAcademico";
import { SeloRecuperacao } from "./relatorios/SeloRecuperacao";

type Aba = "atual" | "antiga" | "moodle" | "semNota" | "desistentes" | "semCurso";
type Visao = "aluno" | "curso";

interface Dados extends Omit<EntradaRelatorioRfn, "prazo" | "hoje"> {
  /** Data da última coleta dos inscritos nos cursos de recuperação. */
  coletaRecuperacao: string | null;
  /** Data da última consulta ao sistema acadêmico. */
  coletaAcademico: string | null;
}

const maxData = (linhas: { extraido_em?: string | null }[]) =>
  linhas.reduce<string | null>(
    (m, l) => (l.extraido_em && (!m || l.extraido_em > m) ? l.extraido_em : m),
    null,
  );

async function carregarDados(): Promise<Dados> {
  const cursosRecuperacao = await listar<{
    id_curso: number;
    disciplina_codigo: string | null;
  }>("cdados_moodle_cursos", {
    colunas: "id_curso,disciplina_codigo",
    ordem: ["id_curso"],
    filtro: (q) => q.eq("recuperacao", true),
  });
  const ids = cursosRecuperacao.map((c) => c.id_curso);
  const [
    disciplinas,
    academico,
    inscricoes,
    turmas,
    levas,
    participantes,
    notas,
    alunos,
    acessos,
    ofertas,
    cursosMoodle,
    notasMoodle,
  ] = await Promise.all([
    listar<Dados["disciplinas"][number]>("cdados_disciplinas", {
      colunas: "codigo,nome,equivalente_a",
      ordem: ["codigo"],
    }),
    listar<Dados["academico"][number] & { extraido_em: string }>("cdados_academico_notas", {
      colunas: "aluno_id,disciplina_codigo,turma_academica,media_final,situacao,extraido_em,id",
      ordem: ["id"],
    }),
    listar<Dados["inscricoes"][number]>("cdados_inscricoes", {
      colunas: "aluno_id,turma_id,situacao",
      ordem: ["aluno_id", "turma_id"],
    }),
    listar<Dados["turmas"][number]>("cdados_turmas", {
      colunas: "id,nome,periodo,numero,cronograma_inicio",
      ordem: ["id"],
    }),
    listar<Dados["levas"][number]>("cdados_v_recuperacao_final_levas", {
      colunas: "turma_id,disciplina_codigo,data_rfn",
      ordem: ["turma_id", "disciplina_codigo"],
    }),
    listar<Dados["inscritosRecuperacao"][number] & { extraido_em: string }>(
      "cdados_moodle_participantes",
      {
        colunas: "id_curso,aluno_id,email,papel,extraido_em",
        ordem: ["id_curso", "email"],
        filtro: (q) => q.in("id_curso", ids),
      },
    ),
    listar<Dados["inscritosRecuperacao"][number] & { extraido_em: string }>("cdados_moodle_notas", {
      colunas: "id_curso,aluno_id,email,extraido_em",
      ordem: ["id_curso", "email"],
      filtro: (q) => q.in("id_curso", ids),
    }),
    listar<Dados["alunos"][number]>("cdados_alunos", {
      colunas: "id,nome,email",
      ordem: ["id"],
    }),
    listar<Dados["acessos"][number]>("cdados_moodle_participantes", {
      colunas: "aluno_id,ultimo_acesso_seg,extraido_em,id_curso,email",
      ordem: ["id_curso", "email"],
      filtro: (q) => q.not("aluno_id", "is", null).not("ultimo_acesso_seg", "is", null),
    }),
    listar<Dados["ofertas"][number]>("cdados_v_turma_disciplinas", {
      colunas: "turma_id,principal,disciplina_codigo",
      ordem: ["turma_id", "disciplina_codigo"],
    }),
    listar<Dados["cursosMoodle"][number]>("cdados_moodle_cursos", {
      colunas: "id_curso,turma_id,disciplina_codigo,recuperacao",
      ordem: ["id_curso"],
    }),
    listar<Dados["notasMoodle"][number]>("cdados_moodle_notas", {
      colunas: "id_curso,aluno_id,nota_0_10,email",
      ordem: ["id_curso", "email"],
      filtro: (q) => q.not("aluno_id", "is", null),
    }),
  ]);
  return {
    disciplinas,
    academico,
    inscricoes,
    turmas,
    levas,
    cursosRecuperacao,
    inscritosRecuperacao: [...participantes, ...notas],
    alunos,
    acessos,
    ofertas,
    cursosMoodle,
    notasMoodle,
    coletaRecuperacao: maxData([...participantes, ...notas]),
    coletaAcademico: maxData(academico),
  };
}

const RELATORIOS = [
  {
    id: "recuperacao-final",
    titulo: "Recuperação final: inscrições",
    descricao: "Reprovados que já podem fazer a recuperação final e não estão inscritos no Moodle.",
  },
  {
    id: "notas-academico",
    titulo: "Notas não lançadas: recuperação final",
    descricao:
      "Nota no Moodle sem lançamento, zerada ou diferente no acadêmico, nas disciplinas cuja recuperação regular já terminou.",
  },
  {
    id: "notas-por-etapa",
    titulo: "Notas não lançadas: por etapa",
    descricao:
      "O mesmo, em todas as disciplinas, depois do fim da avaliação, da nota parcial ou da nota final (você escolhe).",
  },
] as const;

export function Relatorios() {
  const { relatorio } = useParams();
  const navigate = useNavigate();
  if (!relatorio || !RELATORIOS.some((r) => r.id === relatorio))
    return <Navigate to={`/relatorios/${RELATORIOS[0].id}`} replace />;
  return (
    <>
      <div className="cabecalho">
        <h1>Relatórios</h1>
        <span className="resumo">Cruzamentos para conferência.</span>
      </div>
      <nav className="rel-menu" aria-label="Relatórios">
        {RELATORIOS.map((r) => (
          <button
            key={r.id}
            type="button"
            className={relatorio === r.id ? "ativo" : undefined}
            aria-current={relatorio === r.id ? "page" : undefined}
            onClick={() => navigate(`/relatorios/${r.id}`)}
          >
            <strong>{r.titulo}</strong>
            <span>{r.descricao}</span>
          </button>
        ))}
      </nav>
      {relatorio === "recuperacao-final" ? (
        <RelatorioRecuperacaoFinal />
      ) : (
        <RelatorioNotasAcademico
          key={relatorio}
          modo={relatorio === "notas-por-etapa" ? "etapa" : "rfn"}
        />
      )}
    </>
  );
}

function RelatorioRecuperacaoFinal() {
  const hoje = hojeIso();
  const rfn = useCarga("rfn", carregarRecuperacoesFinais);
  const [versao, setVersao] = useState(0);
  const dados = useCarga("relatorio-rfn", carregarDados, versao);
  const [prazoEscolhido, setPrazoEscolhido] = useState("");
  const [abaEscolhida, setAba] = useState<Aba>("atual");
  const [visao, setVisao] = useState<Visao>("aluno");
  const [ocultarDesistentes, setOcultarDesistentes] = useState(true);
  // Com os desistentes ocultos, o cartão "Sem matrícula ativa" some: volta para "Turmas atuais".
  const aba: Aba = ocultarDesistentes && abaEscolhida === "desistentes" ? "atual" : abaEscolhida;

  const prazos = (rfn.dados ?? []).map((r) => r.data);
  // Padrão: a próxima recuperação final ainda aberta (ou a última, se todas já passaram).
  const prazo = prazoEscolhido || prazos.find((d) => d >= hoje) || prazos[prazos.length - 1] || "";

  const relatorio = useMemo(
    () =>
      dados.dados && prazo ? relatorioRecuperacaoFinal({ ...dados.dados, prazo, hoje }) : null,
    [dados.dados, prazo, hoje],
  );
  const nomeTurma = useMemo(() => {
    const m = new Map((dados.dados?.turmas ?? []).map((t) => [t.id, t.nome?.trim() || t.id]));
    return (id: string) => m.get(id) ?? id;
  }, [dados.dados]);

  const desistentesOcultos = ocultarDesistentes
    ? (relatorio?.pendencias ?? []).filter((x) => x.desistente)
    : [];
  const grupos = useMemo(() => {
    const p = (relatorio?.pendencias ?? []).filter((x) => !ocultarDesistentes || !x.desistente);
    const aInscrever = (x: PendenciaRfn) =>
      !x.semMatriculaAtiva && x.origem === "academico" && !x.aprovadoNoMoodle;
    return {
      atual: p.filter((x) => aInscrever(x) && x.grupo === "atual"),
      antiga: p.filter((x) => aInscrever(x) && x.grupo === "antiga"),
      moodle: p.filter((x) => x.aprovadoNoMoodle),
      semNota: p.filter((x) => x.origem === "moodle" && !x.semMatriculaAtiva),
      desistentes: p.filter((x) => x.semMatriculaAtiva && !x.aprovadoNoMoodle),
    };
  }, [relatorio, ocultarDesistentes]);
  const qtdAlunos = (l: PendenciaRfn[]) => new Set(l.map((x) => x.aluno_id)).size;
  const lista = aba === "semCurso" ? [] : grupos[aba];

  function baixarCsv() {
    const cab = [
      "Aluno",
      "E-mail",
      "Disciplina",
      "Nome da disciplina",
      "Turma(s) da reprovação",
      "Nota da reprovação",
      "Origem da reprovação",
      "Melhor nota no Moodle (curso regular)",
      "Turma da nota no Moodle",
      "Nota na recuperação final (Moodle)",
      "Situação na turma",
      "Reinscrito em",
      "Último acesso ao Moodle (dias)",
    ];
    const campo = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replaceAll('"', '""')}"`;
    const linhas = lista.map((p) =>
      [
        p.aluno,
        p.email,
        p.disciplina,
        p.disciplina_nome,
        p.reprovacoes.map((r) => nomeTurma(r.turma_id)).join(" / "),
        p.reprovacoes.map((r) => fmtNota(r.media)).join(" / "),
        p.origem === "academico" ? "Acadêmico" : "Moodle (sem nota no acadêmico)",
        fmtNota(p.moodle?.nota ?? null),
        p.moodle ? nomeTurma(p.moodle.turma_id) : "",
        fmtNota(p.moodleRecuperacao),
        p.situacao ?? "Ativo",
        p.reinscritoEm.map(nomeTurma).join(" / "),
        p.ultimoAcessoDias,
      ]
        .map(campo)
        .join(";"),
    );
    const blob = new Blob([`﻿${[cab.map(campo).join(";"), ...linhas].join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `rfn_${prazo}_${aba}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const diasDesde = (iso: string | null) =>
    iso
      ? Math.max(0, Math.round((Date.parse(hoje) - Date.parse(iso.slice(0, 10))) / 86_400_000))
      : null;
  const idadeRec = diasDesde(dados.dados?.coletaRecuperacao ?? null);

  return (
    <section className="rel">
      <div className="cabecalho">
        <h2>Recuperação final: reprovados que ainda não foram inscritos</h2>
        {prazos.length > 0 && (
          <label className="opcao">
            Prazo da recuperação final
            <select value={prazo} onChange={(e) => setPrazoEscolhido(e.target.value)}>
              {prazos.map((d) => (
                <option key={d} value={d}>
                  até {fmtData(d)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label
          className="opcao"
          title="Desistente, cancelado ou trancado na turma em que reprovou, ou sem matrícula ativa em nenhuma turma"
        >
          <input
            type="checkbox"
            checked={ocultarDesistentes}
            onChange={(e) => setOcultarDesistentes(e.target.checked)}
          />
          Não considerar desistentes
        </label>
        <button
          type="button"
          className="secundario"
          onClick={() => setVersao((v) => v + 1)}
          disabled={dados.carregando}
        >
          {dados.carregando ? "Carregando…" : "Recalcular"}
        </button>
      </div>
      <p className="resumo">
        Alunos com reprovação no sistema acadêmico, sem aprovação posterior na disciplina (ou em uma
        equivalente), cuja recuperação regular já terminou antes do prazo, e que não aparecem no
        curso “&lt;disciplina&gt; - Recuperação” do Moodle. Nas turmas antigas, sem cronograma no
        portal, a disciplina já terminou e também conta. As notas do Moodle entram como conferência:
        quem tem 7 ou mais no Moodle vai para “Aprovados no Moodle” (falta lançar no acadêmico), e
        quem está sem nota no acadêmico mas tem menos de 7 no Moodle aparece em “Sem nota no
        acadêmico”.
      </p>

      {rfn.dados && prazos.length === 0 && (
        <p className="aviso-robo">
          Nenhuma recuperação final cadastrada. Cadastre o prazo em{" "}
          <Link to="/cronograma">Cronograma → Recuperações finais</Link>.
        </p>
      )}
      {dados.erro && <p className="erro">{dados.erro}</p>}
      {dados.carregando && !dados.dados && <p>Cruzando notas do acadêmico, turmas e Moodle…</p>}

      {dados.dados && (
        <div className={`aviso-robo ${idadeRec !== null && idadeRec > 7 ? "rel-alerta" : ""}`}>
          <strong>Atualidade dos dados:</strong> inscritos nos cursos de recuperação vêm da coleta
          do Moodle de {fmtMomento(dados.dados.coletaRecuperacao)}
          {idadeRec !== null && ` (há ${idadeRec} dias)`}; notas do acadêmico de até{" "}
          {fmtMomento(dados.dados.coletaAcademico)}.{" "}
          {idadeRec !== null && idadeRec > 7 && (
            <>
              Quem foi inscrito depois disso aparece aqui como pendente.{" "}
              <Link to="/coleta">Faça uma coleta do Moodle</Link> com “Incluir cursos de
              recuperação” antes de inscrever alguém.
            </>
          )}
        </div>
      )}

      {relatorio && (
        <>
          <div className="rel-cartoes">
            <Cartao
              ativo={aba === "atual"}
              aoClicar={() => setAba("atual")}
              valor={qtdAlunos(grupos.atual)}
              titulo="Turmas atuais"
              detalhe={`${grupos.atual.length} inscrição(ões) a fazer · 2025-1 em diante`}
              destaque
            />
            <Cartao
              ativo={aba === "antiga"}
              aoClicar={() => setAba("antiga")}
              valor={qtdAlunos(grupos.antiga)}
              titulo="Turmas antigas (conferir)"
              detalhe={`${grupos.antiga.length} inscrição(ões) · turmas sem cronograma no portal`}
            />
            <Cartao
              ativo={aba === "moodle"}
              aoClicar={() => setAba("moodle")}
              valor={qtdAlunos(grupos.moodle)}
              titulo="Aprovados no Moodle"
              detalhe={`${grupos.moodle.length} · reprovados no acadêmico com 7 ou mais no Moodle: confirmar lançamento`}
            />
            <Cartao
              ativo={aba === "semNota"}
              aoClicar={() => setAba("semNota")}
              valor={qtdAlunos(grupos.semNota)}
              titulo="Sem nota no acadêmico"
              detalhe={`${grupos.semNota.length} · abaixo de 7 no Moodle, sem lançamento no acadêmico`}
            />
            {!ocultarDesistentes && (
              <Cartao
                ativo={aba === "desistentes"}
                aoClicar={() => setAba("desistentes")}
                valor={qtdAlunos(grupos.desistentes)}
                titulo="Sem matrícula ativa"
                detalhe={`${grupos.desistentes.length} · desistentes, cancelados ou trancados em todas as turmas`}
              />
            )}
            <Cartao
              ativo={aba === "semCurso"}
              aoClicar={() => setAba("semCurso")}
              valor={relatorio.semCurso.length}
              titulo="Disciplinas sem recuperação"
              detalhe={`${relatorio.semCurso.reduce((n, s) => n + s.reprovacoes, 0)} reprovação(ões) no currículo antigo`}
            />
          </div>
          <p className="resumo">
            Já inscritos corretamente: <strong>{relatorio.jaInscritos}</strong> · reprovações em
            disciplinas cuja recuperação regular ainda não terminou (próximas levas):{" "}
            <strong>{relatorio.aguardandoRec}</strong>.
            {desistentesOcultos.length > 0 && (
              <>
                {" "}
                Desistentes fora da lista: <strong>{qtdAlunos(desistentesOcultos)}</strong> aluno(s)
                ({desistentesOcultos.length} disciplina(s)).
              </>
            )}
          </p>

          {aba === "semCurso" ? (
            <SemCurso itens={relatorio.semCurso} />
          ) : (
            <>
              <div className="barra">
                <div className="segmentos" role="tablist" aria-label="Agrupar">
                  {(
                    [
                      ["aluno", "Por aluno"],
                      ["curso", "Por curso de recuperação"],
                    ] as [Visao, string][]
                  ).map(([v, r]) => (
                    <button
                      key={v}
                      type="button"
                      role="tab"
                      aria-selected={visao === v}
                      className={visao === v ? "ativo" : undefined}
                      onClick={() => setVisao(v)}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="secundario"
                  onClick={baixarCsv}
                  disabled={lista.length === 0}
                >
                  Baixar CSV
                </button>
                {aba === "antiga" && (
                  <span className="resumo">
                    Alunos de turmas anteriores ao currículo atual: confira se ainda estão no curso
                    (veja o último acesso) antes de inscrever.
                  </span>
                )}
                {aba === "moodle" && (
                  <span className="resumo">
                    Reprovados no acadêmico, mas com 7 ou mais no Moodle: provavelmente o professor
                    ainda não lançou a nota. Confirme com ele antes de inscrever na recuperação.
                  </span>
                )}
                {aba === "semNota" && (
                  <span className="resumo">
                    Sem resultado no acadêmico e com nota abaixo de 7 no Moodle numa turma cuja
                    recuperação regular já terminou: provável reprovação. Confirme com o professor.
                  </span>
                )}
              </div>
              {lista.length === 0 ? (
                <div className="cartao">Nenhum aluno nesta lista. 🎉</div>
              ) : visao === "aluno" ? (
                <PorAluno itens={lista} nomeTurma={nomeTurma} />
              ) : (
                <PorCurso itens={lista} nomeTurma={nomeTurma} />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function Cartao({
  valor,
  titulo,
  detalhe,
  ativo,
  destaque,
  aoClicar,
}: {
  valor: number;
  titulo: string;
  detalhe: string;
  ativo: boolean;
  destaque?: boolean;
  aoClicar: () => void;
}) {
  return (
    <button
      type="button"
      className={`rel-cartao ${ativo ? "ativo" : ""} ${destaque ? "destaque" : ""}`}
      onClick={aoClicar}
      aria-pressed={ativo}
    >
      <span className="rel-valor">{valor}</span>
      <span className="rel-titulo">{titulo}</span>
      <span className="rel-detalhe">{detalhe}</span>
    </button>
  );
}

function tituloChip(x: PendenciaRfn, nomeTurma: (id: string) => string): string {
  const partes = [x.disciplina_nome];
  if (x.origem === "academico") {
    partes.push(
      `acadêmico: ${x.reprovacoes.map((r) => `${fmtNota(r.media)} (${nomeTurma(r.turma_id)})`).join(", ")}`,
    );
    if (x.reprovacoes.some((r) => r.codigo !== x.disciplina))
      partes.push(`reprovou em ${x.reprovacoes.map((r) => r.codigo).join(", ")} (equivalente)`);
  } else {
    partes.push("sem resultado no acadêmico");
  }
  partes.push(
    x.moodle
      ? `melhor nota no Moodle: ${fmtNota(x.moodle.nota)} (${nomeTurma(x.moodle.turma_id)})`
      : "sem nota no Moodle",
  );
  if (x.moodleRecuperacao != null)
    partes.push(`recuperação final no Moodle: ${fmtNota(x.moodleRecuperacao)}`);
  return partes.join(" · ");
}

function fmtAcesso(d: number | null): string {
  if (d === null) return "sem registro";
  if (d === 0) return "hoje";
  return d === 1 ? "há 1 dia" : `há ${d} dias`;
}

function PorAluno({
  itens,
  nomeTurma,
}: {
  itens: PendenciaRfn[];
  nomeTurma: (id: string) => string;
}) {
  const porAluno = useMemo(() => {
    const m = new Map<string, PendenciaRfn[]>();
    for (const p of itens) m.set(p.aluno_id, [...(m.get(p.aluno_id) ?? []), p]);
    return [...m.values()];
  }, [itens]);

  return (
    <div className="rolagem simples">
      <table className="lista-tabela rel-tabela">
        <thead>
          <tr>
            <th>Aluno</th>
            <th>Reprovou em</th>
            <th>Inscrever na recuperação de</th>
            <th>Reinscrito depois em</th>
            <th>Último acesso ao Moodle</th>
          </tr>
        </thead>
        <tbody>
          {porAluno.map((ps) => {
            const p = ps[0] as PendenciaRfn;
            const turmas = [...new Set(ps.flatMap((x) => x.reprovacoes.map((r) => r.turma_id)))];
            const reins = [...new Set(ps.flatMap((x) => x.reinscritoEm))];
            return (
              <tr key={p.aluno_id}>
                <td>
                  <Link to={`/alunos/${p.aluno_id}`}>{p.aluno}</Link>
                  <small className="rel-email">{p.email ?? "sem e-mail"}</small>
                  {p.situacao && <span className="selo">{p.situacao}</span>}
                </td>
                <td>{turmas.map(nomeTurma).join(", ")}</td>
                <td>
                  <span className="rel-chips">
                    {ps.map((x) => (
                      <span
                        key={x.disciplina}
                        className="rel-chip"
                        title={tituloChip(x, nomeTurma)}
                      >
                        {x.disciplina}
                        <small>
                          {x.origem === "academico"
                            ? `Acad. ${x.reprovacoes.map((r) => fmtNota(r.media)).join("/")}`
                            : "Acad. —"}
                          {" · "}
                          <span
                            className={
                              x.moodle?.nota != null && x.moodle.nota >= 7
                                ? "rel-moodle-ok"
                                : undefined
                            }
                          >
                            Moodle {fmtNota(x.moodle?.nota ?? null)}
                          </span>
                          {x.moodleRecuperacao != null && (
                            <>
                              {" · "}
                              {fmtNota(x.moodleRecuperacao)} <SeloRecuperacao />
                            </>
                          )}
                        </small>
                      </span>
                    ))}
                  </span>
                </td>
                <td>{reins.length ? reins.map(nomeTurma).join(", ") : "—"}</td>
                <td
                  className={
                    p.ultimoAcessoDias !== null && p.ultimoAcessoDias <= 30 ? "rel-recente" : ""
                  }
                >
                  {fmtAcesso(p.ultimoAcessoDias)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PorCurso({
  itens,
  nomeTurma,
}: {
  itens: PendenciaRfn[];
  nomeTurma: (id: string) => string;
}) {
  const porCurso = useMemo(() => {
    const m = new Map<string, PendenciaRfn[]>();
    for (const p of itens) m.set(p.disciplina, [...(m.get(p.disciplina) ?? []), p]);
    return [...m.values()].sort((a, b) => b.length - a.length);
  }, [itens]);
  const [copiado, setCopiado] = useState<string | null>(null);

  async function copiarEmails(disciplina: string, ps: PendenciaRfn[]) {
    await navigator.clipboard.writeText(
      ps
        .map((p) => p.email)
        .filter(Boolean)
        .join("\n"),
    );
    setCopiado(disciplina);
    setTimeout(() => setCopiado(null), 2000);
  }

  return (
    <div className="rel-cursos">
      {porCurso.map((ps) => {
        const p = ps[0] as PendenciaRfn;
        return (
          <article key={p.disciplina} className="cartao rel-curso">
            <header>
              <h3>
                {p.disciplina} · {p.disciplina_nome} - Recuperação
                <span className="resumo"> · {ps.length} aluno(s)</span>
              </h3>
              <div className="barra">
                {p.id_curso_recuperacao && (
                  <a
                    className="botao-link secundario"
                    href={`https://moodle.utfpr.edu.br/user/index.php?id=${p.id_curso_recuperacao}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Participantes no Moodle ↗
                  </a>
                )}
                <button
                  type="button"
                  className="secundario"
                  onClick={() => copiarEmails(p.disciplina, ps)}
                >
                  {copiado === p.disciplina ? "✓ E-mails copiados" : "Copiar e-mails"}
                </button>
              </div>
            </header>
            <ul>
              {ps.map((x) => (
                <li key={x.aluno_id}>
                  <Link to={`/alunos/${x.aluno_id}`}>{x.aluno}</Link>
                  <span className="resumo">
                    {x.email ?? "sem e-mail"} ·{" "}
                    {x.reprovacoes.map((r) => nomeTurma(r.turma_id)).join(", ")} · acadêmico{" "}
                    {x.origem === "academico"
                      ? x.reprovacoes.map((r) => fmtNota(r.media)).join("/")
                      : "—"}{" "}
                    · Moodle {fmtNota(x.moodle?.nota ?? null)}
                    {x.moodleRecuperacao != null && (
                      <>
                        {" · "}
                        {fmtNota(x.moodleRecuperacao)} <SeloRecuperacao />
                      </>
                    )}
                    {x.situacao ? ` · ${x.situacao}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </article>
        );
      })}
    </div>
  );
}

function SemCurso({ itens }: { itens: { codigo: string; nome: string; reprovacoes: number }[] }) {
  return (
    <>
      <p className="resumo">
        Reprovações em disciplinas do currículo antigo que não têm curso de recuperação e não estão
        ligadas a uma disciplina atual. Se alguma delas corresponde a uma disciplina atual, cadastre
        a equivalência em <Link to="/disciplinas">Disciplinas</Link> (campo “Equivalente a”) e o
        aluno passa a aparecer na recuperação da disciplina atual.
      </p>
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Código</th>
              <th>Disciplina</th>
              <th className="num">Reprovações</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((s) => (
              <tr key={s.codigo}>
                <td>
                  <Link to={`/disciplinas/${s.codigo}`}>
                    <strong>{s.codigo}</strong>
                  </Link>
                </td>
                <td>{s.nome}</td>
                <td className="num">{s.reprovacoes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
