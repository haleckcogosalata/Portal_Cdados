import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { MultiSelecao } from "../../componentes/MultiSelecao";
import { useCarga } from "../../lib/dados";
import { supabase } from "../../lib/supabase";

interface ListaCursos {
  id: string;
  nome: string;
  cursos: string[];
}

interface Nota {
  texto: string;
  tipo: "sucesso" | "aviso";
}

const TABELA = "cdados_listas_cursos";
const LIMITE_NOME = 120;

async function carregarListas(): Promise<ListaCursos[]> {
  const { data, error } = await supabase.from(TABELA).select("id,nome,cursos").order("nome");
  if (error) throw new Error(mensagemErro(error));
  return data as ListaCursos[];
}

function mensagemErro(e: { code?: string; message: string }): string {
  if (e.code === "23505") return "Já existe uma lista com esse nome.";
  if (e.code === "42P01" || e.code === "PGRST205")
    return "As listas ainda não foram ativadas no banco (falta aplicar a migração cdados_listas_cursos).";
  return e.message;
}

const semRepetir = (itens: string[]) => [...new Set(itens)];

function mesmosCursos(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

/**
 * Listas de cursos salvas, para a opção "Por curso (lista)" da Nova coleta:
 * escolher uma lista, salvar a seleção atual como lista e abrir o gerenciador.
 */
export function ListasCursos({
  cursos,
  carregandoCursos,
  selecionados,
  aoMudar,
}: {
  cursos: string[];
  carregandoCursos: boolean;
  selecionados: string[];
  aoMudar: (cursos: string[]) => void;
}) {
  const [versao, setVersao] = useState(0);
  const listas = useCarga("listas-cursos", carregarListas, versao);
  const [listaId, setListaId] = useState("");
  const [nomeNovo, setNomeNovo] = useState<string | null>(null); // null = campo fechado
  const [gerenciando, setGerenciando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [nota, setNota] = useState<Nota | null>(null);

  const existentes = useMemo(() => new Set(cursos), [cursos]);
  const todas = listas.dados ?? [];
  const escolhida = todas.find((l) => l.id === listaId) ?? null;
  const alterada = escolhida !== null && !mesmosCursos(selecionados, escolhida.cursos);

  const recarregar = () => setVersao((v) => v + 1);

  /** Cursos da lista que ainda existem no Moodle (se a lista de cursos já carregou). */
  function validos(lista: ListaCursos): string[] {
    if (carregandoCursos || cursos.length === 0) return lista.cursos;
    return lista.cursos.filter((c) => existentes.has(c));
  }

  function escolher(id: string) {
    setListaId(id);
    setErro(null);
    setNota(null);
    setNomeNovo(null);
    const lista = todas.find((l) => l.id === id);
    if (!lista) return;
    const ok = validos(lista);
    const fora = lista.cursos.length - ok.length;
    if (fora > 0) {
      setNota({
        tipo: "aviso",
        texto: `${fora} curso(s) desta lista não existem mais no Moodle e ficaram de fora.`,
      });
    }
    aoMudar(ok);
  }

  async function salvarNova() {
    const nome = (nomeNovo ?? "").trim();
    if (!nome) return setErro("Dê um nome para a lista.");
    setErro(null);
    const { data, error } = await supabase
      .from(TABELA)
      .insert({ nome, cursos: semRepetir(selecionados) })
      .select("id")
      .single();
    if (error) return setErro(mensagemErro(error));
    setNomeNovo(null);
    setListaId(data.id as string);
    setNota({ tipo: "sucesso", texto: `Lista "${nome}" salva.` });
    recarregar();
  }

  async function salvarAlteracoes() {
    if (!escolhida) return;
    setErro(null);
    const { error } = await supabase
      .from(TABELA)
      .update({ cursos: semRepetir(selecionados), atualizado_em: new Date().toISOString() })
      .eq("id", escolhida.id);
    if (error) return setErro(mensagemErro(error));
    setNota({ tipo: "sucesso", texto: `Lista "${escolhida.nome}" atualizada.` });
    recarregar();
  }

  // Enter aqui salva a lista; sem isso ele enviaria o formulário e iniciaria a coleta.
  function teclaNome(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      salvarNova();
    } else if (e.key === "Escape") {
      setNomeNovo(null);
    }
  }

  return (
    <div className="listas-cursos">
      <label>
        Lista salva
        <select
          value={escolhida ? listaId : ""}
          onChange={(e) => escolher(e.target.value)}
          disabled={listas.carregando && todas.length === 0}
        >
          <option value="">
            {listas.carregando && todas.length === 0
              ? "Carregando listas…"
              : todas.length === 0
                ? "Nenhuma lista salva ainda"
                : "Escolher uma lista salva…"}
          </option>
          {todas.map((l) => (
            <option key={l.id} value={l.id}>
              {l.nome} ({l.cursos.length} curso{l.cursos.length === 1 ? "" : "s"})
            </option>
          ))}
        </select>
      </label>

      {nomeNovo === null ? (
        <div className="multi-acoes">
          <button
            type="button"
            className="secundario"
            disabled={selecionados.length === 0}
            title={selecionados.length === 0 ? "Marque os cursos abaixo primeiro" : undefined}
            onClick={() => {
              setErro(null);
              setNota(null);
              setNomeNovo("");
            }}
          >
            💾 Salvar seleção como nova lista
          </button>
          {alterada && (
            <button type="button" className="secundario" onClick={salvarAlteracoes}>
              Salvar alterações em “{escolhida.nome}”
            </button>
          )}
          <button type="button" className="secundario" onClick={() => setGerenciando(true)}>
            ⚙ Gerenciar listas
          </button>
        </div>
      ) : (
        <div className="linha-nome-lista">
          <input
            // biome-ignore lint/a11y/noAutofocus: o campo abre por clique do usuário, que vai digitar o nome.
            autoFocus
            maxLength={LIMITE_NOME}
            placeholder={`Nome da lista (${selecionados.length} curso${selecionados.length === 1 ? "" : "s"})`}
            aria-label="Nome da nova lista"
            value={nomeNovo}
            onChange={(e) => setNomeNovo(e.target.value)}
            onKeyDown={teclaNome}
          />
          <button type="button" onClick={salvarNova}>
            Salvar
          </button>
          <button type="button" className="secundario" onClick={() => setNomeNovo(null)}>
            Cancelar
          </button>
        </div>
      )}

      {erro && <p className="erro">{erro}</p>}
      {!erro && listas.erro && <p className="erro">{listas.erro}</p>}
      {nota && <p className={nota.tipo === "sucesso" ? "sucesso" : "resumo"}>{nota.texto}</p>}

      {gerenciando && (
        <GerenciadorListas
          listas={todas}
          cursos={cursos}
          carregandoCursos={carregandoCursos}
          aoAlterar={recarregar}
          aoFechar={() => setGerenciando(false)}
        />
      )}
    </div>
  );
}

interface Edicao {
  id: string | null; // null = lista nova
  nome: string;
  cursos: string[];
  fora: number; // cursos da lista que não existem mais no Moodle
}

/** Janela para renomear, editar os cursos, criar e remover listas. */
function GerenciadorListas({
  listas,
  cursos,
  carregandoCursos,
  aoAlterar,
  aoFechar,
}: {
  listas: ListaCursos[];
  cursos: string[];
  carregandoCursos: boolean;
  aoAlterar: () => void;
  aoFechar: () => void;
}) {
  const [renomeando, setRenomeando] = useState<{ id: string; nome: string } | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const existentes = useMemo(() => new Set(cursos), [cursos]);

  // Esc fecha a janela (ou volta, se estiver editando).
  useEffect(() => {
    function tecla(e: globalThis.KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (renomeando) setRenomeando(null);
      else if (edicao) setEdicao(null);
      else aoFechar();
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [renomeando, edicao, aoFechar]);

  async function executar(
    acao: () => PromiseLike<{ error: { code?: string; message: string } | null }>,
  ) {
    setErro(null);
    setOcupado(true);
    const { error } = await acao();
    setOcupado(false);
    if (error) {
      setErro(mensagemErro(error));
      return false;
    }
    aoAlterar();
    return true;
  }

  async function salvarNome() {
    if (!renomeando) return;
    const nome = renomeando.nome.trim();
    if (!nome) return setErro("O nome não pode ficar vazio.");
    const ok = await executar(() =>
      supabase
        .from(TABELA)
        .update({ nome, atualizado_em: new Date().toISOString() })
        .eq("id", renomeando.id),
    );
    if (ok) setRenomeando(null);
  }

  async function remover(lista: ListaCursos) {
    if (
      !window.confirm(
        `Remover a lista "${lista.nome}"?\n\nSó a lista é apagada; os cursos não mudam.`,
      )
    )
      return;
    await executar(() => supabase.from(TABELA).delete().eq("id", lista.id));
  }

  function abrirEdicao(lista: ListaCursos | null) {
    setErro(null);
    setRenomeando(null);
    if (!lista) return setEdicao({ id: null, nome: "", cursos: [], fora: 0 });
    const ok =
      carregandoCursos || cursos.length === 0
        ? lista.cursos
        : lista.cursos.filter((c) => existentes.has(c));
    setEdicao({
      id: lista.id,
      nome: lista.nome,
      cursos: ok,
      fora: lista.cursos.length - ok.length,
    });
  }

  async function salvarEdicao() {
    if (!edicao) return;
    const nome = edicao.nome.trim();
    if (!nome) return setErro("Dê um nome para a lista.");
    if (edicao.cursos.length === 0) return setErro("Marque ao menos um curso.");
    const dados = { nome, cursos: semRepetir(edicao.cursos) };
    const ok = await executar(() =>
      edicao.id === null
        ? supabase.from(TABELA).insert(dados)
        : supabase
            .from(TABELA)
            .update({ ...dados, atualizado_em: new Date().toISOString() })
            .eq("id", edicao.id),
    );
    if (ok) setEdicao(null);
  }

  function teclaRenomear(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      salvarNome();
    }
  }

  // Fora do <form> da Nova coleta: Enter nos campos daqui não pode iniciar uma coleta.
  return createPortal(
    <div className="fundo-modal">
      <div
        className="modal modal-largo"
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-listas"
      >
        {edicao ? (
          <>
            <h2 id="titulo-listas">{edicao.id === null ? "Nova lista" : "Editar lista"}</h2>
            <label>
              Nome da lista
              <input
                maxLength={LIMITE_NOME}
                value={edicao.nome}
                onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })}
              />
            </label>
            {edicao.fora > 0 && (
              <p className="resumo">
                {edicao.fora} curso(s) desta lista não existem mais no Moodle. Ao salvar, eles saem
                da lista.
              </p>
            )}
            <MultiSelecao
              rotulo="Cursos da lista"
              itens={cursos}
              carregando={carregandoCursos}
              selecionados={edicao.cursos}
              aoMudar={(c) => setEdicao({ ...edicao, cursos: c })}
            />
            {erro && <p className="erro">{erro}</p>}
            <div className="acoes-modal">
              <button type="button" onClick={salvarEdicao} disabled={ocupado}>
                {ocupado ? "Salvando…" : "Salvar lista"}
              </button>
              <button type="button" className="secundario" onClick={() => setEdicao(null)}>
                Voltar
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 id="titulo-listas">Listas de cursos salvas</h2>
            {listas.length === 0 ? (
              <p className="resumo">
                Nenhuma lista salva ainda. Crie uma aqui ou marque os cursos na Nova coleta e use
                “Salvar seleção como nova lista”.
              </p>
            ) : (
              <table className="lista-tabela tabela-listas">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Cursos</th>
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {listas.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {renomeando?.id === l.id ? (
                          <span className="linha-nome-lista">
                            <input
                              // biome-ignore lint/a11y/noAutofocus: aberto por clique em "Renomear".
                              autoFocus
                              maxLength={LIMITE_NOME}
                              aria-label={`Novo nome para ${l.nome}`}
                              value={renomeando.nome}
                              onChange={(e) => setRenomeando({ id: l.id, nome: e.target.value })}
                              onKeyDown={teclaRenomear}
                            />
                            <button type="button" onClick={salvarNome} disabled={ocupado}>
                              Salvar
                            </button>
                            <button
                              type="button"
                              className="secundario"
                              onClick={() => setRenomeando(null)}
                            >
                              Cancelar
                            </button>
                          </span>
                        ) : (
                          l.nome
                        )}
                      </td>
                      <td title={l.cursos.join("\n")}>{l.cursos.length}</td>
                      <td className="acoes-lista">
                        {renomeando?.id !== l.id && (
                          <>
                            <button
                              type="button"
                              className="link"
                              onClick={() => {
                                setErro(null);
                                setRenomeando({ id: l.id, nome: l.nome });
                              }}
                            >
                              Renomear
                            </button>
                            <button type="button" className="link" onClick={() => abrirEdicao(l)}>
                              Editar cursos
                            </button>
                            <button
                              type="button"
                              className="link perigo"
                              disabled={ocupado}
                              onClick={() => remover(l)}
                            >
                              Remover
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {erro && <p className="erro">{erro}</p>}
            <div className="acoes-modal">
              <button type="button" onClick={() => abrirEdicao(null)}>
                ＋ Nova lista
              </button>
              <button type="button" className="secundario" onClick={aoFechar}>
                Fechar
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
