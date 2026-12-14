/**
 * Relatórios de notas que existem no Moodle mas não foram lançadas (ou estão zeradas ou diferentes)
 * no sistema acadêmico, que é onde vale a nota final. Dois modos, com a mesma tela:
 *  - "rfn": só as disciplinas que entram na recuperação final do prazo escolhido (REC terminada);
 *  - "etapa": todas as disciplinas que já passaram da etapa escolhida (AV, NP ou NF).
 * Regras em packages/core/src/relatorios.ts (linhasDivergencia* e relatorioDivergencias).
 */
import {
  type DatasEtapas,
  type Divergencia,
  dataDoMarco,
  etapasDasDisciplinas,
  linhasDivergenciaMarco,
  linhasDivergenciaRfn,
  MARCOS_NOTA,
  type MarcoNota,
  prazoLancamentoAberto,
  relatorioDivergencias,
  TIPOS_DIVERGENCIA,
  type TipoDivergencia,
} from "@cdados/core";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { carregarEquipe, carregarRecuperacoesFinais } from "../../lib/cadastros";
import { listar, useCarga } from "../../lib/dados";
import { fmtData, fmtNota, hojeIso } from "../../lib/formato";
import { SeloNotaRecuperacao } from "./SeloRecuperacao";

function semAcento(t: string): string {
  return t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

type Visao = "aluno" | "disciplina";

/** Comparação entre a nota do Moodle e a lançada no acadêmico (as não lançadas só em "todas"). */
const COMPARACOES = [
  { id: "todas", rotulo: "Todas", passa: () => true },
  {
    id: "maior",
    rotulo: "Moodle maior que o acadêmico",
    passa: (d: Divergencia) => (d.diferenca ?? 0) > 0,
  },
  {
    id: "reprovado",
    rotulo: "Aprovado no Moodle, reprovado no acadêmico",
    passa: (d: Divergencia) => d.reprovadoComNotaNoMoodle,
  },
] as const;
const AVISO_REPROVADO =
  "Com a nota do Moodle (7 ou mais) estaria aprovado, mas foi lançado abaixo de 7 no acadêmico";
type Comparacao = (typeof COMPARACOES)[number]["id"];
const TOLERANCIAS = [0.1, 0.5, 1] as const;

type Base = Omit<Parameters<typeof linhasDivergenciaRfn>[0], "prazo" | "incluirAntigas">;

/**
 * Tabelas necessárias (sem a matriz por turma: montar todas as turmas de uma vez estourava o tempo
 * limite do banco). O cruzamento é feito no navegador, só nas disciplinas da recuperação final.
 */
async function carregarBase(): Promise<Base> {
  const [disciplinas, academico, inscricoes, turmas, levas, cursosMoodle, notasMoodle, alunos] =
    await Promise.all([
      listar<Base["disciplinas"][number]>("cdados_disciplinas", {
        colunas: "codigo,nome,equivalente_a",
        ordem: ["codigo"],
      }),
      listar<Base["academico"][number]>("cdados_academico_notas", {
        colunas: "aluno_id,disciplina_codigo,turma_academica,media_final,situacao,id",
        ordem: ["id"],
        filtro: (q) => q.not("media_final", "is", null),
      }),
      listar<Base["inscricoes"][number]>("cdados_inscricoes", {
        colunas: "aluno_id,turma_id,situacao",
        ordem: ["aluno_id", "turma_id"],
      }),
      listar<Base["turmas"][number]>("cdados_turmas", {
        colunas: "id,nome,periodo,numero,cronograma_inicio",
        ordem: ["id"],
      }),
      listar<Base["levas"][number]>("cdados_v_recuperacao_final_levas", {
        colunas: "turma_id,disciplina_codigo,rec_fim,data_rfn",
        ordem: ["turma_id", "disciplina_codigo"],
      }),
      listar<Base["cursosMoodle"][number]>("cdados_moodle_cursos", {
        colunas: "id_curso,turma_id,disciplina_codigo,recuperacao",
        ordem: ["id_curso"],
      }),
      // Inclui as linhas sem nota: é por elas que se sabe a turma de quem só tem nota na recuperação.
      listar<Base["notasMoodle"][number]>("cdados_moodle_notas", {
        colunas: "id_curso,aluno_id,nota_0_10,email",
        ordem: ["id_curso", "email"],
        filtro: (q) => q.not("aluno_id", "is", null),
      }),
      listar<Base["alunos"][number]>("cdados_alunos", { colunas: "id,nome,email", ordem: ["id"] }),
    ]);
  return { disciplinas, academico, inscricoes, turmas, levas, cursosMoodle, notasMoodle, alunos };
}

type EventoEtapa = Parameters<typeof etapasDasDisciplinas>[0][number];

function carregarEtapas(): Promise<EventoEtapa[]> {
  return listar<EventoEtapa>("cdados_cronograma_eventos", {
    colunas: "id,turma_id,disciplina_codigo,tipo,data_fim",
    ordem: ["id"],
    filtro: (q) => q.in("tipo", ["AV", "NP", "REC", "NF"]).not("disciplina_codigo", "is", null),
  });
}

const NOME_ETAPA = {
  AV: "avaliação",
  NP: "nota parcial",
  REC: "recuperação regular",
  NF: "nota final",
} as const;

/** O que mostrar sobre as etapas de uma disciplina numa turma (só no modo "etapa"). */
interface InfoEtapa {
  /** "Avaliação até 11/12/2026 · Nota parcial até 08/01/2027…" */
  resumo: string;
  /** Aviso de que a etapa escolhida não está no cronograma e qual foi usada. */
  substituta: string | null;
  /** Prazo de lançamento ainda aberto: "nota parcial até 08/01/2027". */
  noPrazo: string | null;
}

function infoEtapa(datas: DatasEtapas, marco: MarcoNota, hoje: string): InfoEtapa {
  const usada = dataDoMarco(marco, datas);
  const aberto = prazoLancamentoAberto(datas, hoje);
  return {
    resumo: (["AV", "NP", "REC", "NF"] as const)
      .filter((e) => datas[e])
      .map((e) => `${e} até ${fmtData(datas[e])}`)
      .join(" · "),
    substituta:
      usada && usada.etapa !== marco
        ? `Sem ${NOME_ETAPA[marco]} (${marco}) no cronograma: foi usado o fim da ${NOME_ETAPA[usada.etapa]} (${usada.etapa}).`
        : null,
    noPrazo: aberto ? `${NOME_ETAPA[aberto.etapa]} até ${fmtData(aberto.data)}` : null,
  };
}

type InfoDe = (d: Pick<Divergencia, "turma_id" | "disciplina_codigo">) => InfoEtapa | null;

const ROTULO = new Map(TIPOS_DIVERGENCIA.map((t) => [t.tipo, t.rotulo]));

function fmtAcad(d: Divergencia): string {
  if (d.acad === null) return "não lançada";
  return fmtNota(d.acad);
}

export function RelatorioNotasAcademico({ modo }: { modo: "rfn" | "etapa" }) {
  const porEtapa = modo === "etapa";
  const hoje = hojeIso();
  const [versao, setVersao] = useState(0);
  const dados = useCarga("relatorio-notas-academico", carregarBase, versao);
  const equipe = useCarga("equipe", carregarEquipe);
  const rfn = useCarga("rfn", carregarRecuperacoesFinais);
  const eventos = useCarga("cronograma-etapas-nota", carregarEtapas, versao);
  const [marco, setMarco] = useState<MarcoNota>("AV");
  const [prazoEscolhido, setPrazoEscolhido] = useState("");
  const [incluirAntigas, setIncluirAntigas] = useState(false);
  const [tolerancia, setTolerancia] = useState(0.5);
  const [incluirDesistentes, setIncluirDesistentes] = useState(false);
  const [soAprovados, setSoAprovados] = useState(false);
  const [soRecFinal, setSoRecFinal] = useState(false);
  const [turma, setTurma] = useState("");
  const [busca, setBusca] = useState("");
  const [comparacao, setComparacao] = useState<Comparacao>("todas");
  const [tipos, setTipos] = useState<Set<TipoDivergencia>>(
    () => new Set(TIPOS_DIVERGENCIA.map((t) => t.tipo)),
  );
  const [visao, setVisao] = useState<Visao>("disciplina");

  const prazos = (rfn.dados ?? []).map((r) => r.data);
  // Padrão: a próxima recuperação final ainda aberta (ou a última, se todas já passaram).
  const prazo = prazoEscolhido || prazos.find((d) => d >= hoje) || prazos[prazos.length - 1] || "";

  const nomeTurma = useMemo(() => {
    const m = new Map((dados.dados?.turmas ?? []).map((t) => [t.id, t.nome?.trim() || t.id]));
    return (id: string) => m.get(id) ?? id;
  }, [dados.dados]);

  const etapas = useMemo(
    () => (eventos.dados ? etapasDasDisciplinas(eventos.dados) : null),
    [eventos.dados],
  );
  const linhas = useMemo(() => {
    if (!dados.dados) return [];
    if (porEtapa)
      return etapas
        ? linhasDivergenciaMarco({ ...dados.dados, marco, etapas, incluirAntigas })
        : [];
    return prazo ? linhasDivergenciaRfn({ ...dados.dados, prazo, incluirAntigas }) : [];
  }, [dados.dados, porEtapa, etapas, marco, prazo, incluirAntigas]);
  /** Disciplinas com curso no Moodle mas sem nenhuma etapa no cronograma: não dá para avaliá-las. */
  const semEtapas = useMemo(() => {
    if (!porEtapa || !dados.dados || !etapas) return [];
    const comCronograma = new Set(
      dados.dados.turmas.filter((t) => t.cronograma_inicio).map((t) => t.id),
    );
    return [
      ...new Set(
        dados.dados.cursosMoodle
          .filter(
            (c) =>
              !c.recuperacao &&
              c.disciplina_codigo &&
              c.turma_id &&
              comCronograma.has(c.turma_id) &&
              !etapas.has(`${c.turma_id}|${c.disciplina_codigo}`),
          )
          .map((c) => `${c.disciplina_codigo} (${nomeTurma(c.turma_id ?? "")})`),
      ),
    ].sort();
  }, [porEtapa, dados.dados, etapas, nomeTurma]);
  const info: InfoDe = (d) => {
    const datas = porEtapa && etapas?.get(`${d.turma_id}|${d.disciplina_codigo}`);
    return datas ? infoEtapa(datas, marco, hoje) : null;
  };
  const todosDaTurma = useMemo(
    () =>
      relatorioDivergencias(linhas, { hoje, tolerancia, incluirDesistentes }).filter(
        (d) =>
          (!soAprovados || (d.moodle ?? 0) >= 7) &&
          (!soRecFinal || d.moodle_recuperacao_final !== null),
      ),
    [linhas, hoje, tolerancia, incluirDesistentes, soAprovados, soRecFinal],
  );
  const turmasComCasos = [...new Set(todosDaTurma.map((d) => d.turma_id))].sort((a, b) =>
    nomeTurma(a).localeCompare(nomeTurma(b)),
  );
  // Busca por aluno ou disciplina (código ou nome), em qualquer ordem: "matheus plnc2" acha os dois.
  const termos = semAcento(busca).split(/\s+/).filter(Boolean);
  const encontrados = todosDaTurma.filter((d) => {
    if (turma && d.turma_id !== turma) return false;
    const texto = semAcento(`${d.aluno_nome} ${d.disciplina_codigo} ${d.disciplina_nome}`);
    return termos.every((t) => texto.includes(t));
  });
  const passa = COMPARACOES.find((c) => c.id === comparacao)?.passa ?? (() => true);
  const todos = encontrados.filter(passa);
  const lista = todos.filter((d) => tipos.has(d.tipo));

  /** Docentes de cada disciplina em cada turma. */
  const docentes = useMemo(() => {
    const m = new Map<string, string[]>();
    const e = equipe.dados;
    if (!e) return m;
    const pessoas = new Map(e.docentes.map((d) => [d.id, d]));
    for (const v of [...e.vinculos].sort((a, b) => a.ordem - b.ordem)) {
      const p = pessoas.get(v.docente_id);
      if (p?.papel !== "docente") continue;
      const k = `${v.turma_id}|${v.disciplina_codigo}`;
      m.set(k, [...(m.get(k) ?? []), p.nome]);
    }
    return m;
  }, [equipe.dados]);

  function alternar(t: TipoDivergencia) {
    setTipos((atual) => {
      const novo = new Set(atual);
      if (novo.has(t)) novo.delete(t);
      else novo.add(t);
      return novo;
    });
  }

  function baixarCsv() {
    const cab = [
      "Aluno",
      "Turma",
      "Disciplina",
      "Nome da disciplina",
      "Docentes",
      "Nota no Moodle",
      "Origem da nota no Moodle",
      "Nota no curso normal",
      "Nota na recuperação final",
      "Nota no acadêmico",
      "Situação no acadêmico",
      "Diferença (Moodle - acadêmico)",
      "Tipo",
      "Aprovado no Moodle e reprovado no acadêmico",
      "Situação do aluno na turma",
      ...(porEtapa ? ["Etapas no cronograma", "Prazo de lançamento em aberto"] : []),
    ];
    const campo = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replaceAll('"', '""')}"`;
    const linhas = lista.map((d) =>
      [
        d.aluno_nome,
        nomeTurma(d.turma_id),
        d.disciplina_codigo,
        d.disciplina_nome,
        (docentes.get(`${d.turma_id}|${d.disciplina_codigo}`) ?? []).join(", "),
        fmtNota(d.moodle),
        d.da_recuperacao_final ? "Recuperação final" : "Curso normal",
        fmtNota(d.moodle_normal),
        fmtNota(d.moodle_recuperacao_final),
        fmtAcad(d),
        d.acad_situacao,
        d.diferenca === null ? "" : fmtNota(d.diferenca),
        ROTULO.get(d.tipo),
        d.reprovadoComNotaNoMoodle ? "Sim" : "",
        d.situacao ?? "Ativo",
        ...(porEtapa ? [info(d)?.resumo, info(d)?.noPrazo] : []),
      ]
        .map(campo)
        .join(";"),
    );
    const blob = new Blob([`﻿${[cab.map(campo).join(";"), ...linhas].join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `notas_nao_lancadas_${porEtapa ? `apos_${marco}_` : ""}${hoje}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const alunos = new Set(lista.map((d) => d.aluno_id)).size;
  const grupos = new Set(lista.map((d) => `${d.turma_id}|${d.disciplina_codigo}`)).size;
  const erro = dados.erro ?? (porEtapa ? eventos.erro : null);
  const pronto = !!dados.dados && (!porEtapa || !!etapas);

  return (
    <section className="rel">
      <div className="cabecalho">
        <h2>
          {porEtapa
            ? "Notas não lançadas por etapa do cronograma"
            : "Notas do Moodle sem lançamento no acadêmico"}
        </h2>
        {!porEtapa && prazos.length > 0 && (
          <label className="opcao">
            Disciplinas da recuperação final com prazo
            <select value={prazo} onChange={(e) => setPrazoEscolhido(e.target.value)}>
              {prazos.map((d) => (
                <option key={d} value={d}>
                  até {fmtData(d)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="secundario"
          onClick={() => setVersao((v) => v + 1)}
          disabled={dados.carregando}
        >
          {dados.carregando ? "Carregando…" : "Recalcular"}
        </button>
      </div>
      {porEtapa ? (
        <>
          <p className="resumo">
            Alunos com nota no Moodle cujo sistema acadêmico está sem lançamento, zerado ou com nota
            diferente, em todas as disciplinas que já passaram da etapa escolhida abaixo. Quando a
            disciplina não tem essa etapa no cronograma, vale a mais próxima (normalmente o fim da
            recuperação regular), e isso aparece no cartão dela. Se o aluno foi melhor na
            recuperação final, vale a nota dela, marcada com “rec. final”.
          </p>
          <div className="barra">
            <div className="segmentos" role="tablist" aria-label="Etapa do cronograma">
              {MARCOS_NOTA.map((m) => (
                <button
                  key={m.marco}
                  type="button"
                  role="tab"
                  aria-selected={marco === m.marco}
                  className={marco === m.marco ? "ativo" : undefined}
                  title={m.descricao}
                  onClick={() => setMarco(m.marco)}
                >
                  {m.rotulo}
                </button>
              ))}
            </div>
            <span className="resumo">{MARCOS_NOTA.find((m) => m.marco === marco)?.descricao}</span>
          </div>
        </>
      ) : (
        <p className="resumo">
          Alunos e disciplinas em que há nota no Moodle, mas o sistema acadêmico (onde vale a nota
          final) está sem lançamento, zerado ou com nota diferente. Foco: as disciplinas que entram
          na recuperação final do prazo escolhido, ou seja, em que a recuperação regular já
          terminou. É nelas que uma nota não lançada pode levar alguém a ser inscrito na recuperação
          final sem precisar. A nota do acadêmico considera também as disciplinas equivalentes. Se o
          aluno foi melhor na recuperação final, vale a nota dela, marcada com “rec. final”.
        </p>
      )}
      {!porEtapa && rfn.dados && prazos.length === 0 && (
        <p className="aviso-robo">
          Nenhuma recuperação final cadastrada. Cadastre o prazo em{" "}
          <Link to="/cronograma">Cronograma → Recuperações finais</Link>.
        </p>
      )}
      {semEtapas.length > 0 && (
        <p className="aviso-robo">
          Fora do relatório por não ter etapas no cronograma: {semEtapas.join(", ")}. Preencha em{" "}
          <Link to="/cronograma">Cronograma</Link>.
        </p>
      )}
      {erro && <p className="erro">{erro}</p>}
      {!erro && !pronto && <p>Cruzando as notas do Moodle e do acadêmico…</p>}

      {pronto && (
        <>
          <div className="com-filtros">
            {TIPOS_DIVERGENCIA.map((t) => (
              <button
                key={t.tipo}
                type="button"
                aria-pressed={tipos.has(t.tipo)}
                className={`com-filtro div-tipo-${t.tipo} ${tipos.has(t.tipo) ? "ativo" : ""}`}
                title={t.descricao}
                onClick={() => alternar(t.tipo)}
              >
                {t.rotulo}
                <small>{todos.filter((d) => d.tipo === t.tipo).length}</small>
              </button>
            ))}
          </div>
          <div className="barra">
            <input
              type="search"
              className="rel-busca"
              placeholder="Buscar por aluno ou disciplina (nome ou código)"
              aria-label="Buscar por aluno ou disciplina"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <label
              className="opcao"
              title="Só notas já lançadas no acadêmico (inclusive zero). As que mudam o resultado aparecem mesmo abaixo da tolerância."
            >
              Comparação
              <select
                value={comparacao}
                onChange={(e) => setComparacao(e.target.value as Comparacao)}
              >
                {COMPARACOES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.rotulo} ({encontrados.filter(c.passa).length})
                  </option>
                ))}
              </select>
            </label>
            <label className="opcao">
              Turma
              <select value={turma} onChange={(e) => setTurma(e.target.value)}>
                <option value="">Todas</option>
                {turmasComCasos.map((t) => (
                  <option key={t} value={t}>
                    {nomeTurma(t)}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="opcao"
              title="Diferenças menores que isto são tratadas como arredondamento"
            >
              Tolerância
              <select value={tolerancia} onChange={(e) => setTolerancia(Number(e.target.value))}>
                {TOLERANCIAS.map((t) => (
                  <option key={t} value={t}>
                    {fmtNota(t)} ponto
                  </option>
                ))}
              </select>
            </label>
            <label className="opcao">
              <input
                type="checkbox"
                checked={soAprovados}
                onChange={(e) => setSoAprovados(e.target.checked)}
              />
              Só com 7 ou mais no Moodle
            </label>
            <label
              className="opcao"
              title="Alunos com nota no curso “<disciplina> - Recuperação” do Moodle, mesmo que a do curso normal seja maior"
            >
              <input
                type="checkbox"
                checked={soRecFinal}
                onChange={(e) => setSoRecFinal(e.target.checked)}
              />
              Só com nota na recuperação final
            </label>
            <label className="opcao">
              <input
                type="checkbox"
                checked={incluirDesistentes}
                onChange={(e) => setIncluirDesistentes(e.target.checked)}
              />
              Incluir desistentes
            </label>
            <label
              className="opcao"
              title="Turmas sem cronograma no portal (2020 a 2022): disciplinas já encerradas"
            >
              <input
                type="checkbox"
                checked={incluirAntigas}
                onChange={(e) => setIncluirAntigas(e.target.checked)}
              />
              Incluir turmas antigas
            </label>
          </div>
          <div className="barra">
            <div className="segmentos" role="tablist" aria-label="Agrupar">
              {(
                [
                  ["disciplina", "Por disciplina"],
                  ["aluno", "Por aluno"],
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
            <span className="resumo">
              {lista.length} caso(s) · {alunos} aluno(s) · {grupos} disciplina(s) em turmas
            </span>
            <button
              type="button"
              className="secundario"
              onClick={baixarCsv}
              disabled={lista.length === 0}
            >
              Baixar CSV
            </button>
          </div>

          {lista.length === 0 ? (
            <div className="cartao">
              {termos.length > 0
                ? `Nada encontrado para "${busca.trim()}" com estes filtros.`
                : "Nenhuma divergência com estes filtros. 🎉"}
            </div>
          ) : visao === "aluno" ? (
            <PorAluno itens={lista} nomeTurma={nomeTurma} info={info} />
          ) : (
            <PorDisciplina itens={lista} nomeTurma={nomeTurma} docentes={docentes} info={info} />
          )}
        </>
      )}
    </section>
  );
}

function Chip({
  d,
  comTurma,
  nomeTurma,
  info,
}: {
  d: Divergencia;
  comTurma?: boolean;
  nomeTurma: (id: string) => string;
  info: InfoDe;
}) {
  const noPrazo = info(d)?.noPrazo;
  return (
    <span
      className={`rel-chip div-chip div-tipo-${d.tipo}`}
      title={`${d.disciplina_nome} · ${nomeTurma(d.turma_id)} · ${ROTULO.get(d.tipo)}${
        d.acad_codigo && d.acad_codigo !== d.disciplina_codigo
          ? ` · nota do acadêmico veio de ${d.acad_codigo} (equivalente)`
          : ""
      }${d.foraDaEscala ? " · nota do Moodle acima de 10: confira a escala do curso" : ""}${
        noPrazo ? ` · professor ainda no prazo: ${noPrazo}` : ""
      }`}
    >
      {d.disciplina_codigo}
      {noPrazo && " ⏳"}
      {d.reprovadoComNotaNoMoodle && (
        <span className="selo baixa" title={AVISO_REPROVADO}>
          muda o resultado
        </span>
      )}
      {comTurma && <small>{nomeTurma(d.turma_id)}</small>}
      <small>
        Moodle {fmtNota(d.moodle)}
        {d.moodle_recuperacao_final !== null && " "}
        <SeloNotaRecuperacao d={d} />
        {d.foraDaEscala && " ⚠"} · Acad. {fmtAcad(d)}
      </small>
    </span>
  );
}

function PorAluno({
  itens,
  nomeTurma,
  info,
}: {
  itens: Divergencia[];
  nomeTurma: (id: string) => string;
  info: InfoDe;
}) {
  const porAluno = useMemo(() => {
    const m = new Map<string, Divergencia[]>();
    for (const d of itens) m.set(d.aluno_id, [...(m.get(d.aluno_id) ?? []), d]);
    return [...m.values()];
  }, [itens]);
  return (
    <div className="rolagem simples">
      <table className="lista-tabela rel-tabela">
        <thead>
          <tr>
            <th>Aluno</th>
            <th>Turma(s)</th>
            <th>Disciplinas com problema</th>
          </tr>
        </thead>
        <tbody>
          {porAluno.map((ds) => {
            const d = ds[0] as Divergencia;
            const turmas = [...new Set(ds.map((x) => x.turma_id))];
            return (
              <tr key={d.aluno_id}>
                <td>
                  <Link to={`/alunos/${d.aluno_id}`}>{d.aluno_nome}</Link>
                  {d.situacao && <span className="selo">{d.situacao}</span>}
                </td>
                <td>{turmas.map(nomeTurma).join(", ")}</td>
                <td>
                  <span className="rel-chips">
                    {ds.map((x) => (
                      <Chip
                        key={`${x.turma_id}|${x.disciplina_codigo}`}
                        d={x}
                        comTurma={turmas.length > 1}
                        nomeTurma={nomeTurma}
                        info={info}
                      />
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Mensagem para o professor da disciplina, com a lista de alunos. */
function textoProfessor(ds: Divergencia[], turma: string, noPrazo: string | null): string {
  const d = ds[0] as Divergencia;
  const linhas = ds
    .map(
      (x) =>
        `• ${x.aluno_nome} — Moodle: ${fmtNota(x.moodle)}${
          x.da_recuperacao_final ? " (recuperação final)" : ""
        } · Acadêmico: ${x.acad === null ? "não lançada" : fmtNota(x.acad)}`,
    )
    .join("\n");
  return (
    "Olá, professor! 👋\n\n" +
    `📋 Identificamos notas da disciplina de ${d.disciplina_nome} (turma ${turma}) que estão no Moodle, mas ainda não constam (ou estão diferentes) no Sistema Acadêmico:\n\n` +
    `${linhas}\n\n` +
    (noPrazo ? `🗓️ Prazo de lançamento no cronograma: ${noPrazo}.\n\n` : "") +
    "📝 Por favor, verifique e faça o lançamento/ajuste no Sistema Acadêmico. Caso já tenha feito, desconsidere este aviso. Obrigado!"
  );
}

function PorDisciplina({
  itens,
  nomeTurma,
  docentes,
  info,
}: {
  itens: Divergencia[];
  nomeTurma: (id: string) => string;
  docentes: Map<string, string[]>;
  info: InfoDe;
}) {
  const grupos = useMemo(() => {
    const m = new Map<string, Divergencia[]>();
    for (const d of itens) {
      const k = `${d.turma_id}|${d.disciplina_codigo}`;
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return [...m].sort((a, b) => b[1].length - a[1].length);
  }, [itens]);
  const [copiado, setCopiado] = useState<string | null>(null);

  async function copiar(k: string, ds: Divergencia[]) {
    const d = ds[0] as Divergencia;
    await navigator.clipboard.writeText(
      textoProfessor(ds, nomeTurma(d.turma_id), info(d)?.noPrazo ?? null),
    );
    setCopiado(k);
    setTimeout(() => setCopiado(null), 2000);
  }

  return (
    <div className="rel-cursos">
      {grupos.map(([k, ds]) => {
        const d = ds[0] as Divergencia;
        const profs = docentes.get(k) ?? [];
        const etapa = info(d);
        return (
          <article key={k} className="cartao rel-curso div-curso">
            <header>
              <h3>
                <Link to={`/disciplinas/${d.disciplina_codigo}`}>{d.disciplina_codigo}</Link> ·{" "}
                {d.disciplina_nome}
                <span className="resumo">
                  {" "}
                  · {nomeTurma(d.turma_id)} · {ds.length} aluno(s)
                </span>
              </h3>
              <p className="resumo">
                {profs.length ? `Docente: ${profs.join(", ")}` : "Sem docente cadastrado"}
              </p>
              {etapa && (
                <p className="resumo">
                  {etapa.resumo}
                  {etapa.substituta && <> · {etapa.substituta}</>}
                </p>
              )}
              {etapa?.noPrazo && (
                <p>
                  <span className="selo fase-aguardando_rec">
                    ⏳ Professor ainda no prazo: {etapa.noPrazo}
                  </span>
                </p>
              )}
              <div className="barra">
                <button type="button" className="secundario" onClick={() => copiar(k, ds)}>
                  {copiado === k ? "✓ Mensagem copiada" : "Copiar mensagem para o professor"}
                </button>
              </div>
            </header>
            <table className="lista-tabela div-tabela">
              <thead>
                <tr>
                  <th>Aluno</th>
                  <th className="num">Moodle</th>
                  <th className="num">Acadêmico</th>
                  <th>Tipo</th>
                </tr>
              </thead>
              <tbody>
                {ds.map((x) => (
                  <tr key={x.aluno_id}>
                    <td>
                      <Link to={`/alunos/${x.aluno_id}`}>{x.aluno_nome}</Link>
                      {x.situacao && <span className="selo">{x.situacao}</span>}
                    </td>
                    <td className="num">
                      <SeloNotaRecuperacao d={x} />
                      {x.moodle_recuperacao_final !== null && " "}
                      {fmtNota(x.moodle)}
                      {x.foraDaEscala && (
                        <span title="Nota acima de 10: confira a escala do curso no Moodle">
                          {" "}
                          ⚠
                        </span>
                      )}
                    </td>
                    <td className="num">{fmtAcad(x)}</td>
                    <td>
                      <span className={`div-selo div-tipo-${x.tipo}`}>{ROTULO.get(x.tipo)}</span>
                      {x.reprovadoComNotaNoMoodle && (
                        <>
                          {" "}
                          <span className="selo baixa" title={AVISO_REPROVADO}>
                            muda o resultado
                          </span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        );
      })}
    </div>
  );
}
