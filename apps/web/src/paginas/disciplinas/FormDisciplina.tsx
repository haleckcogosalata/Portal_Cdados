import { type FormEvent, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { DisciplinaResumo } from "../../lib/tipos";

export function FormDisciplina({
  inicial,
  disciplinas,
  aoSalvar,
  aoFechar,
}: {
  /** Disciplina em edição; null para cadastrar uma nova. */
  inicial: DisciplinaResumo | null;
  disciplinas: DisciplinaResumo[];
  aoSalvar: () => void;
  aoFechar: () => void;
}) {
  const [codigo, setCodigo] = useState(inicial?.codigo ?? "");
  const [nome, setNome] = useState(inicial?.nome ?? "");
  const [nomeCurto, setNomeCurto] = useState(inicial?.nome_curto ?? "");
  const [carga, setCarga] = useState(inicial?.carga_horaria?.toString() ?? "");
  const [equivalente, setEquivalente] = useState(inicial?.equivalente_a ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const siglaAtual = codigo.trim().toUpperCase();
  // Quem já é a principal de outras não pode virar equivalente (não há cadeias).
  const temEquivalentes = disciplinas.some((d) => d.equivalente_a === inicial?.codigo);
  const principais = disciplinas.filter((d) => !d.equivalente_a && d.codigo !== siglaAtual);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!siglaAtual || !nome.trim()) return setErro("Informe a sigla e o nome completo.");
    const horas = carga.trim() === "" ? null : Number(carga);
    if (horas !== null && (!Number.isInteger(horas) || horas <= 0)) {
      return setErro("A carga horária deve ser um número inteiro positivo.");
    }
    if (!inicial && disciplinas.some((d) => d.codigo === siglaAtual)) {
      return setErro(`A sigla ${siglaAtual} já está cadastrada. Edite a disciplina existente.`);
    }

    setEnviando(true);
    const { error } = await supabase.rpc("cdados_salvar_disciplina", {
      p_codigo: siglaAtual,
      p_nome: nome,
      p_nome_curto: nomeCurto,
      p_carga_horaria: horas,
      p_equivalente_a: equivalente,
    });
    setEnviando(false);
    if (error) return setErro(error.message);
    aoSalvar();
    aoFechar();
  }

  return (
    <form className="cartao painel-cadastro" onSubmit={salvar}>
      <div className="cabecalho">
        <h2>{inicial ? `Editar ${inicial.codigo}` : "Nova disciplina"}</h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <div className="campos">
        <label>
          Sigla
          <input
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            disabled={inicial !== null}
            placeholder="LPRC2"
          />
        </label>
        <label>
          Nome completo
          <input value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label>
          Nome curto (opcional)
          <input value={nomeCurto} onChange={(e) => setNomeCurto(e.target.value)} />
        </label>
        <label>
          Carga horária (opcional)
          <input
            inputMode="numeric"
            value={carga}
            onChange={(e) => setCarga(e.target.value)}
            placeholder="60"
          />
        </label>
        <label>
          Equivalente a
          <select
            value={equivalente}
            onChange={(e) => setEquivalente(e.target.value)}
            disabled={temEquivalentes}
          >
            <option value="">— nenhuma (esta é a disciplina principal) —</option>
            {principais.map((d) => (
              <option key={d.codigo} value={d.codigo}>
                {d.codigo} · {d.nome}
              </option>
            ))}
          </select>
        </label>
        <p className="resumo">
          {temEquivalentes
            ? "Esta disciplina é a principal de outras, por isso não pode ser equivalente a nenhuma."
            : "Se esta disciplina é um código antigo (ou outro nome) de uma disciplina atual, escolha aqui a principal. Turmas, notas e histórico passam a usar o código da principal."}
        </p>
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
