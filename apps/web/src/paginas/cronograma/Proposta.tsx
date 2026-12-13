/**
 * PROPOSTA de cronograma moderno (linha do tempo). Usa os mesmos dados e a mesma gravação da grade
 * no padrão da planilha (edicao.ts); só a forma de ver e editar muda:
 *  - cabeçalho por meses, com a semana atual marcada por uma linha "Hoje";
 *  - cada disciplina como barras contínuas por fase (aulas, avaliação, recuperação) e marcos ◆ das
 *    notas no acadêmico;
 *  - férias, feriados e recessos como faixas que atravessam a turma inteira (antes: "FE" repetido
 *    em todas as linhas);
 *  - resumo no topo (andamento, o que acontece nesta semana, próximos marcos) e painel lateral com
 *    as fases, a equipe e o link do Moodle de cada disciplina.
 */
import {
  ehPausa,
  familiaCronograma,
  pausasDaTurma,
  type ResumoLinha,
  resumoDaLinha,
  type Segmento,
  segmentosDaLinha,
  situacaoSemana,
} from "@cdados/core";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { carregarEquipe } from "../../lib/cadastros";
import { useCarga } from "../../lib/dados";
import { fmtData, hojeIso } from "../../lib/formato";
import type { DisciplinaCadastro, Docente, TurmaCronograma } from "../../lib/tipos";
import { type Base, useEdicaoCronograma } from "./edicao";
import "./proposta.css";

interface Visual {
  nome: string;
  curto: string;
  cor: string;
  texto: string;
  forma: "barra" | "marco" | "pausa";
}

/** Paleta da proposta (mesmos códigos da planilha, cores por família de atividade). */
const VISUAL: Record<string, Visual> = {
  AS: { nome: "Aula ao vivo", curto: "Ao vivo", cor: "#15803d", texto: "#ffffff", forma: "barra" },
  AA: { nome: "Aula offline", curto: "Offline", cor: "#86efac", texto: "#14532d", forma: "barra" },
  AV: { nome: "Avaliação", curto: "Avaliação", cor: "#2563eb", texto: "#ffffff", forma: "barra" },
  REC: {
    nome: "Recuperação",
    curto: "Recuperação",
    cor: "#f59e0b",
    texto: "#451a03",
    forma: "barra",
  },
  NP: { nome: "Nota parcial", curto: "NP", cor: "#a855f7", texto: "#ffffff", forma: "marco" },
  NF: { nome: "Nota final", curto: "NF", cor: "#6d28d9", texto: "#ffffff", forma: "marco" },
  FE: {
    nome: "Férias / feriado",
    curto: "Férias/feriado",
    cor: "#94a3b8",
    texto: "#1e293b",
    forma: "pausa",
  },
  RC: { nome: "Recesso", curto: "Recesso", cor: "#fb7185", texto: "#4c0519", forma: "pausa" },
};
const ORDEM_PALETA = ["AS", "AA", "AV", "REC", "NP", "NF", "FE", "RC"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const ZOOM = { compacto: 18, normal: 26, amplo: 36 } as const;
type Zoom = keyof typeof ZOOM;
type Filtro = "todas" | "andamento" | "futura" | "concluida";
const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: "todas", rotulo: "Todas" },
  { id: "andamento", rotulo: "Em andamento" },
  { id: "futura", rotulo: "A iniciar" },
  { id: "concluida", rotulo: "Concluídas" },
];
const SITUACAO: Record<ResumoLinha["situacao"], string> = {
  vazia: "Sem atividades",
  futura: "A iniciar",
  andamento: "Em andamento",
  concluida: "Concluída",
};

/** Rótulos do trecho, do mais longo ao mais curto: usa o primeiro que couber. */
const ROTULOS: Record<string, string[]> = {
  AULAS: ["Aulas"],
  AV: ["Avaliação", "Aval."],
  REC: ["Recuperação", "Rec."],
  FE: ["Férias/feriado", "Férias"],
  RC: ["Recesso", "Rec."],
};

function rotuloQueCabe(familia: string, espaco: number): string | null {
  return (ROTULOS[familia] ?? []).find((r) => r.length * 6.3 + 6 <= espaco) ?? null;
}

