import {
  ACESSO_ANTIGO_STYLE,
  DESISTENTE_STYLE,
  isDesistente,
  type RuleSet,
  STATUS_CATALOG,
  somarDias,
} from "@cdados/core";
import { type FormEvent, Fragment, memo, useDeferredValue, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { listar, useCarga } from "../lib/dados";
import {
  fmtData,
  fmtDecorrido,
  fmtNota,
  hojeIso,
  linkWhatsapp,
  periodoJanela,
} from "../lib/formato";
import { type Bloco, calcularBloco, notaBaixa } from "../lib/matriz";
import { supabase } from "../lib/supabase";
import type { Historico, Inscricao, LinhaMatriz, Oferta, TurmaDisciplina } from "../lib/tipos";

export interface TurmaInfo {
  id: string;
  periodo: string;
  numero: number | null;
  inscritos: number;
  /** Nome exibido, editável pelo usuário (ex.: "2025-2 - TURMA 6"). */
  nome: string | null;
}

/** Nome da turma para exibir; sem nome cadastrado, o identificador do Moodle. */
export function nomeTurma(t: { id: string; nome?: string | null }): string {
  return t.nome?.trim() || t.id;
}

/** Sugestão no padrão "2025-2 - TURMA 6" (o número só aparece quando conhecido). */
function nomePadrao(t: TurmaInfo): string {
  const periodo = t.periodo.replace("_", "-");
  return t.numero ? `${periodo} - TURMA ${t.numero}` : periodo;
}

interface Aluno {
  id: string;
  nome: string;
  tipo: string;
  whatsapp: string | null;
  ultimo_acesso_seg: number | null;
  ultimo_acesso_raw: string | null;
  ultimo_acesso_turma: string | null;
}

/** Resposta de cdados_matriz_turma(): a turma inteira em uma chamada. */
interface Pacote {
  disciplinas: TurmaDisciplina[];
  linhas: LinhaMatriz[];
  inscricoes: Inscricao[];
  alunos: Aluno[];
  historico: Historico[];
  regras: RuleSet | null;
}

interface ItemAluno {
  aluno: Aluno;
  situacao: string | null;
  desistente: boolean;
  /** Um bloco por disciplina, na ordem de `disciplinas`. */
  blocos: (Bloco | undefined)[];
}

/** Quantidade de tons `.tom-N` definidos em styles.css. */
const TONS = 10;

/** Cada disciplina mantém o mesmo tom (pela posição na turma), mesmo quando outras são ocultadas. */
const tomDe = (disciplinas: TurmaDisciplina[], d: TurmaDisciplina) =>
  `tom-${disciplinas.indexOf(d) % TONS}`;

const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Fim do período da disciplina: a véspera do início da avaliação (sem avaliação, o fim geral). */
function fimDasAulas(d: TurmaDisciplina): string | null {
  return d.av_inicio ? somarDias(d.av_inicio, -1) : d.fim_disciplina;
}

export function ordemTurmas(a: TurmaInfo, b: TurmaInfo): number {
  return b.periodo.localeCompare(a.periodo) || (b.numero ?? 0) - (a.numero ?? 0);
}

export const carregarTurmas = async () => {
  // A view de resumo não traz o nome: ele vem direto de cdados_turmas.
  const [resumo, nomes] = await Promise.all([
    listar<Omit<TurmaInfo, "nome">>("cdados_v_turmas_resumo", { ordem: ["id"] }),
    listar<{ id: string; nome: string | null }>("cdados_turmas", {
      colunas: "id,nome",
      ordem: ["id"],
    }),
  ]);
  const nomePorId = new Map(nomes.map((t) => [t.id, t.nome]));
  return resumo
    .filter((t) => t.inscritos > 0)
    .map((t) => ({ ...t, nome: nomePorId.get(t.id) ?? null }))
    .sort(ordemTurmas);
};

export function Turma() {
  const { turmaId } = useParams();
  const navigate = useNavigate();
  const [versao, setVersao] = useState(0);
  const [renomeando, setRenomeando] = useState(false);

  const turmas = useCarga("turmas", carregarTurmas, versao);

  if (turmas.carregando) return <p>Carregando turmas…</p>;
  if (turmas.erro) return <p className="erro">{turmas.erro}</p>;
  const lista = turmas.dados ?? [];
  if (lista.length === 0) return <p>Nenhuma turma com alunos inscritos.</p>;
  if (!turmaId) return <Navigate to={`/acompanhamento/${lista[0]?.id}`} replace />;
  const atual = lista.find((t) => t.id === turmaId);

  return (
    <>
      <div className="cabecalho">
        <h1>Acompanhamento</h1>
        {renomeando && atual ? (
          <RenomearTurma
            turma={atual}
            aoSalvar={() => {
              setRenomeando(false);
              setVersao((v) => v + 1);
            }}
            aoCancelar={() => setRenomeando(false)}
          />
        ) : (
          <>
            <select
              value={turmaId}
              onChange={(e) => navigate(`/acompanhamento/${e.target.value}`)}
              title={atual ? `Identificador no Moodle: ${atual.id}` : undefined}
            >
              {lista.map((t) => (
                <option key={t.id} value={t.id}>
                  {nomeTurma(t)} ({t.inscritos} inscritos)
                </option>
              ))}
            </select>
            {atual && (
              <button type="button" className="secundario" onClick={() => setRenomeando(true)}>
                ✎ Editar nome
              </button>
            )}
          </>
        )}
      </div>
      <Matriz turmaId={turmaId} />
    </>
  );
}

function RenomearTurma({
  turma,
  aoSalvar,
  aoCancelar,
}: {
  turma: TurmaInfo;
  aoSalvar: () => void;
  aoCancelar: () => void;
}) {
  const [nome, setNome] = useState(turma.nome ?? nomePadrao(turma));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    const { error } = await supabase
      .from("cdados_turmas")
      .update({ nome: nome.trim().replace(/\s+/g, " ") || null })
      .eq("id", turma.id);
    setEnviando(false);
    if (error) return setErro(error.message);
    aoSalvar();
  }

  return (
    <form className="renomear-turma" onSubmit={salvar}>
      <input
        value={nome}
        onChange={(e) => setNome(e.target.value)}
        placeholder={nomePadrao(turma)}
        aria-label="Nome da turma"
        // biome-ignore lint/a11y/noAutofocus: o campo abre por um clique em "Editar nome".
        autoFocus
      />
      <button type="submit" disabled={enviando}>
        {enviando ? "Salvando…" : "Salvar"}
      </button>
      <button type="button" className="secundario" onClick={aoCancelar} disabled={enviando}>
        Cancelar
      </button>
      <span className="resumo">
        Identificador no Moodle: {turma.id} (não muda). Deixe vazio para exibir só o identificador.
      </span>
      {erro && <span className="erro">{erro}</span>}
    </form>
  );
}

