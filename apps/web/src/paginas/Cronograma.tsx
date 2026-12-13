import {
  fimDaRecuperacao,
  gradeParaGravar,
  indiceSemana,
  type LinhaGrade,
  levaRecuperacaoFinal,
  montarGrade,
  RFN_STYLE,
  SEMANA_ATUAL_STYLE,
  SEMANA_PASSADA_STYLE,
  type Semana,
  situacaoSemana,
  TIPOS_CRONOGRAMA,
  tipoCronograma,
} from "@cdados/core";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import {
  carregarDisciplinasCadastro,
  carregarRecuperacoesFinais,
  carregarTurmasCronograma,
} from "../lib/cadastros";
import { listar, useCarga } from "../lib/dados";
import { fmtData, hojeIso } from "../lib/formato";
import { supabase } from "../lib/supabase";
import type { DisciplinaCadastro, Oferta, TurmaCronograma } from "../lib/tipos";
import { type Base, carregarBase, SEMANAS_PADRAO, useEdicaoCronograma } from "./cronograma/edicao";
import { Proposta } from "./cronograma/Proposta";
import { RecuperacoesFinais } from "./cronograma/RecuperacoesFinais";

type Aba = "grade" | "proposta" | "lista";
const ABAS: { id: Aba; rotulo: string }[] = [
  // A Grade (padrão da planilha) é a visão principal de edição; a linha do tempo fica como
  // alternativa, por escolha do usuário (2026-11-21).
  { id: "grade", rotulo: "Grade" },
  { id: "lista", rotulo: "Lista de eventos" },
  { id: "proposta", rotulo: "Linha do tempo (alternativa)" },
];

function rotuloTurma(t: TurmaCronograma): string {
  return t.nome ?? t.id;
}

/** Turmas que compartilham o cronograma com `t` (sem contar ela mesma). */
function irmas(t: TurmaCronograma, todas: TurmaCronograma[]): TurmaCronograma[] {
  const dona = t.cronograma_de ?? t.id;
  return todas.filter((x) => x.id !== t.id && (x.id === dona || x.cronograma_de === dona));
}

