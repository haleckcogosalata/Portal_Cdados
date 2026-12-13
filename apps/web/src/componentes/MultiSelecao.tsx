import { useMemo, useState } from "react";

interface Props {
  rotulo: string;
  itens: string[];
  selecionados: string[];
  aoMudar: (selecionados: string[]) => void;
  carregando?: boolean;
}

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Lista pesquisável com seleção múltipla (equivalente ao multiselect da central antiga). */
export function MultiSelecao({ rotulo, itens, selecionados, aoMudar, carregando = false }: Props) {
  const [busca, setBusca] = useState("");
  const marcados = useMemo(() => new Set(selecionados), [selecionados]);
  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim());
    return termo ? itens.filter((i) => semAcento(i).includes(termo)) : itens;
  }, [itens, busca]);

  function alternar(item: string) {
    aoMudar(marcados.has(item) ? selecionados.filter((s) => s !== item) : [...selecionados, item]);
  }

  return (
    <fieldset className="multi">
      <legend>
        {rotulo}{" "}
        <small>
          ({selecionados.length} selecionado{selecionados.length === 1 ? "" : "s"})
        </small>
      </legend>
      <input
        type="search"
        placeholder="Pesquisar…"
        aria-label={`Pesquisar em ${rotulo}`}
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      <div className="multi-acoes">
        <button
          type="button"
          className="secundario"
          onClick={() => aoMudar([...new Set([...selecionados, ...visiveis])])}
        >
          Selecionar visíveis
        </button>
        <button type="button" className="secundario" onClick={() => aoMudar([])}>
          Desmarcar todos
        </button>
      </div>
      <div className="multi-lista">
        {carregando && <span className="vazio">Carregando…</span>}
        {!carregando && visiveis.length === 0 && <span className="vazio">Nada encontrado.</span>}
        {visiveis.map((item) => (
          <label key={item} className={marcados.has(item) ? "marcado" : undefined}>
            <input type="checkbox" checked={marcados.has(item)} onChange={() => alternar(item)} />
            {item}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