function Matriz({ turmaId }: { turmaId: string }) {
  const [busca, setBusca] = useState("");
  const [ocultarDesistentes, setOcultarDesistentes] = useState(false);
  const [mostrarObs, setMostrarObs] = useState(true);
  const [ocultas, setOcultas] = useState<Set<string>>(new Set());
  const [buscaDisc, setBuscaDisc] = useState("");
  const [ordem, setOrdem] = useState<Ordem>({ chave: "nome", dir: 1 });
  // A busca roda em segundo plano: digitar não trava enquanto a tabela é refiltrada.
  const buscaAtrasada = useDeferredValue(busca);

  const carga = useCarga(`matriz:${turmaId}`, async () => {
    const { data, error } = await supabase.rpc("cdados_matriz_turma", { p_turma: turmaId });
    if (error) throw new Error(error.message);
    return data as Pacote;
  });
  // Link do curso no Moodle de cada disciplina desta turma (aba Docentes e tutores).
  const ofertas = useCarga(`ofertas:${turmaId}`, () =>
    listar<Oferta>("cdados_ofertas", {
      ordem: ["disciplina_codigo"],
      filtro: (q) => q.eq("turma_id", turmaId),
    }),
  );
  const linkMoodle = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const o of ofertas.dados ?? []) {
      // Pelo id do curso, a página principal; sem id reconhecido, o link como foi cadastrado.
      const url = o.moodle_id_curso
        ? `https://moodle.utfpr.edu.br/course/view.php?id=${o.moodle_id_curso}`
        : o.moodle_url;
      if (url) mapa.set(o.disciplina_codigo, url);
    }
    return mapa;
  }, [ofertas.dados]);

  const hoje = hojeIso();

  // Todo o cálculo pesado acontece uma vez por carga; alternar filtros não o refaz.
  const tabela = useMemo(() => {
    const d = carga.dados;
    if (!d) return null;
    // Colunas na ordem das linhas do cronograma da turma (campo `ordem` da view).
    const disciplinas = [...d.disciplinas].sort((x, y) => x.ordem - y.ordem);
    const situacao = new Map(d.inscricoes.map((i) => [i.aluno_id, i.situacao]));
    const linhaDe = new Map(d.linhas.map((l) => [`${l.aluno_id}|${l.disciplina_codigo}`, l]));
    const historicoPorAluno = new Map<string, Historico[]>();
    for (const h of d.historico) {
      const lista = historicoPorAluno.get(h.aluno_id) ?? [];
      lista.push(h);
      historicoPorAluno.set(h.aluno_id, lista);
    }
    const itens: ItemAluno[] = [...d.alunos]
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
      .map((aluno) => {
        const sit = situacao.get(aluno.id) ?? null;
        const historico = historicoPorAluno.get(aluno.id) ?? [];
        return {
          aluno,
          situacao: sit,
          desistente: isDesistente(sit),
          blocos: disciplinas.map((disc) => {
            const linha = linhaDe.get(`${aluno.id}|${disc.disciplina_codigo}`);
            return linha
              ? calcularBloco({
                  turma: turmaId,
                  disciplina: disc,
                  linha,
                  situacao: sit,
                  historico,
                  regras: d.regras,
                  hoje,
                })
              : undefined;
          }),
        };
      });
    return { itens, disciplinas };
  }, [carga.dados, turmaId, hoje]);

  const ordenados = useMemo(() => {
    if (!tabela) return [];
    const indice = new Map(tabela.disciplinas.map((d, i) => [d.disciplina_codigo, i]));
    return [...tabela.itens].sort((a, b) =>
      comparar(valorOrdem(a, ordem.chave, indice), valorOrdem(b, ordem.chave, indice), ordem.dir),
    );
  }, [tabela, ordem]);

  /** Clicar no cabeçalho ordena por ele; clicar de novo inverte o sentido. */
  function ordenarPor(chave: string) {
    setOrdem((atual) =>
      atual.chave === chave ? { chave, dir: atual.dir === 1 ? -1 : 1 } : { chave, dir: 1 },
    );
  }

  if (carga.carregando) return <p>Carregando a matriz da turma…</p>;
  if (carga.erro) return <p className="erro">{carga.erro}</p>;
  if (!tabela) return null;

  const { itens, disciplinas } = tabela;
  const visiveis = disciplinas.filter((d) => !ocultas.has(d.disciplina_codigo));
  const subcolunas = mostrarObs ? 4 : 3;
  const termo = buscaAtrasada.trim().toLowerCase();
  const mostradas = itens.filter((i) => !termo || i.aluno.nome.toLowerCase().includes(termo));
  const totalVisiveis = mostradas.filter((i) => !(ocultarDesistentes && i.desistente)).length;
  // Colunas escondidas por CSS: não recria as ~9 mil células da tabela.
  const cssOcultas = [...ocultas].map((c) => `.matriz .d-${c}`).join(",");

  // Lista do filtro de disciplinas: busca por código ou nome, sem distinguir acento/caixa.
  const termoDisc = semAcento(buscaDisc.trim());
  const listadas = termoDisc
    ? disciplinas.filter((d) =>
        semAcento(`${d.disciplina_codigo} ${d.nome_curto ?? ""} ${d.nome}`).includes(termoDisc),
      )
    : disciplinas;

  function alternar(codigo: string) {
    setOcultas((atual) => {
      const novo = new Set(atual);
      if (novo.has(codigo)) novo.delete(codigo);
      else novo.add(codigo);
      return novo;
    });
  }

  /** Marca ou desmarca as disciplinas que estão na lista (todas, se não há busca). */
  function marcarListadas(marcar: boolean) {
    setOcultas((atual) => {
      const novo = new Set(atual);
      for (const d of listadas) {
        if (marcar) novo.delete(d.disciplina_codigo);
        else novo.add(d.disciplina_codigo);
      }
      return novo;
    });
  }

  return (
    <>
      {cssOcultas && <style>{`${cssOcultas}{display:none}`}</style>}
      <div className="barra">
        <input
          type="search"
          placeholder="Buscar aluno…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label className="opcao">
          <input
            type="checkbox"
            checked={ocultarDesistentes}
            onChange={(e) => setOcultarDesistentes(e.target.checked)}
          />
          Ocultar desistentes
        </label>
        <label className="opcao">
          <input
            type="checkbox"
            checked={mostrarObs}
            onChange={(e) => setMostrarObs(e.target.checked)}
          />
          Observações
        </label>
        <details className="menu-suspenso">
          <summary>
            Disciplinas ({visiveis.length}/{disciplinas.length})
          </summary>
          <div className="lista">
            <div className="filtro-disc">
              <input
                type="search"
                placeholder="Filtrar disciplinas…"
                value={buscaDisc}
                onChange={(e) => setBuscaDisc(e.target.value)}
              />
              <div className="multi-acoes">
                <button type="button" className="secundario" onClick={() => marcarListadas(true)}>
                  Marcar {termoDisc ? "filtradas" : "todas"}
                </button>
                <button type="button" className="secundario" onClick={() => marcarListadas(false)}>
                  Desmarcar {termoDisc ? "filtradas" : "todas"}
                </button>
              </div>
            </div>
            {listadas.map((d) => (
              <label key={d.disciplina_codigo} className="opcao">
                <input
                  type="checkbox"
                  checked={!ocultas.has(d.disciplina_codigo)}
                  onChange={() => alternar(d.disciplina_codigo)}
                />
                {d.disciplina_codigo} · {d.nome_curto ?? d.nome}
              </label>
            ))}
            {listadas.length === 0 && (
              <span className="resumo">Nenhuma disciplina encontrada.</span>
            )}
          </div>
        </details>
        <span className="resumo">
          {totalVisiveis} de {itens.length} alunos · hoje {fmtData(hoje)}
        </span>
      </div>

      <div className="legenda">
        {STATUS_CATALOG.filter((s) => s.produced).map((s) => (
          <span
            key={s.id}
            className="chip"
            style={{ background: s.background, color: s.foreground }}
          >
            {s.label}
          </span>
        ))}
        <span
          className="chip"
          style={{ background: DESISTENTE_STYLE.background, color: DESISTENTE_STYLE.foreground }}
        >
          Desistente
        </span>
        <span
          className="chip"
          style={{
            background: ACESSO_ANTIGO_STYLE.background,
            color: ACESSO_ANTIGO_STYLE.foreground,
          }}
        >
          Sem acesso há {ACESSO_ANTIGO_STYLE.dias}+ dias
        </span>
        <span className="chip baixa">Nota abaixo de 7</span>
      </div>

      <div className="rolagem">
        <table className={mostrarObs ? "matriz" : "matriz sem-obs"}>
          <thead>
            {/* Linha própria para os links do Moodle: ficam todos alinhados no topo, independente
                do tamanho do nome da disciplina. */}
            <tr className="linha-moodle">
              {/* Espaço vazio sobre Aluno, Status e Último acesso: os títulos ficam na última linha. */}
              <td rowSpan={3} className="fixa nome vazio" />
              <td rowSpan={3} colSpan={2} className="vazio" />
              {visiveis.map((d) => (
                <th
                  key={d.disciplina_codigo}
                  colSpan={subcolunas}
                  className={`moodle ini ${tomDe(disciplinas, d)}`}
                >
                  {linkMoodle.get(d.disciplina_codigo) ? (
                    <a
                      className="link-moodle"
                      href={linkMoodle.get(d.disciplina_codigo)}
                      target="_blank"
                      rel="noreferrer"
                      title={`Abrir ${d.disciplina_codigo} desta turma no Moodle`}
                    >
                      Moodle ↗
                    </a>
                  ) : (
                    <span className="sem-link" title="Cadastre o link em Docentes e tutores">
                      sem link
                    </span>
                  )}
                </th>
              ))}
            </tr>
            <tr className="linha-disc">
              {visiveis.map((d) => (
                <th
                  key={d.disciplina_codigo}
                  colSpan={subcolunas}
                  className={`disc ini ${tomDe(disciplinas, d)}`}
                  title={d.nome}
                >
                  <Link to={`/disciplinas/${d.disciplina_codigo}`}>
                    <strong>{d.disciplina_codigo}</strong>
                    <small>{d.nome_curto ?? d.nome}</small>
                  </Link>
                </th>
              ))}
            </tr>
            <tr>
              {visiveis.map((d) => (
                <th
                  key={d.disciplina_codigo}
                  colSpan={subcolunas}
                  className={`janela ini ${tomDe(disciplinas, d)}`}
                >
                  {/* Três períodos: aulas (até a véspera da avaliação), avaliação e recuperação
                      regular (REC do cronograma). A recuperação FINAL não está no cronograma. */}
                  <small>Disciplina: {periodoJanela(d.inicio_disciplina, fimDasAulas(d))}</small>
                  <small>Avaliação: {periodoJanela(d.av_inicio, d.av_fim)}</small>
                  <small>Recuperação: {periodoJanela(d.rec_inicio, d.rec_fim)}</small>
                </th>
              ))}
            </tr>
            <tr>
              <Ordenavel
                chave="nome"
                rotulo="Aluno"
                ordem={ordem}
                aoOrdenar={ordenarPor}
                className="sub fixa nome"
              />
              <Ordenavel
                chave="status"
                rotulo="Status"
                ordem={ordem}
                aoOrdenar={ordenarPor}
                className="sub"
              />
              <Ordenavel
                chave="acesso"
                rotulo="Último acesso"
                ordem={ordem}
                aoOrdenar={ordenarPor}
                className="sub"
              />
              {visiveis.map((d) => {
                const tom = tomDe(disciplinas, d);
                const sub = (campo: CampoBloco, rotulo: string, extra = "") => (
                  <Ordenavel
                    chave={`${d.disciplina_codigo}|${campo}`}
                    rotulo={rotulo}
                    ordem={ordem}
                    aoOrdenar={ordenarPor}
                    className={`sub ${extra} ${tom}`}
                  />
                );
                return (
                  <Fragment key={d.disciplina_codigo}>
                    {sub("avaliacao", "Moodle", "ini")}
                    {sub("posRec", "Pós-rec.")}
                    {sub("acad", "Acad.")}
                    {mostrarObs && sub("observacoes", "Obs.")}
                  </Fragment>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {ordenados.map((item) => (
              <LinhaAluno
                key={item.aluno.id}
                item={item}
                disciplinas={disciplinas}
                oculto={
                  (termo !== "" && !item.aluno.nome.toLowerCase().includes(termo)) ||
                  (ocultarDesistentes && item.desistente)
                }
              />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Ordenação pelos cabeçalhos
// ---------------------------------------------------------------------------------------------
type CampoBloco = "avaliacao" | "posRec" | "acad" | "observacoes";

/** chave: "nome", "status", "acesso" ou "CODIGO|campo" (coluna de uma disciplina). */
interface Ordem {
  chave: string;
  dir: 1 | -1;
}

function valorOrdem(
  item: ItemAluno,
  chave: string,
  indice: Map<string, number>,
): string | number | null {
  if (chave === "nome") return item.aluno.nome;
  if (chave === "status") return item.situacao ?? "Ativo";
  if (chave === "acesso") return item.aluno.ultimo_acesso_seg;
  const [codigo = "", campo] = chave.split("|") as [string, CampoBloco];
  const bloco = item.blocos[indice.get(codigo) ?? -1];
  const v = bloco?.[campo];
  if (v === undefined || v === null || v === "" || v === "*") return null;
  return campo === "observacoes" ? String(v).split("\n")[0] || null : v;
}

/** Texto em ordem alfabética, número em ordem numérica; vazios sempre no fim. */
function comparar(a: string | number | null, b: string | number | null, dir: 1 | -1): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const r =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), "pt-BR", { sensitivity: "base", numeric: true });
  return r * dir;
}

function Ordenavel({
  chave,
  rotulo,
  ordem,
  aoOrdenar,
  className,
  rowSpan,
}: {
  chave: string;
  rotulo: string;
  ordem: Ordem;
  aoOrdenar: (chave: string) => void;
  className?: string;
  rowSpan?: number;
}) {
  const ativa = ordem.chave === chave;
  return (
    <th
      className={className}
      rowSpan={rowSpan}
      aria-sort={ativa ? (ordem.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className={ativa ? "ordenar ativa" : "ordenar"}
        onClick={() => aoOrdenar(chave)}
        title="Ordenar (clique de novo para inverter)"
      >
        {rotulo}
        <span className="seta">{ativa ? (ordem.dir === 1 ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
}

/** Memorizada: só é redesenhada quando muda o próprio aluno ou se ela fica oculta/visível. */
const LinhaAluno = memo(function LinhaAluno({
  item,
  disciplinas,
  oculto,
}: {
  item: ItemAluno;
  disciplinas: TurmaDisciplina[];
  oculto: boolean;
}) {
  const { aluno: a, situacao, desistente, blocos } = item;
  const dias = a.ultimo_acesso_seg === null ? null : a.ultimo_acesso_seg / 86400;
  const acessoAntigo = dias !== null && dias >= ACESSO_ANTIGO_STYLE.dias;
  const zap = linkWhatsapp(a.whatsapp);

  return (
    <tr className={desistente ? "desistente" : undefined} hidden={oculto}>
      <th className="fixa nome" scope="row">
        <Link to={`/alunos/${a.id}`}>{a.nome}</Link>
        {a.tipo === "Servidor" && <span className="selo">Servidor</span>}
        {zap && (
          <a className="zap" href={zap} target="_blank" rel="noreferrer" title="WhatsApp">
            ☎
          </a>
        )}
      </th>
      <td className="status-aluno">{situacao ?? "Ativo"}</td>
      <td
        className="acesso"
        style={
          acessoAntigo && !desistente
            ? { background: ACESSO_ANTIGO_STYLE.background, color: ACESSO_ANTIGO_STYLE.foreground }
            : undefined
        }
        title={
          a.ultimo_acesso_raw ? `${a.ultimo_acesso_turma}: ${a.ultimo_acesso_raw}` : "Nunca acessou"
        }
      >
        {fmtDecorrido(a.ultimo_acesso_seg)}
      </td>
      {disciplinas.map((d, i) => {
        const b = blocos[i];
        const classe = `d-${d.disciplina_codigo}`;
        return (
          <Fragment key={d.disciplina_codigo}>
            <CelulaNota valor={b?.avaliacao ?? null} classe={`${classe} ini tom-${i % TONS}`} />
            <CelulaNota valor={b?.posRec ?? null} classe={classe} />
            <CelulaNota
              valor={b?.acad ?? null}
              classe={classe}
              equivalente={b?.acadEquivalente ?? null}
            />
            <td
              className={`obs ${classe}`}
              title={b?.observacoes}
              style={
                b?.status && !desistente
                  ? { background: b.status.background, color: b.status.foreground }
                  : undefined
              }
            >
              {b?.observacoes.split("\n")[0]}
            </td>
          </Fragment>
        );
      })}
    </tr>
  );
});

function CelulaNota({
  valor,
  classe,
  equivalente = null,
}: {
  valor: number | "*" | null;
  classe: string;
  /** Código da disciplina equivalente de onde veio a nota. */
  equivalente?: string | null;
}) {
  const foraEscala = typeof valor === "number" && valor > 10;
  const classes = ["nota", classe];
  if (notaBaixa(valor)) classes.push("baixa");
  if (foraEscala) classes.push("fora-escala");
  if (equivalente) classes.push("equivalente");
  const titulo = equivalente
    ? `Nota da disciplina equivalente ${equivalente}`
    : foraEscala
      ? "Nota acima de 10 no Moodle"
      : undefined;
  return (
    <td className={classes.join(" ")} title={titulo}>
      {valor === "*" ? "*" : valor === null ? "" : fmtNota(valor)}
      {equivalente && <sup>≡</sup>}
    </td>
  );
}