export function Cronograma() {
  const { turmaId } = useParams();
  const navigate = useNavigate();
  const [versao, setVersao] = useState(0);
  const [aba, setAba] = useState<Aba>("grade");
  const sujo = useRef(false);
  const turmas = useCarga("turmas-cronograma", carregarTurmasCronograma, versao);
  const disciplinas = useCarga("disciplinas-cadastro", carregarDisciplinasCadastro);
  // Recuperações finais: datas universais (não pertencem a uma turma).
  const [versaoRfn, setVersaoRfn] = useState(0);
  const [painelRfn, setPainelRfn] = useState(false);
  const rfn = useCarga("rfn", carregarRecuperacoesFinais, versaoRfn);

  if (turmas.erro) return <p className="erro">{turmas.erro}</p>;
  if (!turmas.dados) return <p>Carregando turmas…</p>;
  const lista = turmas.dados;
  const padrao = lista.find((t) => t.cronograma_inicio) ?? lista[0];
  if (!turmaId && padrao) return <Navigate to={`/cronograma/${padrao.id}`} replace />;
  const turma = lista.find((t) => t.id === turmaId) ?? null;

  function trocar(id: string) {
    if (sujo.current && !window.confirm("Há alterações não salvas neste cronograma. Descartar?"))
      return;
    sujo.current = false;
    navigate(`/cronograma/${id}`);
  }

  const recarregar = () => {
    sujo.current = false;
    setVersao((v) => v + 1);
  };

  function trocarAba(nova: Aba) {
    if (nova === aba) return;
    if (sujo.current && !window.confirm("Há alterações não salvas neste cronograma. Descartar?"))
      return;
    sujo.current = false;
    setAba(nova);
  }

  return (
    <>
      <div className="cabecalho">
        <h1>Cronograma</h1>
        <select value={turma?.id ?? ""} onChange={(e) => trocar(e.target.value)}>
          {!turma && <option value="">escolha a turma…</option>}
          {lista.map((t) => (
            <option key={t.id} value={t.id}>
              {rotuloTurma(t)}
              {t.cronograma_inicio ? "" : " (sem cronograma)"}
            </option>
          ))}
        </select>
        <Link to="/turmas/nova" className="resumo">
          Turma nova? Crie em Turmas
        </Link>
        <button
          type="button"
          className={`secundario botao-rfn ${painelRfn ? "ativo" : ""}`}
          onClick={() => setPainelRfn((v) => !v)}
          title="Prazos das recuperações finais, comuns a todas as turmas"
        >
          <span className="rfn-selo">RFN</span> Recuperações finais
          {rfn.dados && rfn.dados.length > 0 && ` (${rfn.dados.length})`}
        </button>
        {turma?.cronograma_inicio && (
          <div className="segmentos" role="tablist">
            {ABAS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="tab"
                aria-selected={aba === a.id}
                className={aba === a.id ? "ativo" : undefined}
                onClick={() => trocarAba(a.id)}
              >
                {a.rotulo}
              </button>
            ))}
          </div>
        )}
      </div>
      {disciplinas.erro && <p className="erro">{disciplinas.erro}</p>}
      {rfn.erro && <p className="erro">{rfn.erro}</p>}
      {painelRfn && (
        <RecuperacoesFinais
          datas={rfn.dados ?? []}
          aoMudar={() => setVersaoRfn((v) => v + 1)}
          aoFechar={() => setPainelRfn(false)}
        />
      )}
      {!turma ? (
        <p className="resumo">
          {turmaId ? `Turma ${turmaId} não encontrada. ` : ""}Escolha uma turma acima ou crie uma
          nova em <Link to="/turmas/nova">Turmas</Link>.
        </p>
      ) : !turma.cronograma_inicio ? (
        <NovoCronograma
          key={turma.id}
          turma={turma}
          turmas={lista}
          aoCriar={(id) => {
            recarregar();
            navigate(`/cronograma/${id}`);
          }}
        />
      ) : aba === "lista" ? (
        <ListaEventos turma={turma} versao={versao} />
      ) : (
        <CarregarEditor
          proposta={aba === "proposta"}
          recuperacoesFinais={(rfn.dados ?? []).map((r) => r.data)}
          turma={turma}
          turmas={lista}
          disciplinas={disciplinas.dados ?? []}
          versao={versao}
          aoMudarSujo={(v) => {
            sujo.current = v;
          }}
          aoSalvar={recarregar}
        />
      )}
    </>
  );
}

function CarregarEditor({
  proposta,
  recuperacoesFinais,
  turma,
  turmas,
  disciplinas,
  versao,
  aoMudarSujo,
  aoSalvar,
}: {
  /** Mostra a proposta de linha do tempo no lugar da grade no padrão da planilha. */
  proposta: boolean;
  /** Datas das recuperações finais (universais). */
  recuperacoesFinais: string[];
  turma: TurmaCronograma;
  turmas: TurmaCronograma[];
  disciplinas: DisciplinaCadastro[];
  versao: number;
  aoMudarSujo: (sujo: boolean) => void;
  aoSalvar: () => void;
}) {
  // O cronograma é lido da turma "dona"; as espelho têm cópia idêntica gravada pelo banco.
  const dona = turmas.find((t) => t.id === (turma.cronograma_de ?? turma.id)) ?? turma;
  const base = useCarga(`cronograma:${dona.id}`, () => carregarBase(dona.id), versao);
  if (base.erro) return <p className="erro">{base.erro}</p>;
  if (!base.dados) return <p>Carregando cronograma…</p>;
  const comum = {
    turma,
    dona,
    irmas: irmas(turma, turmas),
    base: base.dados,
    disciplinas,
    aoMudarSujo,
    aoSalvar,
  };
  return proposta ? (
    <Proposta key={`${dona.id}:${versao}`} {...comum} />
  ) : (
    <Editor key={`${dona.id}:${versao}`} {...comum} recuperacoesFinais={recuperacoesFinais} />
  );
}

