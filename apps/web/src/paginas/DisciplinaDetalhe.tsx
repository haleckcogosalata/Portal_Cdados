import { isDesistente } from "@cdados/core";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { carregarRegrasAtivas, listar, useCarga } from "../lib/dados";
import { fmtNota, hojeIso, periodoJanela } from "../lib/formato";
import { calcularBloco, notaBaixa } from "../lib/matriz";
import type {
  DisciplinaResumo,
  Historico,
  Inscricao,
  LinhaMatriz,
  TurmaDisciplina,
} from "../lib/tipos";

export function DisciplinaDetalhe() {
  const { codigo = "" } = useParams();
  const [turmaEscolhida, setTurmaEscolhida] = useState("");
  const [busca, setBusca] = useState("");

  const base = useCarga(`disciplina:${codigo}`, async () => {
    const [resumo, ofertas] = await Promise.all([
      listar<DisciplinaResumo>("cdados_v_disciplinas_resumo", {
        ordem: ["codigo"],
        filtro: (q) => q.eq("codigo", codigo),
      }),
      listar<TurmaDisciplina>("cdados_v_turma_disciplinas", {
        ordem: ["turma_id"],
        filtro: (q) => q.eq("disciplina_codigo", codigo),
      }),
    ]);
    return {
      disciplina: resumo[0] ?? null,
      ofertas: ofertas.sort((a, b) => b.turma_id.localeCompare(a.turma_id)),
    };
  });

  const turma = turmaEscolhida || base.dados?.ofertas[0]?.turma_id || "";

  const detalhe = useCarga(`disciplina:${codigo}:${turma}`, async () => {
    if (!turma) return null;
    const [linhas, inscricoes, historico, regras] = await Promise.all([
      listar<LinhaMatriz>("cdados_v_matriz", {
        ordem: ["aluno_id"],
        filtro: (q) => q.eq("turma_id", turma).eq("disciplina_codigo", codigo),
      }),
      listar<Inscricao>("cdados_inscricoes", {
        ordem: ["aluno_id"],
        filtro: (q) => q.eq("turma_id", turma),
      }),
      listar<Historico>("cdados_v_historico", {
        ordem: ["aluno_id", "turma"],
        filtro: (q) => q.eq("disciplina_codigo", codigo),
      }),
      carregarRegrasAtivas(),
    ]);
    return { linhas, inscricoes, historico, regras };
  });

  const oferta = base.dados?.ofertas.find((o) => o.turma_id === turma) ?? null;
  const hoje = hojeIso();

  const linhas = useMemo(() => {
    const d = detalhe.dados;
    if (!d || !oferta) return [];
    const situacao = new Map(d.inscricoes.map((i) => [i.aluno_id, i.situacao]));
    return d.linhas
      .map((l) => ({
        linha: l,
        situacao: situacao.get(l.aluno_id) ?? null,
        bloco: calcularBloco({
          turma,
          disciplina: oferta,
          linha: l,
          situacao: situacao.get(l.aluno_id) ?? null,
          historico: d.historico,
          regras: d.regras,
          hoje,
        }),
      }))
      .sort((a, b) => a.linha.aluno_nome.localeCompare(b.linha.aluno_nome, "pt-BR"));
  }, [detalhe.dados, oferta, turma, hoje]);

  if (base.carregando) return <p>Carregando disciplina…</p>;
  if (base.erro) return <p className="erro">{base.erro}</p>;
  const disc = base.dados?.disciplina;
  if (!disc)
    return (
      <p>
        Disciplina não encontrada. <Link to="/disciplinas">Voltar</Link>
      </p>
    );

  const termo = busca.trim().toLowerCase();
  const visiveis = linhas.filter((l) => !termo || l.linha.aluno_nome.toLowerCase().includes(termo));
  const comAcad = linhas.filter((l) => typeof l.bloco.acad === "number");
  const media =
    comAcad.length > 0
      ? comAcad.reduce((s, l) => s + (l.bloco.acad as number), 0) / comAcad.length
      : null;
  const aprovados = comAcad.filter((l) => !notaBaixa(l.bloco.acad)).length;

  return (
    <>
      <p className="migalha">
        <Link to="/disciplinas">← Disciplinas</Link>
      </p>
      <div className="cabecalho">
        <h1>
          {disc.codigo} · {disc.nome}
        </h1>
      </div>
      {disc.equivalente_a && (
        <p className="resumo">
          Equivalente a{" "}
          <Link to={`/disciplinas/${disc.equivalente_a}`}>
            <strong>{disc.equivalente_a}</strong>
          </Link>
          : quem cursou esta disciplina tem a nota aproveitada na principal quando lhe falta a nota
          dela.
        </p>
      )}

      {base.dados?.ofertas.length === 0 ? (
        <p>Esta disciplina ainda não foi ofertada em nenhuma turma.</p>
      ) : (
        <>
          <div className="barra">
            <select value={turma} onChange={(e) => setTurmaEscolhida(e.target.value)}>
              {base.dados?.ofertas.map((o) => (
                <option key={o.turma_id} value={o.turma_id}>
                  {o.turma_id}
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="Buscar aluno…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            {oferta && (
              <span className="resumo">
                Disciplina: {periodoJanela(oferta.inicio_disciplina, oferta.fim_disciplina)} ·
                Avaliação: {periodoJanela(oferta.av_inicio, oferta.av_fim)} · Recuperação:{" "}
                {periodoJanela(oferta.rec_inicio, oferta.rec_fim)}
              </span>
            )}
          </div>

          <section className="grade pequena">
            <div className="cartao">
              <span className="rotulo">Inscritos</span>
              <strong className="valor">{linhas.length}</strong>
            </div>
            <div className="cartao">
              <span className="rotulo">Com nota no acadêmico</span>
              <strong className="valor">{comAcad.length}</strong>
            </div>
            <div className="cartao">
              <span className="rotulo">Média</span>
              <strong className="valor">{fmtNota(media) || "—"}</strong>
            </div>
            <div className="cartao">
              <span className="rotulo">Aprovados (≥ 7)</span>
              <strong className="valor">{aprovados}</strong>
            </div>
          </section>

          {detalhe.erro && <p className="erro">{detalhe.erro}</p>}
          {detalhe.carregando && <p>Carregando alunos…</p>}
          <div className="rolagem simples">
            <table className="lista-tabela">
              <thead>
                <tr>
                  <th>Aluno</th>
                  <th className="num">Moodle</th>
                  <th className="num">Pós-rec.</th>
                  <th className="num">Acadêmico</th>
                  <th>Observações</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map(({ linha, situacao, bloco }) => (
                  <tr
                    key={linha.aluno_id}
                    className={isDesistente(situacao) ? "desistente" : undefined}
                  >
                    <td>
                      <Link to={`/alunos/${linha.aluno_id}`}>{linha.aluno_nome}</Link>
                      {situacao && <span className="selo">{situacao}</span>}
                    </td>
                    <td className={`num ${notaBaixa(bloco.avaliacao) ? "baixa" : ""}`}>
                      {fmtNota(bloco.avaliacao)}
                    </td>
                    <td className={`num ${notaBaixa(bloco.posRec) ? "baixa" : ""}`}>
                      {fmtNota(bloco.posRec)}
                    </td>
                    <td className={`num ${notaBaixa(bloco.acad) ? "baixa" : ""}`}>
                      {bloco.acad === "*" ? "*" : fmtNota(bloco.acad)}
                    </td>
                    <td
                      className="obs"
                      style={
                        bloco.status && !isDesistente(situacao)
                          ? { background: bloco.status.background, color: bloco.status.foreground }
                          : undefined
                      }
                      title={bloco.observacoes}
                    >
                      {bloco.observacoes.split("\n")[0]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