function diaMes(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

function diaMesAno(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a?.slice(2)}`;
}

function iniciais(nome: string): string {
  const partes = nome.split(/\s+/).filter((p) => p.length > 2);
  return `${partes[0]?.[0] ?? ""}${partes[partes.length - 1]?.[0] ?? ""}`.toUpperCase();
}

export function Proposta({
  turma,
  dona,
  irmas,
  base,
  disciplinas,
  aoMudarSujo,
  aoSalvar,
}: {
  turma: TurmaCronograma;
  dona: TurmaCronograma;
  irmas: TurmaCronograma[];
  base: Base;
  disciplinas: DisciplinaCadastro[];
  aoMudarSujo: (sujo: boolean) => void;
  aoSalvar: () => void;
}) {
  const ed = useEdicaoCronograma({ dona, base, disciplinas, aoMudarSujo, aoSalvar });
  const { linhas, celulas, semanas, pincel } = ed;
  const equipe = useCarga("equipe", carregarEquipe);
  const [zoom, setZoom] = useState<Zoom>("normal");
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [aberta, setAberta] = useState<number | null>(null);
  const quadro = useRef<HTMLDivElement>(null);
  const colunaHoje = useRef<HTMLTableCellElement>(null);

  const hoje = hojeIso();
  const largura = ZOOM[zoom];
  const atual = semanas.findIndex((s) => situacaoSemana(s, hoje) === "atual");
  const pausas = useMemo(() => pausasDaTurma(celulas), [celulas]);
  const resumos = useMemo(
    () => celulas.map((l) => resumoDaLinha(l, semanas, hoje)),
    [celulas, semanas, hoje],
  );
  // Nas linhas, a pausa da turma aparece como faixa (não como célula da linha); uma atividade
  // marcada na semana de pausa continua aparecendo por cima da faixa.
  const visiveisPorLinha = useMemo(
    () => celulas.map((l) => l.map((t, s) => (pausas.get(s) === t ? "" : t))),
    [celulas, pausas],
  );
  // Trechos por família: aulas ao vivo e offline seguidas formam uma barra só.
  const segmentos = useMemo(
    () => visiveisPorLinha.map((l) => segmentosDaLinha(l.map(familiaCronograma))),
    [visiveisPorLinha],
  );
  const segPausas = useMemo(
    () => segmentosDaLinha(semanas.map((s) => pausas.get(s.indice) ?? "")),
    [semanas, pausas],
  );

  // Equipe e link do Moodle da turma exibida (a equipe é por turma, mesmo nas espelhadas).
  const docentesPor = useMemo(() => {
    const mapa = new Map<string, Docente[]>();
    const dados = equipe.dados;
    if (!dados) return mapa;
    const pessoas = new Map(dados.docentes.map((d) => [d.id, d]));
    for (const v of [...dados.vinculos].sort((a, b) => a.ordem - b.ordem)) {
      const p = pessoas.get(v.docente_id);
      if (v.turma_id !== turma.id || !p) continue;
      mapa.set(v.disciplina_codigo, [...(mapa.get(v.disciplina_codigo) ?? []), p]);
    }
    return mapa;
  }, [equipe.dados, turma.id]);
  const ofertaDe = (codigo: string | null) =>
    codigo
      ? equipe.dados?.ofertas.find((o) => o.turma_id === turma.id && o.disciplina_codigo === codigo)
      : undefined;

  // Abre já mostrando a semana atual.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao abrir e ao mudar o zoom.
  useEffect(() => {
    irParaHoje();
  }, [zoom]);

  useEffect(() => {
    const fechar = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberta(null);
    };
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  }, []);

  function irParaHoje() {
    const q = quadro.current;
    const c = colunaHoje.current;
    if (q && c) q.scrollLeft = Math.max(0, c.offsetLeft - q.clientWidth / 2);
  }

  const meses = useMemo(() => {
    const faixas: { chave: string; rotulo: string; semanas: number }[] = [];
    for (const s of semanas) {
      const [a, m] = s.inicio.split("-");
      const chave = `${a}-${m}`;
      const ultima = faixas[faixas.length - 1];
      if (ultima?.chave === chave) ultima.semanas++;
      else faixas.push({ chave, rotulo: `${MESES[Number(m) - 1]} ${a}`, semanas: 1 });
    }
    return faixas;
  }, [semanas]);

  const marcos = useMemo(() => {
    const lista: { semana: number; tipo: string; linha: number }[] = [];
    segmentos.forEach((segs, i) => {
      for (const sg of segs) {
        if (["AV", "REC", "NP", "NF"].includes(sg.tipo) && sg.inicio >= Math.max(atual, 0))
          lista.push({ semana: sg.inicio, tipo: sg.tipo, linha: i });
      }
    });
    return lista.sort((a, b) => a.semana - b.semana).slice(0, 6);
  }, [segmentos, atual]);

  const visiveis = linhas
    .map((l, i) => ({ l, i }))
    .filter(({ i }) => filtro === "todas" || resumos[i]?.situacao === filtro);

  const primeira = semanas[0];
  const ultima = semanas[semanas.length - 1];
  const progresso =
    atual >= 0 ? (atual + 0.5) / semanas.length : primeira && hoje < primeira.inicio ? 0 : 1;

  const rotuloLinha = (i: number) => linhas[i]?.disciplina_codigo ?? linhas[i]?.titulo ?? "";

  function pressionarCelula(i: number, s: number) {
    // Pausas (férias, feriado, recesso) valem para a turma inteira e não apagam atividades.
    const pausa = ehPausa(pincel);
    ed.iniciarArraste(i, s, pausa, pausa);
  }

  function pressionarPausa(s: number) {
    if (pincel && !ehPausa(pincel)) {
      ed.setErro("Na faixa de pausas use Férias/feriado, Recesso ou Apagar.");
      return;
    }
    ed.setErro(null);
    // Apagar aqui só tira pausas: as atividades das disciplinas ficam.
    ed.iniciarArraste(0, s, true, true);
  }

  function entrarPausa(s: number) {
    ed.continuarArraste(0, s);
  }

  const classeSemana = (s: number) =>
    [
      s === atual ? "tl-hoje" : "",
      atual >= 0 && s < atual ? "tl-passada" : "",
      (semanas[s]?.inicio.slice(8) ?? "99") <= "07" ? "tl-mes" : "",
      pausas.has(s) ? `tl-faixa tl-faixa-${pausas.get(s)?.toLowerCase()}` : "",
    ]
      .filter(Boolean)
      .join(" ");

  const linhaAberta = aberta === null ? null : linhas[aberta];
  const resumoAberto = aberta === null ? null : resumos[aberta];

  return (
    <div className="tl">
      {irmas.length > 0 && (
        <p className="tl-aviso">
          Cronograma compartilhado com {irmas.map((t) => t.nome ?? t.id).join(" e ")}: as alterações
          valem para {irmas.length > 1 ? "todas" : "as duas"}.
        </p>
      )}

      <section className="tl-cartoes">
        <div className="tl-cartao">
          <span className="tl-cartao-titulo">Andamento do curso</span>
          <strong className="tl-cartao-valor">
            {atual >= 0
              ? `Semana ${atual + 1} de ${semanas.length}`
              : progresso === 0
                ? "Ainda não começou"
                : "Encerrado"}
          </strong>
          <div
            className="tl-progresso"
            role="progressbar"
            aria-valuenow={Math.round(progresso * 100)}
          >
            <span style={{ width: `${progresso * 100}%` }} />
          </div>
          <span className="tl-cartao-rodape">
            {primeira && fmtData(primeira.inicio)} → {ultima && fmtData(ultima.fim)}
          </span>
        </div>
        <div className="tl-cartao">
          <span className="tl-cartao-titulo">
            Nesta semana
            {atual >= 0 &&
              semanas[atual] &&
              ` · ${diaMes(semanas[atual].inicio)} a ${diaMes(semanas[atual].fim)}`}
          </span>
          <div className="tl-chips">
            {atual < 0 ? (
              <span className="tl-vazio">Fora do período do cronograma</span>
            ) : pausas.has(atual) ? (
              <span
                className="tl-chip"
                style={{ "--c": VISUAL[pausas.get(atual) ?? "FE"]?.cor } as CSSProperties}
              >
                {VISUAL[pausas.get(atual) ?? "FE"]?.nome} para a turma
              </span>
            ) : (
              celulas.flatMap((l, i) => {
                const t = l[atual];
                const v = t ? VISUAL[t] : undefined;
                return v
                  ? [
                      <button
                        key={rotuloLinha(i)}
                        type="button"
                        className="tl-chip"
                        style={{ "--c": v.cor } as CSSProperties}
                        onClick={() => setAberta(i)}
                      >
                        <b>{rotuloLinha(i)}</b> {v.nome}
                      </button>,
                    ]
                  : [];
              })
            )}
            {atual >= 0 && !pausas.has(atual) && celulas.every((l) => !l[atual]) && (
              <span className="tl-vazio">Nenhuma atividade</span>
            )}
          </div>
        </div>
        <div className="tl-cartao">
          <span className="tl-cartao-titulo">Próximos marcos</span>
          <ul className="tl-marcos">
            {marcos.length === 0 && <li className="tl-vazio">Nenhum marco pela frente</li>}
            {marcos.map((m) => {
              const v = VISUAL[m.tipo];
              const s = semanas[m.semana];
              return (
                <li key={`${m.linha}-${m.tipo}-${m.semana}`}>
                  <span className="tl-marcos-data">{s && diaMes(s.inicio)}</span>
                  <span className="tl-ponto" style={{ background: v?.cor }} />
                  <button type="button" className="tl-link" onClick={() => setAberta(m.linha)}>
                    <b>{rotuloLinha(m.linha)}</b> {v?.nome}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <div className="tl-barra">
        <div className="tl-paleta" role="toolbar" aria-label="Atividade a aplicar">
          {ORDEM_PALETA.map((codigo) => {
            const v = VISUAL[codigo];
            if (!v) return null;
            return (
              <button
                key={codigo}
                type="button"
                aria-pressed={pincel === codigo}
                className={pincel === codigo ? "ativo" : undefined}
                onClick={() => ed.setPincel(codigo)}
                title={`${v.nome} (${codigo})${v.forma === "pausa" ? " — vale para a turma inteira" : ""}`}
              >
                <span
                  className={`tl-amostra tl-amostra-${v.forma}`}
                  style={{ "--c": v.cor } as CSSProperties}
                />
                {v.nome}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={pincel === ""}
            className={pincel === "" ? "ativo" : undefined}
            onClick={() => ed.setPincel("")}
          >
            <span className="tl-amostra tl-amostra-borracha" />
            Apagar
          </button>
        </div>
        <div className="tl-acoes">
          <button
            type="button"
            className="tl-icone"
            onClick={ed.desfazer}
            disabled={!ed.podeDesfazer}
            title="Desfazer (Ctrl+Z)"
          >
            ↶
          </button>
          <button
            type="button"
            className="tl-icone"
            onClick={ed.refazer}
            disabled={!ed.podeRefazer}
            title="Refazer (Ctrl+Y)"
          >
            ↷
          </button>
          <button
            type="button"
            className="tl-secundario"
            onClick={ed.descartar}
            disabled={!ed.sujo || ed.salvando}
          >
            Descartar
          </button>
          <button
            type="button"
            className="tl-primario"
            onClick={ed.salvar}
            disabled={!ed.sujo || ed.salvando}
          >
            {ed.salvando ? "Salvando…" : ed.sujo ? "Salvar alterações" : "Tudo salvo"}
          </button>
        </div>
      </div>

      <div className="tl-barra tl-barra-fina">
        <div className="tl-segmentos" role="tablist" aria-label="Filtrar disciplinas">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filtro === f.id}
              className={filtro === f.id ? "ativo" : undefined}
              onClick={() => setFiltro(f.id)}
            >
              {f.rotulo}
              <small>
                {f.id === "todas"
                  ? linhas.length
                  : resumos.filter((r) => r.situacao === f.id).length}
              </small>
            </button>
          ))}
        </div>
        <span className="tl-dica">
          Arraste nas linhas para pintar. Férias, feriados e recessos valem para a turma inteira.
        </span>
        <div className="tl-segmentos" role="tablist" aria-label="Zoom">
          {(Object.keys(ZOOM) as Zoom[]).map((z) => (
            <button
              key={z}
              type="button"
              role="tab"
              aria-selected={zoom === z}
              className={zoom === z ? "ativo" : undefined}
              onClick={() => setZoom(z)}
            >
              {z === "compacto" ? "Compacto" : z === "normal" ? "Normal" : "Amplo"}
            </button>
          ))}
        </div>
        <button type="button" className="tl-secundario" onClick={irParaHoje} disabled={atual < 0}>
          Hoje
        </button>
      </div>
      {ed.erro && <p className="erro">{ed.erro}</p>}

      <div className="tl-quadro" ref={quadro} style={{ "--sem": `${largura}px` } as CSSProperties}>
        <table className="tl-tabela">
          <thead>
            <tr>
              <th className="tl-lado tl-canto" rowSpan={2}>
                <strong>{turma.nome ?? turma.id}</strong>
                <span>
                  {linhas.length} linhas · {semanas.length} semanas
                </span>
              </th>
              {meses.map((m) => (
                <th key={m.chave} colSpan={m.semanas} className="tl-mes-cab">
                  <span>{m.semanas >= 3 || largura >= 26 ? m.rotulo : m.rotulo.slice(0, 3)}</span>
                </th>
              ))}
            </tr>
            <tr>
              {semanas.map((s) => (
                <th
                  key={s.indice}
                  ref={s.indice === atual ? colunaHoje : undefined}
                  className={`tl-sem-cab ${classeSemana(s.indice)}`}
                  title={`Semana ${s.indice + 1}: ${fmtData(s.inicio)} a ${fmtData(s.fim)}`}
                >
                  {s.indice === atual ? (
                    <span className="tl-badge-hoje">{largura >= 26 ? "Hoje" : "●"}</span>
                  ) : (
                    s.inicio.slice(8)
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="tl-pausas">
              <th className="tl-lado" scope="row">
                <span className="tl-titulo">Pausas da turma</span>
                <span className="tl-sub">Férias, feriados e recessos</span>
              </th>
              {semanas.map((s) => {
                const sg = segPausas.find((x) => x.inicio <= s.indice && s.indice <= x.fim);
                return (
                  <td
                    key={s.indice}
                    className={classeSemana(s.indice)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pressionarPausa(s.indice);
                    }}
                    onMouseEnter={() => entrarPausa(s.indice)}
                  >
                    {sg && <Barra tipo={sg.tipo} seg={sg} semana={s.indice} largura={largura} />}
                  </td>
                );
              })}
            </tr>
            {visiveis.map(({ l, i }) => {
              const r = resumos[i];
              const d = l.disciplina_codigo ? ed.porCodigo.get(l.disciplina_codigo) : undefined;
              const docs = l.disciplina_codigo ? (docentesPor.get(l.disciplina_codigo) ?? []) : [];
              const periodo = r?.periodo;
              return (
                <tr
                  key={l.disciplina_codigo ?? `t:${l.titulo}`}
                  className={aberta === i ? "tl-selecionada" : undefined}
                >
                  <th className="tl-lado" scope="row">
                    <button type="button" className="tl-nome" onClick={() => setAberta(i)}>
                      <span
                        className={`tl-status tl-status-${r?.situacao}`}
                        title={r && SITUACAO[r.situacao]}
                      />
                      <span className="tl-nome-textos">
                        <span className="tl-titulo">
                          {l.disciplina_codigo && (
                            <span className="tl-cod">{l.disciplina_codigo}</span>
                          )}
                          {l.titulo}
                        </span>
                        <span className="tl-sub">
                          {periodo
                            ? `${diaMes(semanas[periodo.inicio]?.inicio ?? "")} → ${diaMesAno(semanas[periodo.fim]?.fim ?? "")}`
                            : "sem atividades"}
                          {d?.carga_horaria ? ` · ${d.carga_horaria}h` : ""}
                        </span>
                      </span>
                      <span className="tl-avatares">
                        {docs
                          .filter((p) => p.papel === "docente")
                          .slice(0, 2)
                          .map((p) => (
                            <span key={p.id} className="tl-avatar" title={p.nome}>
                              {iniciais(p.nome)}
                            </span>
                          ))}
                      </span>
                    </button>
                  </th>
                  {semanas.map((s) => {
                    const sg = segmentos[i]?.find((x) => x.inicio <= s.indice && s.indice <= x.fim);
                    const tipo = visiveisPorLinha[i]?.[s.indice] ?? "";
                    return (
                      <td
                        key={s.indice}
                        className={classeSemana(s.indice)}
                        title={
                          tipo
                            ? `${VISUAL[tipo]?.nome ?? tipo} · ${fmtData(s.inicio)} a ${fmtData(s.fim)}`
                            : `${fmtData(s.inicio)} a ${fmtData(s.fim)}`
                        }
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pressionarCelula(i, s.indice);
                        }}
                        onMouseEnter={() => ed.continuarArraste(i, s.indice)}
                      >
                        {sg && tipo && (
                          <Barra tipo={tipo} seg={sg} semana={s.indice} largura={largura} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            <tr className="tl-adicionar">
              <th className="tl-lado" scope="row">
                <select
                  value=""
                  onChange={(e) => ed.adicionar(e.target.value)}
                  aria-label="Adicionar linha"
                >
                  <option value="">＋ Adicionar disciplina ou evento…</option>
                  <option value="__evento__">Evento sem disciplina (texto livre)…</option>
                  {ed.disponiveis.map((x) => (
                    <option key={x.codigo} value={x.codigo}>
                      {x.codigo} · {x.nome}
                    </option>
                  ))}
                </select>
              </th>
              <td colSpan={semanas.length} />
            </tr>
          </tbody>
        </table>
      </div>

      <div className="tl-rodape">
        <label>
          Início
          <input type="date" value={ed.inicio} onChange={(e) => ed.mudarInicio(e.target.value)} />
        </label>
        <label>
          Semanas
          <input
            type="number"
            min={1}
            max={260}
            value={ed.qtdSemanas}
            onChange={(e) => ed.ajustarSemanas(Number(e.target.value))}
          />
        </label>
        {ed.fora.length > 0 && (
          <span className="tl-dica">
            {ed.fora.length} evento(s) gravado(s) fora da grade serão descartados ao salvar.
          </span>
        )}
      </div>

      {linhaAberta && resumoAberto && aberta !== null && (
        <aside className="tl-painel" aria-label={`Detalhes de ${linhaAberta.titulo}`}>
          <header>
            <div>
              {linhaAberta.disciplina_codigo && (
                <span className="tl-cod">{linhaAberta.disciplina_codigo}</span>
              )}
              <h2>{linhaAberta.titulo}</h2>
              <span className={`tl-selo tl-selo-${resumoAberto.situacao}`}>
                {SITUACAO[resumoAberto.situacao]}
              </span>
            </div>
            <button
              type="button"
              className="tl-icone"
              onClick={() => setAberta(null)}
              title="Fechar (Esc)"
            >
              ✕
            </button>
          </header>
          <ol className="tl-fases">
            <Fase visual={VISUAL.AS} titulo="Aulas" faixa={resumoAberto.aulas} semanas={semanas}>
              {resumoAberto.aulas &&
                `${resumoAberto.aulas.aoVivo} ao vivo · ${resumoAberto.aulas.offline} offline`}
            </Fase>
            <Fase
              visual={VISUAL.AV}
              titulo="Avaliação"
              faixa={resumoAberto.avaliacao}
              semanas={semanas}
            />
            <Fase
              visual={VISUAL.NP}
              titulo="Nota parcial no acadêmico"
              faixa={
                resumoAberto.notaParcial[0] !== undefined
                  ? { inicio: resumoAberto.notaParcial[0], fim: resumoAberto.notaParcial[0] }
                  : null
              }
              semanas={semanas}
            />
            <Fase
              visual={VISUAL.REC}
              titulo="Recuperação"
              faixa={resumoAberto.recuperacao}
              semanas={semanas}
            />
            <Fase
              visual={VISUAL.NF}
              titulo="Nota final no acadêmico"
              faixa={
                resumoAberto.notaFinal[0] !== undefined
                  ? { inicio: resumoAberto.notaFinal[0], fim: resumoAberto.notaFinal[0] }
                  : null
              }
              semanas={semanas}
            />
          </ol>
          {linhaAberta.disciplina_codigo && (
            <section>
              <h3>Equipe</h3>
              {(docentesPor.get(linhaAberta.disciplina_codigo) ?? []).length === 0 ? (
                <p className="tl-vazio">Sem docentes cadastrados (aba Docentes e tutores).</p>
              ) : (
                <ul className="tl-equipe">
                  {(docentesPor.get(linhaAberta.disciplina_codigo) ?? []).map((p) => (
                    <li key={p.id}>
                      <span className="tl-avatar">{iniciais(p.nome)}</span>
                      <span>
                        {p.nome}
                        <small>{p.papel === "docente" ? "Docente" : "Tutor"}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {ofertaDe(linhaAberta.disciplina_codigo)?.moodle_url && (
                <a
                  className="tl-secundario tl-botao-link"
                  href={ofertaDe(linhaAberta.disciplina_codigo)?.moodle_url ?? ""}
                  target="_blank"
                  rel="noreferrer"
                >
                  Abrir no Moodle ↗
                </a>
              )}
            </section>
          )}
          <section>
            <h3>Linha no cronograma</h3>
            <div className="tl-painel-acoes">
              <button
                type="button"
                className="tl-secundario"
                onClick={() => ed.mover(aberta, -1)}
                disabled={aberta === 0}
              >
                ↑ Subir
              </button>
              <button
                type="button"
                className="tl-secundario"
                onClick={() => ed.mover(aberta, 1)}
                disabled={aberta === linhas.length - 1}
              >
                ↓ Descer
              </button>
              <button type="button" className="tl-secundario" onClick={() => ed.renomear(aberta)}>
                Renomear
              </button>
              <button
                type="button"
                className="tl-secundario tl-perigo"
                onClick={() => {
                  ed.remover(aberta);
                  setAberta(null);
                }}
              >
                Remover
              </button>
            </div>
          </section>
        </aside>
      )}
    </div>
  );
}

/**
 * Pedaço de barra numa semana. `seg` é o trecho da família (aulas ao vivo + offline formam um só):
 * as pontas arredondam no início e no fim do trecho, e a cor é a do código da semana.
 */
function Barra({
  tipo,
  seg,
  semana,
  largura,
}: {
  tipo: string;
  seg: Segmento;
  semana: number;
  largura: number;
}) {
  const v = VISUAL[tipo];
  if (!v) return <span className="tl-desconhecido">{tipo}</span>;
  const estilo = { "--c": v.cor, "--t": v.texto } as CSSProperties;
  if (v.forma === "marco") {
    return <span className={`tl-marco ${tipo === "NF" ? "tl-marco-final" : ""}`} style={estilo} />;
  }
  const ini = semana === seg.inicio;
  const fim = semana === seg.fim;
  const rotulo = ini ? rotuloQueCabe(seg.tipo, (seg.fim - seg.inicio + 1) * largura - 12) : null;
  return (
    <>
      <span
        className={`tl-pilula tl-pilula-${v.forma} ${ini ? "tl-ini" : ""} ${fim ? "tl-fim" : ""}`}
        style={estilo}
      />
      {rotulo && (
        <span
          className={`tl-rotulo ${seg.tipo === "AULAS" ? "tl-rotulo-chip" : ""}`}
          style={estilo}
        >
          {rotulo}
        </span>
      )}
    </>
  );
}

function Fase({
  visual,
  titulo,
  faixa,
  semanas,
  children,
}: {
  visual: Visual | undefined;
  titulo: string;
  faixa: { inicio: number; fim: number } | null;
  semanas: { inicio: string; fim: string }[];
  children?: ReactNode;
}) {
  const ini = faixa ? semanas[faixa.inicio] : undefined;
  const fim = faixa ? semanas[faixa.fim] : undefined;
  return (
    <li className={faixa ? undefined : "tl-fase-vazia"}>
      <span className="tl-ponto" style={{ background: visual?.cor }} />
      <div>
        <strong>{titulo}</strong>
        <span>
          {ini && fim ? `${fmtData(ini.inicio)} a ${fmtData(fim.fim)}` : "não programada"}
        </span>
        {children && <small>{children}</small>}
      </div>
    </li>
  );
}