// ---------------------------------------------------------------------------
// Editor da grade
// ---------------------------------------------------------------------------

/** Ícone de "abrir em outra aba" (quadrado com seta). */
function IconeExterno() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function fmtCurta(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a?.slice(2)}`;
}

/** Coluna da grade: uma semana ou uma recuperação final (coluna especial no dia do prazo final). */
type Coluna = { tipo: "semana"; s: Semana } | { tipo: "rfn"; data: string };

function Editor({
  turma,
  dona,
  irmas: espelhos,
  base,
  disciplinas,
  recuperacoesFinais,
  aoMudarSujo,
  aoSalvar,
}: {
  turma: TurmaCronograma;
  dona: TurmaCronograma;
  irmas: TurmaCronograma[];
  base: Base;
  disciplinas: DisciplinaCadastro[];
  recuperacoesFinais: string[];
  aoMudarSujo: (sujo: boolean) => void;
  aoSalvar: () => void;
}) {
  const ed = useEdicaoCronograma({ dona, base, disciplinas, aoMudarSujo, aoSalvar });
  const {
    inicio,
    inicioOriginal,
    qtdSemanas,
    linhas,
    celulas,
    semanas,
    porCodigo,
    disponiveis,
    sujo,
    pincel,
    setPincel,
    salvando,
    erro,
  } = ed;
  const hoje = hojeIso();
  // Curso no Moodle de cada disciplina nesta turma (a equipe e os links são por turma, mesmo nas
  // turmas que compartilham o cronograma).
  const ofertas = useCarga(`ofertas:${turma.id}`, () =>
    listar<Oferta>("cdados_ofertas", {
      ordem: ["disciplina_codigo"],
      filtro: (q) => q.eq("turma_id", turma.id),
    }),
  );
  const linkMoodle = useMemo(() => {
    const mapa = new Map<string, { url: string; nome: string | null }>();
    for (const o of ofertas.dados ?? []) {
      const url = o.moodle_id_curso
        ? `https://moodle.utfpr.edu.br/course/view.php?id=${o.moodle_id_curso}`
        : o.moodle_url;
      if (url) mapa.set(o.disciplina_codigo, { url, nome: o.nome_moodle });
    }
    return mapa;
  }, [ofertas.dados]);

  // Semanas, com cada recuperação final encaixada logo depois da semana em que cai o seu prazo.
  const colunas = useMemo<Coluna[]>(() => {
    const depois = new Map<number, string[]>();
    for (const data of recuperacoesFinais) {
      const s = indiceSemana(inicio, qtdSemanas, data);
      if (s !== null) depois.set(s, [...(depois.get(s) ?? []), data].sort());
    }
    return semanas.flatMap<Coluna>((s) => [
      { tipo: "semana", s },
      ...(depois.get(s.indice) ?? []).map((data) => ({ tipo: "rfn" as const, data })),
    ]);
  }, [semanas, recuperacoesFinais, inicio, qtdSemanas]);

  // Leva da recuperação final de cada linha: a primeira RFN com prazo depois do fim da sua REC.
  const levaPorLinha = useMemo(
    () =>
      linhas.map((l, i) =>
        l.disciplina_codigo
          ? levaRecuperacaoFinal(fimDaRecuperacao(celulas[i] ?? [], semanas), recuperacoesFinais)
          : null,
      ),
    [linhas, celulas, semanas, recuperacoesFinais],
  );

  // Faixa dos anos acima das semanas (como as células mescladas "2026", "2027" da planilha).
  const anos = useMemo(() => {
    const faixas: { ano: string; primeira: number; colunas: number }[] = [];
    colunas.forEach((c, i) => {
      const ano = (c.tipo === "semana" ? c.s.inicio : c.data).slice(0, 4);
      const ultima = faixas[faixas.length - 1];
      if (ultima?.ano === ano) ultima.colunas++;
      else faixas.push({ ano, primeira: i, colunas: 1 });
    });
    return faixas;
  }, [colunas]);

  // Cabeçalho de uma semana (clicar ou arrastar aplica o código à semana inteira).
  const cabecalhoSemana = (s: Semana) => (
    <th
      key={s.indice}
      rowSpan={2}
      className="crono-semana"
      style={estiloSemana(s)}
      title={`Semana ${s.indice + 1}: ${fmtData(s.inicio)} a ${fmtData(s.fim)} — clique para aplicar à semana inteira`}
      onMouseDown={(e) => {
        e.preventDefault();
        ed.iniciarArraste(0, s.indice, true);
      }}
      onMouseEnter={() => ed.continuarArraste(0, s.indice)}
    >
      <span>
        {fmtCurta(s.inicio)}
        <br />
        {fmtCurta(s.fim)}
      </span>
    </th>
  );

  const estiloSemana = (s: Semana) => {
    const sit = situacaoSemana(s, hoje);
    if (sit === "atual")
      return { background: SEMANA_ATUAL_STYLE.fundo, color: SEMANA_ATUAL_STYLE.texto };
    if (sit === "passada")
      return { background: SEMANA_PASSADA_STYLE.fundo, color: SEMANA_PASSADA_STYLE.texto };
    return undefined;
  };

  return (
    <>
      {espelhos.length > 0 && (
        <p className="aviso-robo">
          {rotuloTurma(turma)} tem o mesmo cronograma de {espelhos.map(rotuloTurma).join(" e ")}: o
          que for alterado aqui vale para {espelhos.length > 1 ? "todas" : "as duas"}.
        </p>
      )}
      {ed.fora.length > 0 && (
        <p className="resumo">
          {ed.fora.length} evento(s) gravado(s) fora da grade (antes do início, depois da última
          semana ou sem linha correspondente) não aparecem aqui e serão descartados ao salvar.
        </p>
      )}

      <div className="crono-ferramentas">
        <div className="crono-paleta" role="toolbar" aria-label="Código a aplicar">
          {TIPOS_CRONOGRAMA.map((t) => (
            <button
              key={t.codigo}
              type="button"
              aria-pressed={pincel === t.codigo}
              className={pincel === t.codigo ? "ativo" : undefined}
              style={{ background: t.fundo, color: t.texto }}
              title={t.descricao}
              onClick={() => setPincel(t.codigo)}
            >
              {t.codigo}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={pincel === ""}
            className={`borracha ${pincel === "" ? "ativo" : ""}`}
            title="Apagar células"
            onClick={() => setPincel("")}
          >
            Apagar
          </button>
        </div>
        <span className="resumo">
          Escolha um código e clique (ou arraste) nas células. Clicar na data de uma semana aplica o
          código à semana inteira.
        </span>
        <div className="crono-acoes">
          <button
            type="button"
            className="secundario"
            onClick={ed.desfazer}
            disabled={!ed.podeDesfazer || salvando}
            title="Desfazer (Ctrl+Z)"
          >
            ↶ Desfazer
          </button>
          <button
            type="button"
            className="secundario"
            onClick={ed.refazer}
            disabled={!ed.podeRefazer || salvando}
            title="Refazer (Ctrl+Y)"
          >
            ↷ Refazer
          </button>
          <button type="button" onClick={ed.salvar} disabled={!sujo || salvando}>
            {salvando ? "Salvando…" : "Salvar alterações"}
          </button>
          <button
            type="button"
            className="secundario"
            onClick={ed.descartar}
            disabled={!sujo || salvando}
          >
            Descartar
          </button>
        </div>
      </div>
      {erro && <p className="erro">{erro}</p>}

      <div className="rolagem crono-rolagem">
        <table className="crono">
          <thead>
            <tr>
              <th className="fixa crono-canto" colSpan={3} rowSpan={2}>
                {turma.nome ?? turma.id}
              </th>
              {anos.map((a) => (
                <th key={a.primeira} colSpan={a.colunas} className="crono-ano">
                  {a.ano}
                </th>
              ))}
            </tr>
            <tr>
              {colunas.map((c) =>
                c.tipo === "rfn" ? (
                  <th
                    key={`rfn-${c.data}`}
                    rowSpan={2}
                    className="crono-semana crono-rfn-cab"
                    title={`Recuperação final: prazo final em ${fmtData(c.data)} (a prova fica aberta até esta data; comum a todas as turmas)`}
                  >
                    <span>
                      RFN até
                      <br />
                      {fmtCurta(c.data)}
                    </span>
                  </th>
                ) : (
                  cabecalhoSemana(c.s)
                ),
              )}
            </tr>
            <tr>
              <th className="fixa crono-moodle" title="Abrir a disciplina no Moodle">
                <span className="sr-only">Moodle</span>
              </th>
              <th className="fixa crono-disc">Disciplina</th>
              <th className="fixa crono-ch">C/h</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l, i) => {
              const d = l.disciplina_codigo ? porCodigo.get(l.disciplina_codigo) : undefined;
              return (
                <tr key={l.disciplina_codigo ?? `t:${l.titulo}`}>
                  <td className="fixa crono-moodle">
                    {l.disciplina_codigo && linkMoodle.get(l.disciplina_codigo) && (
                      <a
                        href={linkMoodle.get(l.disciplina_codigo)?.url}
                        target="_blank"
                        rel="noreferrer"
                        title={`Abrir no Moodle: ${linkMoodle.get(l.disciplina_codigo)?.nome ?? l.titulo}`}
                        aria-label={`Abrir ${l.titulo} no Moodle`}
                      >
                        <IconeExterno />
                      </a>
                    )}
                  </td>
                  <th className="fixa crono-disc" scope="row">
                    <span
                      className="crono-titulo"
                      title={l.disciplina_codigo ?? "Evento sem disciplina"}
                    >
                      {l.titulo}
                    </span>
                    <span className="crono-linha-acoes">
                      <button
                        type="button"
                        className="link"
                        title="Subir"
                        onClick={() => ed.mover(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="link"
                        title="Descer"
                        onClick={() => ed.mover(i, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="link"
                        title="Renomear"
                        onClick={() => ed.renomear(i)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="link"
                        title="Remover linha"
                        onClick={() => ed.remover(i)}
                      >
                        ✕
                      </button>
                    </span>
                  </th>
                  <td className="fixa crono-ch">{d?.carga_horaria ? `${d.carga_horaria}h` : ""}</td>
                  {colunas.map((c) => {
                    if (c.tipo === "rfn") {
                      const entra = levaPorLinha[i] === c.data;
                      return (
                        <td
                          key={`rfn-${c.data}`}
                          className={`crono-celula crono-rfn ${entra ? "crono-rfn-sim" : ""}`}
                          title={
                            entra
                              ? `Recuperação final com prazo até ${fmtData(c.data)}: entra nesta leva (a recuperação regular já terminou)`
                              : `Recuperação final com prazo até ${fmtData(c.data)}: não entra nesta leva`
                          }
                        >
                          {entra ? RFN_STYLE.codigo : ""}
                        </td>
                      );
                    }
                    const s = c.s;
                    const valor = celulas[i]?.[s.indice] ?? "";
                    const tipo = tipoCronograma(valor);
                    return (
                      <td
                        key={s.indice}
                        className="crono-celula"
                        style={
                          tipo ? { background: tipo.fundo, color: tipo.texto } : estiloSemana(s)
                        }
                        title={
                          tipo
                            ? `${tipo.descricao} · ${fmtData(s.inicio)} a ${fmtData(s.fim)}`
                            : undefined
                        }
                        onMouseDown={(e) => {
                          e.preventDefault();
                          ed.iniciarArraste(i, s.indice);
                        }}
                        onMouseEnter={() => ed.continuarArraste(i, s.indice)}
                      >
                        {valor}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="barra crono-rodape">
        <label className="opcao">
          ＋ Linha
          <select value="" onChange={(e) => ed.adicionar(e.target.value)}>
            <option value="">escolha…</option>
            <option value="__evento__">Evento sem disciplina (texto livre)…</option>
            {disponiveis.map((d) => (
              <option key={d.codigo} value={d.codigo}>
                {d.codigo} · {d.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="opcao">
          Início
          <input
            type="date"
            value={inicio}
            onChange={(e) => ed.mudarInicio(e.target.value)}
            title="Mudar o início desloca o cronograma inteiro"
          />
        </label>
        <label className="opcao">
          Semanas
          <input
            type="number"
            min={1}
            max={260}
            value={qtdSemanas}
            onChange={(e) => ed.ajustarSemanas(Number(e.target.value))}
            style={{ width: 80 }}
          />
        </label>
        {inicio !== inicioOriginal && (
          <span className="resumo">Mudar o início desloca todas as semanas junto.</span>
        )}
      </div>

      <div className="crono-legenda">
        {TIPOS_CRONOGRAMA.map((t) => (
          <div key={t.codigo}>
            <span className="crono-legenda-cod" style={{ background: t.fundo, color: t.texto }}>
              {t.codigo}
            </span>
            {t.descricao}
          </div>
        ))}
        <div>
          <span
            className="crono-legenda-cod"
            style={{ background: RFN_STYLE.fundo, color: RFN_STYLE.texto }}
          >
            {RFN_STYLE.codigo}
          </span>
          Recuperação final: coluna especial no dia do prazo final (a prova fica aberta até ele); só
          nas disciplinas que já fizeram a REC
        </div>
        <div>
          <span className="crono-legenda-cod" style={{ background: SEMANA_ATUAL_STYLE.fundo }} />
          Semana atual
        </div>
        <div>
          <span className="crono-legenda-cod" style={{ background: SEMANA_PASSADA_STYLE.fundo }} />
          Semana já passada
        </div>
        <p className="crono-nota">* Esse cronograma pode sofrer modificações.</p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Turma sem cronograma: criar (vazio, copiando ou espelhando outra turma)
// ---------------------------------------------------------------------------

function NovoCronograma({
  turma,
  turmas,
  aoCriar,
}: {
  turma: TurmaCronograma | null;
  turmas: TurmaCronograma[];
  aoCriar: (id: string) => void;
}) {
  const comCronograma = turmas.filter((t) => t.cronograma_inicio && !t.cronograma_de);
  const [id, setId] = useState("");
  const [nome, setNome] = useState(turma?.nome ?? "");
  const [inicio, setInicio] = useState("");
  const [semanas, setSemanas] = useState(String(SEMANAS_PADRAO));
  const [modo, setModo] = useState<"vazio" | "copiar" | "espelhar">("copiar");
  const [origem, setOrigem] = useState(comCronograma[0]?.id ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const alvo = turma?.id ?? id.trim();
    const m = alvo.match(/^(\d{4}_\d)(?:_turma_(\d+))?$/);
    if (!m) return setErro("Identificador da turma no formato 2027_1_turma_10.");
    if (!turma && turmas.some((t) => t.id === alvo)) return setErro(`A turma ${alvo} já existe.`);
    const fonte = turmas.find((t) => t.id === origem);
    if (modo !== "vazio" && !fonte) return setErro("Escolha a turma de origem.");
    const n = Number(semanas);
    if (modo !== "espelhar" && (!inicio || !Number.isInteger(n) || n < 1 || n > 260))
      return setErro("Informe a data de início e o número de semanas (1 a 260).");

    setEnviando(true);
    try {
      if (!turma) {
        const { error } = await supabase.from("cdados_turmas").insert({
          id: alvo,
          periodo: m[1],
          numero: m[2] ? Number(m[2]) : null,
          nome: nome.trim() || null,
        });
        if (error) throw new Error(error.message);
      } else if (nome.trim() && nome.trim() !== turma.nome) {
        await supabase.from("cdados_turmas").update({ nome: nome.trim() }).eq("id", alvo);
      }

      if (modo === "espelhar" && fonte) {
        // Passa a apontar para a dona e recebe uma cópia da grade dela.
        const { error } = await supabase
          .from("cdados_turmas")
          .update({ cronograma_de: fonte.id })
          .eq("id", alvo);
        if (error) throw new Error(error.message);
        const base = await carregarBase(fonte.id);
        const ini = fonte.cronograma_inicio ?? "";
        const qtd = fonte.cronograma_semanas ?? SEMANAS_PADRAO;
        const { celulas } = montarGrade(base.linhas, base.eventos, ini, qtd);
        const r = await supabase.rpc("cdados_salvar_cronograma", {
          p_turma: fonte.id,
          p_inicio: ini,
          p_semanas: qtd,
          p_linhas: gradeParaGravar(base.linhas, celulas),
        });
        if (r.error) throw new Error(r.error.message);
      } else {
        let linhas: LinhaGrade[] = [{ disciplina_codigo: null, titulo: "Aula inaugural" }];
        let celulas: string[][] = [Array(n).fill("")];
        if (modo === "copiar" && fonte) {
          // Mesma sequência de semanas da turma de origem, a partir do novo início.
          const base = await carregarBase(fonte.id);
          const grade = montarGrade(
            base.linhas,
            base.eventos,
            fonte.cronograma_inicio ?? "",
            fonte.cronograma_semanas ?? SEMANAS_PADRAO,
          );
          linhas = base.linhas;
          celulas = grade.celulas.map((l) =>
            n <= l.length ? l.slice(0, n) : [...l, ...Array(n - l.length).fill("")],
          );
        }
        const r = await supabase.rpc("cdados_salvar_cronograma", {
          p_turma: alvo,
          p_inicio: inicio,
          p_semanas: n,
          p_linhas: gradeParaGravar(linhas, celulas),
        });
        if (r.error) throw new Error(r.error.message);
      }
      aoCriar(alvo);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setEnviando(false);
    }
  }

  const sabado = inicio && new Date(`${inicio}T12:00:00`).getDay() !== 6;

  return (
    <form className="cartao painel-cadastro" onSubmit={criar}>
      <div className="cabecalho">
        <h2>{turma ? `Criar cronograma de ${rotuloTurma(turma)}` : "Nova turma"}</h2>
      </div>
      <div className="campos">
        {!turma && (
          <label>
            Identificador (como no Moodle)
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="2027_1_turma_10"
            />
          </label>
        )}
        <label>
          Nome exibido
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="2027-1 - TURMA 10"
          />
        </label>
        <label>
          Como começar
          <select value={modo} onChange={(e) => setModo(e.target.value as typeof modo)}>
            <option value="copiar">Copiar a grade de outra turma</option>
            <option value="espelhar">Mesmo cronograma de outra turma (começaram juntas)</option>
            <option value="vazio">Grade vazia</option>
          </select>
        </label>
        {modo !== "vazio" && (
          <label>
            Turma de origem
            <select value={origem} onChange={(e) => setOrigem(e.target.value)}>
              {comCronograma.map((t) => (
                <option key={t.id} value={t.id}>
                  {rotuloTurma(t)}
                </option>
              ))}
            </select>
          </label>
        )}
        {modo !== "espelhar" && (
          <>
            <label>
              Início (primeiro sábado)
              <input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
            </label>
            <label>
              Semanas
              <input
                inputMode="numeric"
                value={semanas}
                onChange={(e) => setSemanas(e.target.value)}
              />
            </label>
          </>
        )}
        <p className="resumo">
          {modo === "espelhar"
            ? "As duas turmas passam a ter um cronograma só: o que for alterado em uma vale para a outra."
            : modo === "copiar"
              ? "A sequência de semanas da turma de origem é copiada a partir da nova data de início. Depois é só ajustar."
              : "A grade começa só com a linha “Aula inaugural”; as disciplinas são adicionadas no rodapé."}
          {sabado && " Atenção: na planilha as semanas começam no sábado."}
        </p>
      </div>
      {erro && <p className="erro">{erro}</p>}
      <div>
        <button type="submit" disabled={enviando}>
          {enviando ? "Criando…" : "Criar cronograma"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Lista de eventos (antiga Lista_Eventos_DB)
// ---------------------------------------------------------------------------

interface EventoLista {
  origem: string;
  disciplina_codigo: string | null;
  disciplina: string;
  dado: string;
  data_inicio: string;
  data_fim: string;
  observacoes: string | null;
}

function ListaEventos({ turma, versao }: { turma: TurmaCronograma; versao: number }) {
  const carga = useCarga(
    `lista-eventos:${turma.id}`,
    () =>
      listar<EventoLista>("cdados_v_lista_eventos", {
        ordem: ["data_inicio", "disciplina", "dado"],
        filtro: (q) => q.eq("origem", turma.id),
      }),
    versao,
  );

  function baixarCsv() {
    const cab = [
      "Cod. Disciplina",
      "Origem",
      "Disciplina",
      "Dado",
      "Data Início",
      "Data Término",
      "Observações",
    ];
    const campo = (v: string | null) => `"${(v ?? "").replaceAll('"', '""')}"`;
    const linhas = (carga.dados ?? []).map((e) =>
      [
        e.disciplina_codigo,
        e.origem,
        e.disciplina,
        e.dado,
        fmtData(e.data_inicio),
        fmtData(e.data_fim),
        e.observacoes,
      ]
        .map(campo)
        .join(";"),
    );
    const blob = new Blob([`﻿${[cab.map(campo).join(";"), ...linhas].join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `eventos_${turma.id}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (carga.erro) return <p className="erro">{carga.erro}</p>;
  if (!carga.dados) return <p>Carregando eventos…</p>;

  return (
    <>
      <div className="barra">
        <span className="resumo">
          {carga.dados.length} eventos (sem férias/feriados e recessos, com o prazo da recuperação
          final), calculados a partir da grade.
        </span>
        <button type="button" className="secundario" onClick={baixarCsv}>
          Baixar CSV
        </button>
      </div>
      <div className="rolagem">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Código</th>
              <th>Disciplina</th>
              <th>Dado</th>
              <th>Início</th>
              <th>Término</th>
              <th>Observações</th>
            </tr>
          </thead>
          <tbody>
            {carga.dados.map((e) => {
              const tipo = e.dado === RFN_STYLE.codigo ? RFN_STYLE : tipoCronograma(e.dado);
              return (
                <tr key={`${e.disciplina_codigo ?? e.disciplina}|${e.dado}|${e.data_inicio}`}>
                  <td>{e.disciplina_codigo}</td>
                  <td>{e.disciplina}</td>
                  <td>
                    <span
                      className="chip"
                      style={tipo ? { background: tipo.fundo, color: tipo.texto } : undefined}
                    >
                      {e.dado}
                    </span>
                  </td>
                  <td>{fmtData(e.data_inicio)}</td>
                  <td>{fmtData(e.data_fim)}</td>
                  <td>{e.observacoes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
