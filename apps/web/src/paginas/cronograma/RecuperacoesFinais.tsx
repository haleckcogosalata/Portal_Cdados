/**
 * Cadastro das datas de recuperação FINAL (RFN). É universal: não pertence a uma turma. Cada
 * disciplina de cada turma entra na primeira RFN depois do fim da sua recuperação regular (REC).
 */
import { RFN_STYLE } from "@cdados/core";
import { type FormEvent, useMemo, useState } from "react";
import { carregarDisciplinasCadastro, carregarTurmasCronograma } from "../../lib/cadastros";
import { listar, useCarga } from "../../lib/dados";
import { fmtData } from "../../lib/formato";
import { carregarOrdemCronograma } from "../../lib/ordemCronograma";
import { supabase } from "../../lib/supabase";
import type { RecuperacaoFinal } from "../../lib/tipos";

interface Leva {
  turma_id: string;
  disciplina_codigo: string;
  rec_fim: string;
  data_rfn: string | null;
}

export function RecuperacoesFinais({
  datas,
  aoMudar,
  aoFechar,
}: {
  datas: RecuperacaoFinal[];
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const [versao, setVersao] = useState(0);
  const levas = useCarga(
    "rfn-levas",
    () =>
      listar<Leva>("cdados_v_recuperacao_final_levas", {
        ordem: ["turma_id", "disciplina_codigo"],
      }),
    versao,
  );
  const turmas = useCarga("turmas-cronograma", carregarTurmasCronograma);
  const disciplinas = useCarga("disciplinas-cadastro", carregarDisciplinasCadastro);
  const ordem = useCarga("ordem-cronograma", carregarOrdemCronograma);
  const [data, setData] = useState("");
  const [descricao, setDescricao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);

  const nomeTurma = useMemo(() => {
    const m = new Map((turmas.dados ?? []).map((t) => [t.id, t.nome?.trim() || t.id]));
    return (id: string) => m.get(id) ?? id;
  }, [turmas.dados]);
  const nomeDisc = useMemo(() => {
    const m = new Map((disciplinas.dados ?? []).map((d) => [d.codigo, d.nome]));
    return (c: string) => m.get(c) ?? c;
  }, [disciplinas.dados]);

  /** Data da RFN -> turma -> disciplinas. */
  const porData = useMemo(() => {
    const mapa = new Map<string, Map<string, string[]>>();
    for (const l of levas.dados ?? []) {
      const chave = l.data_rfn ?? "";
      const turmasDaData = mapa.get(chave) ?? new Map<string, string[]>();
      turmasDaData.set(l.turma_id, [...(turmasDaData.get(l.turma_id) ?? []), l.disciplina_codigo]);
      mapa.set(chave, turmasDaData);
    }
    // Disciplinas de cada turma na ordem do cronograma dela.
    const o = ordem.dados;
    if (o)
      for (const turmasDaData of mapa.values())
        for (const [t, cods] of turmasDaData)
          cods.sort(
            (a, b) => (o.naTurma(t, a) ?? 999) - (o.naTurma(t, b) ?? 999) || a.localeCompare(b),
          );
    return mapa;
  }, [levas.dados, ordem.dados]);

  function atualizar() {
    setVersao((v) => v + 1);
    aoMudar();
  }

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!data) return setErro("Informe o prazo final.");
    if (datas.some((d) => d.data === data)) return setErro("Esse prazo já está cadastrado.");
    setEnviando(true);
    const { error } = await supabase
      .from("cdados_recuperacoes_finais")
      .insert({ data, descricao: descricao.trim() || null });
    setEnviando(false);
    if (error) return setErro(error.message);
    setData("");
    setDescricao("");
    setAberta(data);
    atualizar();
  }

  async function remover(r: RecuperacaoFinal) {
    if (!window.confirm(`Remover a recuperação final com prazo até ${fmtData(r.data)}?`)) return;
    const { error } = await supabase.from("cdados_recuperacoes_finais").delete().eq("id", r.id);
    if (error) return setErro(error.message);
    atualizar();
  }

  const contagem = (chave: string) =>
    [...(porData.get(chave)?.values() ?? [])].reduce((n, l) => n + l.length, 0);
  const pendentes = contagem("");

  return (
    <section className="cartao painel-cadastro rfn-painel">
      <div className="cabecalho">
        <h2>
          <span
            className="rfn-selo"
            style={{ background: RFN_STYLE.fundo, color: RFN_STYLE.texto }}
          >
            RFN
          </span>{" "}
          Recuperações finais
        </h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <p className="resumo">
        A data é o <strong>prazo final</strong>: a prova da recuperação final fica aberta até ela (o
        aluno pode fazer antes). Vale para todas as turmas. Cada disciplina entra na primeira
        recuperação final cujo prazo termina depois da sua recuperação regular (REC do cronograma);
        quem ainda não fez a REC fica para a próxima leva. Na grade, cada prazo vira uma coluna
        especial.
      </p>

      <form className="barra" onSubmit={adicionar}>
        <label className="opcao">
          Prazo final
          <input type="date" value={data} onChange={(e) => setData(e.target.value)} />
        </label>
        <label className="opcao rfn-descricao">
          Descrição (opcional)
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="ex.: 1ª leva de 2026"
          />
        </label>
        <button type="submit" disabled={enviando}>
          {enviando ? "Salvando…" : "＋ Registrar recuperação final"}
        </button>
      </form>
      {erro && <p className="erro">{erro}</p>}

      {datas.length === 0 ? (
        <p className="resumo">Nenhuma recuperação final cadastrada.</p>
      ) : (
        <ul className="rfn-lista">
          {datas.map((r) => {
            const grupos = porData.get(r.data);
            const n = contagem(r.data);
            return (
              <li key={r.id}>
                <div className="rfn-linha">
                  <strong>Prazo até {fmtData(r.data)}</strong>
                  {r.descricao && <span className="resumo">{r.descricao}</span>}
                  <button
                    type="button"
                    className="link"
                    onClick={() => setAberta(aberta === r.data ? null : r.data)}
                  >
                    {n} disciplina(s) em {grupos?.size ?? 0} turma(s){" "}
                    {aberta === r.data ? "▴" : "▾"}
                  </button>
                  <button type="button" className="link perigo" onClick={() => remover(r)}>
                    Remover
                  </button>
                </div>
                {aberta === r.data && grupos && (
                  <div className="rfn-turmas">
                    {[...grupos].map(([t, cods]) => (
                      <div key={t}>
                        <strong>{nomeTurma(t)}</strong>
                        <span>{cods.map((c) => `${c} · ${nomeDisc(c)}`).join("; ")}</span>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {levas.erro && <p className="erro">{levas.erro}</p>}
      {pendentes > 0 && (
        <p className="resumo">
          {pendentes} disciplina(s) com recuperação regular ainda sem recuperação final cadastrada
          depois dela (próximas levas).
        </p>
      )}
    </section>
  );
}
