import { type FormEvent, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { AlunoResumo, Inscricao } from "../../lib/tipos";

// Status da inscrição na turma (cdados_inscricoes.situacao). "Ativo" é gravado como null, igual à
// matriz da turma, que mostra "Ativo" quando a situação está vazia.
const ATIVO = "";
const STATUS = ["Desistente", "Trancado", "Cancelado"];

const vazioParaNull = (t: string) => t.trim() || null;

export function EdicaoAluno({
  aluno,
  inscricoes,
  aoSalvar,
  aoFechar,
}: {
  aluno: AlunoResumo;
  inscricoes: Inscricao[];
  aoSalvar: () => void;
  aoFechar: () => void;
}) {
  const [email, setEmail] = useState(aluno.email ?? "");
  const [whatsapp, setWhatsapp] = useState(aluno.whatsapp ?? "");
  const [cidade, setCidade] = useState(aluno.cidade ?? "");
  const [uf, setUf] = useState(aluno.uf ?? "");
  const [formacao, setFormacao] = useState(aluno.formacao ?? "");
  const [tipo, setTipo] = useState(aluno.tipo);
  const [status, setStatus] = useState<Record<string, string>>(() =>
    Object.fromEntries(inscricoes.map((i) => [i.turma_id, i.situacao ?? ATIVO])),
  );
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);

    const { error } = await supabase
      .from("cdados_alunos")
      .update({
        email: vazioParaNull(email),
        whatsapp: vazioParaNull(whatsapp),
        cidade: vazioParaNull(cidade),
        uf: vazioParaNull(uf)?.toUpperCase() ?? null,
        formacao: vazioParaNull(formacao),
        tipo,
      })
      .eq("id", aluno.id);
    if (error) {
      setEnviando(false);
      return setErro(error.message);
    }

    const alteradas = inscricoes.filter((i) => (i.situacao ?? ATIVO) !== status[i.turma_id]);
    for (const i of alteradas) {
      const { error } = await supabase
        .from("cdados_inscricoes")
        .update({ situacao: vazioParaNull(status[i.turma_id] ?? ATIVO) })
        .eq("aluno_id", aluno.id)
        .eq("turma_id", i.turma_id);
      if (error) {
        setEnviando(false);
        return setErro(`Turma ${i.turma_id}: ${error.message}`);
      }
    }

    setEnviando(false);
    aoSalvar();
    aoFechar();
  }

  return (
    <section className="cartao painel-cadastro">
      <div className="cabecalho">
        <h2>Editar aluno</h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Cancelar
        </button>
      </div>

      <form className="campos" onSubmit={salvar}>
        <label>
          E-mail
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          WhatsApp
          <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
        </label>
        <label>
          Cidade
          <input value={cidade} onChange={(e) => setCidade(e.target.value)} />
        </label>
        <label>
          UF
          <input value={uf} maxLength={2} onChange={(e) => setUf(e.target.value)} />
        </label>
        <label>
          Formação
          <input value={formacao} onChange={(e) => setFormacao(e.target.value)} />
        </label>
        <label>
          Tipo
          <select value={tipo} onChange={(e) => setTipo(e.target.value as AlunoResumo["tipo"])}>
            <option value="Comum">Comum</option>
            <option value="Servidor">Servidor</option>
          </select>
        </label>

        {inscricoes.map((i) => {
          const atual = status[i.turma_id] ?? ATIVO;
          // Situações livres vindas da planilha (ex.: "Transferido (Desistente)") continuam na lista.
          const opcoes = atual && !STATUS.includes(atual) ? [...STATUS, atual] : STATUS;
          return (
            <label key={i.turma_id}>
              Status em {i.turma_id}
              <select
                value={atual}
                onChange={(e) => setStatus((s) => ({ ...s, [i.turma_id]: e.target.value }))}
              >
                <option value={ATIVO}>Ativo</option>
                {opcoes.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          );
        })}

        <p className="resumo">
          A coleta do Moodle volta a marcar como Desistente quem aparece lá com o prefixo
          "(Desistente)" na turma mais recente.
        </p>

        <button type="submit" disabled={enviando}>
          {enviando ? "Salvando…" : "Salvar"}
        </button>
      </form>

      {erro && <p className="erro">{erro}</p>}
    </section>
  );
}
