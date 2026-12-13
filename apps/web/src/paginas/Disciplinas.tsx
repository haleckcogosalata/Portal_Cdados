import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { carregarDisciplinasCadastro, carregarTurmasCronograma } from "../lib/cadastros";
import { listar, useCarga } from "../lib/dados";
import { fmtNota } from "../lib/formato";
import { notaBaixa } from "../lib/matriz";
import { carregarOrdemCronograma } from "../lib/ordemCronograma";
import type { DisciplinaResumo, Oferta, TurmaCronograma } from "../lib/tipos";
import { FormDisciplina } from "./disciplinas/FormDisciplina";

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export const carregarDisciplinas = () =>
  listar<DisciplinaResumo>("cdados_v_disciplinas_resumo", { ordem: ["ordem", "codigo"] });

interface LinkMoodle {
  rotulo: string;
  titulo: string;
  url: string;
}

/** Links do Moodle de cada disciplina: um por turma (mais antiga primeiro) e o da recuperação FINAL. */
async function carregarLinksMoodle(): Promise<Map<string, LinkMoodle[]>> {
  const [ofertas, turmas, cadastro] = await Promise.all([
    listar<Oferta>("cdados_ofertas", { ordem: ["turma_id", "disciplina_codigo"] }),
    carregarTurmasCronograma(),
    carregarDisciplinasCadastro(),
  ]);
  const porTurma = new Map<string, TurmaCronograma>(turmas.map((t) => [t.id, t]));
  const mapa = new Map<string, LinkMoodle[]>();
  const ordenadas = ofertas
    .filter((o) => o.moodle_id_curso || o.moodle_url)
    .sort(
      (a, b) =>
        (porTurma.get(a.turma_id)?.numero ?? 0) - (porTurma.get(b.turma_id)?.numero ?? 0) ||
        a.turma_id.localeCompare(b.turma_id),
    );
  for (const o of ordenadas) {
    const t = porTurma.get(o.turma_id);
    const url = o.moodle_id_curso
      ? `https://moodle.utfpr.edu.br/course/view.php?id=${o.moodle_id_curso}`
      : (o.moodle_url ?? "");
    mapa.set(o.disciplina_codigo, [
      ...(mapa.get(o.disciplina_codigo) ?? []),
      {
        rotulo: t?.numero ? `T${t.numero}` : o.turma_id,
        titulo: `${t?.nome ?? o.turma_id}${o.nome_moodle ? ` · ${o.nome_moodle}` : ""}`,
        url,
      },
    ]);
  }
  for (const d of cadastro) {
    if (!d.rec_final_url) continue;
    mapa.set(d.codigo, [
      ...(mapa.get(d.codigo) ?? []),
      { rotulo: "Rec. FINAL", titulo: "Curso da recuperação FINAL", url: d.rec_final_url },
    ]);
  }
  return mapa;
}

export function Disciplinas() {
  const [busca, setBusca] = useState("");
  const [versao, setVersao] = useState(0);
  // undefined = formulário fechado; null = nova disciplina; objeto = edição.
  const [formulario, setFormulario] = useState<DisciplinaResumo | null | undefined>(undefined);
  const carga = useCarga("disciplinas", carregarDisciplinas, versao);
  const links = useCarga("disciplinas-moodle", carregarLinksMoodle, versao);
  const ordem = useCarga("ordem-cronograma", carregarOrdemCronograma, versao);

  // Principal -> códigos que são equivalentes a ela.
  const equivalentes = useMemo(() => {
    const mapa = new Map<string, string[]>();
    for (const d of carga.dados ?? []) {
      if (d.equivalente_a)
        mapa.set(d.equivalente_a, [...(mapa.get(d.equivalente_a) ?? []), d.codigo]);
    }
    return mapa;
  }, [carga.dados]);

  const filtradas = useMemo(() => {
    const termo = semAcento(busca.trim());
    const lista = (carga.dados ?? []).filter(
      (d) => !termo || semAcento(`${d.codigo} ${d.nome}`).includes(termo),
    );
    // Na ordem do cronograma da turma mais recente; as que não estão nele, na ordem geral do curso.
    const posicao = ordem.dados?.geral;
    return lista.sort(
      (a, b) =>
        (posicao ? posicao(a.codigo) - posicao(b.codigo) : 0) ||
        (a.ordem || 999) - (b.ordem || 999) ||
        a.codigo.localeCompare(b.codigo),
    );
  }, [carga.dados, busca, ordem.dados]);

  if (carga.erro) return <p className="erro">{carga.erro}</p>;

  return (
    <>
      <div className="cabecalho">
        <h1>Disciplinas</h1>
        {formulario === undefined && (
          <button type="button" onClick={() => setFormulario(null)}>
            ＋ Nova disciplina
          </button>
        )}
      </div>
      {formulario !== undefined && (
        <FormDisciplina
          key={formulario?.codigo ?? "nova"}
          inicial={formulario}
          disciplinas={carga.dados ?? []}
          aoSalvar={() => setVersao((v) => v + 1)}
          aoFechar={() => setFormulario(undefined)}
        />
      )}
      <div className="barra">
        <input
          type="search"
          placeholder="Buscar por código ou nome…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <span className="resumo">
          {carga.carregando ? "Carregando…" : `${filtradas.length} disciplinas`}
        </span>
      </div>
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Código</th>
              <th>Disciplina</th>
              <th>Equivalente a</th>
              <th>Moodle</th>
              <th className="num">Turmas</th>
              <th className="num">Alunos</th>
              <th className="num">Média acad.</th>
              <th className="num">Aprovados</th>
              <th className="num">Reprovados</th>
              <th className="num">Pendentes</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtradas.map((d) => (
              <tr key={d.codigo}>
                <td>
                  <Link to={`/disciplinas/${d.codigo}`}>
                    <strong>{d.codigo}</strong>
                  </Link>
                </td>
                <td>{d.nome}</td>
                <td>
                  {d.equivalente_a ? (
                    <Link to={`/disciplinas/${d.equivalente_a}`}>{d.equivalente_a}</Link>
                  ) : (
                    (equivalentes.get(d.codigo) ?? []).length > 0 && (
                      <span className="resumo">
                        principal de {(equivalentes.get(d.codigo) ?? []).join(", ")}
                      </span>
                    )
                  )}
                </td>
                <td className="moodle-links">
                  {(links.dados?.get(d.codigo) ?? []).map((l) => (
                    <a
                      key={l.rotulo}
                      href={l.url}
                      target="_blank"
                      rel="noreferrer"
                      title={l.titulo}
                      className={l.rotulo === "Rec. FINAL" ? "rec" : undefined}
                    >
                      {l.rotulo} ↗
                    </a>
                  ))}
                </td>
                <td className="num">{d.turmas || ""}</td>
                <td className="num">{d.alunos || ""}</td>
                <td className={`num ${notaBaixa(d.media_acad) ? "baixa" : ""}`}>
                  {fmtNota(d.media_acad)}
                </td>
                <td className="num">{d.aprovados || ""}</td>
                <td className="num">{d.reprovados || ""}</td>
                <td className="num">{d.pendentes || ""}</td>
                <td>
                  <button type="button" className="link" onClick={() => setFormulario(d)}>
                    Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
