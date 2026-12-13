import { type FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { carregarEquipe, type Equipe } from "../lib/cadastros";
import { useCarga } from "../lib/dados";
import { supabase } from "../lib/supabase";
import type { Docente, Oferta, Papel } from "../lib/tipos";

type Aba = "disciplinas" | "docente" | "tutor";

const ABAS: { id: Aba; rotulo: string }[] = [
  { id: "disciplinas", rotulo: "Por disciplina" },
  { id: "docente", rotulo: "Docentes" },
  { id: "tutor", rotulo: "Tutores" },
];

/** Quantos de cada papel a planilha previa por disciplina. */
const VAGAS: Record<Papel, number> = { docente: 3, tutor: 2 };

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function grupoWhatsapp(codigo: string | null): string | null {
  return codigo ? `https://chat.whatsapp.com/${codigo}` : null;
}

export function Docentes() {
  const [aba, setAba] = useState<Aba>("disciplinas");
  const [versao, setVersao] = useState(0);
  const carga = useCarga("equipe", carregarEquipe, versao);
  const recarregar = () => setVersao((v) => v + 1);

  return (
    <>
      <div className="cabecalho">
        <h1>Docentes e tutores</h1>
      </div>
      <div className="segmentos" role="tablist">
        {ABAS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={aba === a.id}
            className={aba === a.id ? "ativo" : undefined}
            onClick={() => setAba(a.id)}
          >
            {a.rotulo}
          </button>
        ))}
      </div>
      {carga.erro && <p className="erro">{carga.erro}</p>}
      {carga.carregando && !carga.dados && <p>Carregando…</p>}
      {carga.dados &&
        (aba === "disciplinas" ? (
          <PorDisciplina equipe={carga.dados} aoSalvar={recarregar} />
        ) : (
          <ListaPessoas key={aba} papel={aba} equipe={carga.dados} aoSalvar={recarregar} />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Por disciplina: equipe e links de cada oferta da turma
// ---------------------------------------------------------------------------

function PorDisciplina({ equipe, aoSalvar }: { equipe: Equipe; aoSalvar: () => void }) {
  const turmasComOferta = useMemo(
    () => equipe.turmas.filter((t) => equipe.ofertas.some((o) => o.turma_id === t.id)),
    [equipe],
  );
  const [turma, setTurma] = useState(turmasComOferta[0]?.id ?? "");
  const [editando, setEditando] = useState<string | null>(null);

  const pessoas = useMemo(() => new Map(equipe.docentes.map((d) => [d.id, d])), [equipe]);
  const disciplinas = useMemo(
    () => new Map(equipe.disciplinas.map((d) => [d.codigo, d])),
    [equipe],
  );

  const ofertas = useMemo(() => {
    // Na ordem das linhas do cronograma; as que não estão nele vão para o fim.
    const posicao = new Map(
      equipe.linhas
        .filter((l) => l.turma_id === turma && l.disciplina_codigo)
        .map((l) => [l.disciplina_codigo, l.posicao]),
    );
    return equipe.ofertas
      .filter((o) => o.turma_id === turma)
      .sort(
        (a, b) =>
          (posicao.get(a.disciplina_codigo) ?? 999) - (posicao.get(b.disciplina_codigo) ?? 999) ||
          a.disciplina_codigo.localeCompare(b.disciplina_codigo),
      );
  }, [equipe, turma]);

  const membros = (o: Oferta, papel: Papel) =>
    equipe.vinculos
      .filter((v) => v.turma_id === o.turma_id && v.disciplina_codigo === o.disciplina_codigo)
      .map((v) => ({ ordem: v.ordem, pessoa: pessoas.get(v.docente_id) }))
      .filter((m): m is { ordem: number; pessoa: Docente } => m.pessoa?.papel === papel)
      .sort((a, b) => a.ordem - b.ordem)
      .map((m) => m.pessoa);

  if (turmasComOferta.length === 0) {
    return (
      <p className="resumo">
        Nenhuma disciplina com turma cadastrada. Importe a planilha com{" "}
        <code>python importar_dados.py</code> ou monte o cronograma da turma.
      </p>
    );
  }

  return (
    <>
      <div className="barra">
        <label className="opcao">
          Turma
          <select
            value={turma}
            onChange={(e) => {
              setTurma(e.target.value);
              setEditando(null);
            }}
          >
            {turmasComOferta.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome ?? t.id}
              </option>
            ))}
          </select>
        </label>
        <span className="resumo">{ofertas.length} disciplinas</span>
      </div>
      <div className="rolagem simples">
        <table className="lista-tabela equipe-tabela">
          <thead>
            <tr>
              <th>Disciplina</th>
              <th>Moodle</th>
              <th>Docentes</th>
              <th>Tutores</th>
              <th>WhatsApp</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ofertas.map((o) => {
              const chave = o.disciplina_codigo;
              const d = disciplinas.get(chave);
              if (editando === chave) {
                return (
                  <tr key={chave}>
                    <td colSpan={6}>
                      <FormOferta
                        oferta={o}
                        nome={d?.nome ?? chave}
                        docentes={membros(o, "docente")}
                        tutores={membros(o, "tutor")}
                        todas={equipe.docentes}
                        aoSalvar={() => {
                          setEditando(null);
                          aoSalvar();
                        }}
                        aoFechar={() => setEditando(null)}
                      />
                    </td>
                  </tr>
                );
              }
              const zap = grupoWhatsapp(o.grupo_whatsapp);
              return (
                <tr key={chave}>
                  <td>
                    <Link to={`/disciplinas/${chave}`}>
                      <strong>{chave}</strong>
                    </Link>{" "}
                    {d?.nome}
                    {d?.rec_final_url && (
                      <>
                        {" · "}
                        <a href={d.rec_final_url} target="_blank" rel="noreferrer">
                          recuperação FINAL
                        </a>
                      </>
                    )}
                  </td>
                  <td>
                    {o.moodle_url ? (
                      <a
                        href={o.moodle_url}
                        target="_blank"
                        rel="noreferrer"
                        title={o.nome_moodle ?? ""}
                      >
                        {o.nome_abreviado ?? "abrir"}
                      </a>
                    ) : (
                      <span className="resumo">sem link</span>
                    )}
                  </td>
                  <td>{nomes(membros(o, "docente"))}</td>
                  <td>{nomes(membros(o, "tutor"))}</td>
                  <td>
                    {zap && (
                      <a href={zap} target="_blank" rel="noreferrer">
                        grupo
                      </a>
                    )}
                  </td>
                  <td>
                    <button type="button" className="link" onClick={() => setEditando(chave)}>
                      Editar
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function nomes(lista: Docente[]) {
  if (lista.length === 0) return <span className="resumo">—</span>;
  return lista.map((p, i) => (
    <span key={p.id} className={p.ativo ? undefined : "inativo"}>
      {i > 0 && <br />}
      {p.nome}
    </span>
  ));
}

export function FormOferta({
  oferta,
  nome,
  docentes,
  tutores,
  todas,
  aoSalvar,
  aoFechar,
}: {
  oferta: Oferta;
  nome: string;
  docentes: Docente[];
  tutores: Docente[];
  todas: Docente[];
  aoSalvar: () => void;
  aoFechar: () => void;
}) {
  const vagas = (papel: Papel, atuais: Docente[]) =>
    Array.from({ length: VAGAS[papel] }, (_, i) => atuais[i]?.id ?? "");
  const [url, setUrl] = useState(oferta.moodle_url ?? "");
  const [nomeMoodle, setNomeMoodle] = useState(oferta.nome_moodle ?? "");
  const [abreviado, setAbreviado] = useState(oferta.nome_abreviado ?? "");
  const [zap, setZap] = useState(oferta.grupo_whatsapp ?? "");
  const [escolha, setEscolha] = useState<Record<Papel, string[]>>({
    docente: vagas("docente", docentes),
    tutor: vagas("tutor", tutores),
  });
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Ativos, mais quem já está na disciplina (mesmo inativo, para não sumir do campo).
  const opcoes = (papel: Papel) =>
    todas.filter((p) => p.papel === papel && (p.ativo || escolha[papel].includes(p.id)));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const unicos = (ids: string[]) => [...new Set(ids.filter(Boolean))];
    // Aceita o link inteiro do grupo ou só o código.
    const codigoZap = zap.trim().replace(/^https?:\/\/chat\.whatsapp\.com\//, "");
    setEnviando(true);
    const { error } = await supabase.rpc("cdados_salvar_oferta", {
      p_turma: oferta.turma_id,
      p_disciplina: oferta.disciplina_codigo,
      p_nome_moodle: nomeMoodle,
      p_nome_abreviado: abreviado,
      p_moodle_url: url,
      p_grupo_whatsapp: codigoZap,
      p_docentes: unicos(escolha.docente),
      p_tutores: unicos(escolha.tutor),
    });
    setEnviando(false);
    if (error) return setErro(error.message);
    aoSalvar();
  }

  return (
    <form className="painel-cadastro" onSubmit={salvar}>
      <div className="cabecalho">
        <h2>
          {oferta.disciplina_codigo} · {nome}
        </h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <div className="campos">
        <label>
          Link do Moodle
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://moodle.utfpr.edu.br/course/view.php?id=…"
          />
        </label>
        <label>
          Nome do curso no Moodle
          <input value={nomeMoodle} onChange={(e) => setNomeMoodle(e.target.value)} />
        </label>
        <label>
          Nome abreviado
          <input value={abreviado} onChange={(e) => setAbreviado(e.target.value)} />
        </label>
        <label>
          Grupo do WhatsApp (link ou código)
          <input value={zap} onChange={(e) => setZap(e.target.value)} />
        </label>
        {(["docente", "tutor"] as const).flatMap((papel) =>
          escolha[papel].map((valor, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: vagas fixas (Docente 1, 2, 3; Tutor 1, 2).
            <label key={`${papel}${i}`}>
              {papel === "docente" ? "Docente" : "Tutor"} {i + 1}
              <select
                value={valor}
                onChange={(e) =>
                  setEscolha((atual) => ({
                    ...atual,
                    [papel]: atual[papel].map((v, j) => (j === i ? e.target.value : v)),
                  }))
                }
              >
                <option value="">—</option>
                {opcoes(papel).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                    {p.ativo ? "" : " (inativo)"}
                  </option>
                ))}
              </select>
            </label>
          )),
        )}
      </div>
      {erro && <p className="erro">{erro}</p>}
      <div>
        <button type="submit" disabled={enviando}>
          {enviando ? "Salvando…" : "Salvar"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Lista de docentes ou de tutores
// ---------------------------------------------------------------------------

function ListaPessoas({
  papel,
  equipe,
  aoSalvar,
}: {
  papel: Papel;
  equipe: Equipe;
  aoSalvar: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [inativos, setInativos] = useState(false);
  // undefined = formulário fechado; null = nova pessoa; objeto = edição.
  const [formulario, setFormulario] = useState<Docente | null | undefined>(undefined);
  const titulo = papel === "docente" ? "docente" : "tutor";

  // Disciplinas de cada pessoa na turma mais recente em que ela aparece.
  const disciplinasDe = useMemo(() => {
    const ordemTurma = new Map(equipe.turmas.map((t, i) => [t.id, i]));
    const mapa = new Map<string, { turma: string; codigos: string[] }>();
    for (const v of equipe.vinculos) {
      const atual = mapa.get(v.docente_id);
      const pos = ordemTurma.get(v.turma_id) ?? 999;
      if (!atual || pos < (ordemTurma.get(atual.turma) ?? 999)) {
        mapa.set(v.docente_id, { turma: v.turma_id, codigos: [v.disciplina_codigo] });
      } else if (atual.turma === v.turma_id) {
        atual.codigos.push(v.disciplina_codigo);
      }
    }
    return mapa;
  }, [equipe]);

  const lista = useMemo(() => {
    const termo = semAcento(busca.trim());
    return equipe.docentes
      .filter((p) => p.papel === papel && (inativos || p.ativo))
      .filter((p) => !termo || semAcento(`${p.nome} ${p.email ?? ""}`).includes(termo))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [equipe, papel, busca, inativos]);

  return (
    <>
      {formulario !== undefined && (
        <FormPessoa
          key={formulario?.id ?? "nova"}
          papel={papel}
          inicial={formulario}
          aoSalvar={() => {
            setFormulario(undefined);
            aoSalvar();
          }}
          aoFechar={() => setFormulario(undefined)}
        />
      )}
      <div className="barra">
        <input
          type="search"
          placeholder="Buscar por nome ou e-mail…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label className="opcao">
          <input
            type="checkbox"
            checked={inativos}
            onChange={(e) => setInativos(e.target.checked)}
          />
          Mostrar inativos
        </label>
        <span className="resumo">{lista.length}</span>
        {formulario === undefined && (
          <button type="button" onClick={() => setFormulario(null)}>
            ＋ Novo {titulo}
          </button>
        )}
      </div>
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome</th>
              <th>E-mail</th>
              <th>Disciplinas (turma mais recente)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => {
              const disc = disciplinasDe.get(p.id);
              return (
                <tr key={p.id} className={p.ativo ? undefined : "inativo"}>
                  <td>
                    {p.nome}
                    {!p.ativo && <span className="selo">inativo</span>}
                  </td>
                  <td>
                    {p.email ? (
                      <a href={`mailto:${p.email}`}>{p.email}</a>
                    ) : (
                      <span className="resumo">—</span>
                    )}
                  </td>
                  <td>
                    {disc ? (
                      <>
                        {disc.codigos.sort().join(", ")}{" "}
                        <span className="resumo">({disc.turma})</span>
                      </>
                    ) : (
                      <span className="resumo">—</span>
                    )}
                  </td>
                  <td>
                    <button type="button" className="link" onClick={() => setFormulario(p)}>
                      Editar
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FormPessoa({
  papel,
  inicial,
  aoSalvar,
  aoFechar,
}: {
  papel: Papel;
  inicial: Docente | null;
  aoSalvar: () => void;
  aoFechar: () => void;
}) {
  const [nome, setNome] = useState(inicial?.nome ?? "");
  const [email, setEmail] = useState(inicial?.email ?? "");
  const [ativo, setAtivo] = useState(inicial?.ativo ?? true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const titulo = papel === "docente" ? "docente" : "tutor";

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const dados = {
      nome: nome.trim().replace(/\s+/g, " "),
      email: email.trim() || null,
      ativo,
      papel,
    };
    if (!dados.nome) return setErro("Informe o nome.");
    setEnviando(true);
    const { error } = inicial
      ? await supabase.from("cdados_docentes").update(dados).eq("id", inicial.id)
      : await supabase.from("cdados_docentes").insert(dados);
    setEnviando(false);
    if (error) {
      return setErro(
        error.code === "23505" ? `Já existe um ${titulo} com o nome ${dados.nome}.` : error.message,
      );
    }
    aoSalvar();
  }

  async function excluir() {
    if (!inicial) return;
    const ok = window.confirm(
      `Excluir ${inicial.nome}? Ele(a) sai de todas as disciplinas em que aparece. ` +
        "Para só deixar de mostrar na lista, desmarque “Atuando no momento”.",
    );
    if (!ok) return;
    setEnviando(true);
    const { error } = await supabase.from("cdados_docentes").delete().eq("id", inicial.id);
    setEnviando(false);
    if (error) return setErro(error.message);
    aoSalvar();
  }

  return (
    <form className="cartao painel-cadastro" onSubmit={salvar}>
      <div className="cabecalho">
        <h2>{inicial ? `Editar ${titulo}` : `Novo ${titulo}`}</h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <div className="campos">
        <label>
          Nome
          <input value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label>
          E-mail
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="opcao">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
          Atuando no momento
        </label>
      </div>
      {erro && <p className="erro">{erro}</p>}
      <div className="barra">
        <button type="submit" disabled={enviando}>
          {enviando ? "Salvando…" : "Salvar"}
        </button>
        {inicial && (
          <button type="button" className="secundario" disabled={enviando} onClick={excluir}>
            Excluir
          </button>
        )}
      </div>
    </form>
  );
}
