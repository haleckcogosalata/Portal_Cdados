import { useCallback, useEffect, useRef, useState } from "react";
import { fmtDataHora } from "../lib/formato";
import { supabase } from "../lib/supabase";
import type {
  Coleta as ColetaT,
  LogColeta,
  RoboStatus,
  StatusColeta,
  TipoColeta,
} from "../lib/tipos";
import { NovaColeta, ROTULO_TIPO } from "./coleta/NovaColeta";
import { VisualizadorLog } from "./coleta/VisualizadorLog";

const ROTULO_STATUS: Record<StatusColeta, string> = {
  pendente: "Na fila",
  aguardando: "Aguardando você",
  executando: "Executando",
  concluido: "Concluída",
  erro: "Com erro",
  cancelado: "Cancelada",
};

const ATIVO: StatusColeta[] = ["pendente", "aguardando", "executando"];

/** Consulta periódica; mais rápida enquanto há coleta em andamento. */
function usePolling(acao: () => Promise<void>, ms: number) {
  const ref = useRef(acao);
  ref.current = acao;
  useEffect(() => {
    ref.current();
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** "02:05" como no cronômetro da central antiga. */
function relogio(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  const m = Math.floor(s / 60);
  const horas = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return horas > 0 ? `${horas}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function Coleta() {
  const [coletas, setColetas] = useState<ColetaT[]>([]);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [robo, setRobo] = useState<RoboStatus | null>(null);
  const [agora, setAgora] = useState(Date.now());
  const [filtroStatus, setFiltroStatus] = useState("");
  const [filtroTipo, setFiltroTipo] = useState("");

  const haAtiva = coletas.some((c) => ATIVO.includes(c.status));

  const atualizar = useCallback(async () => {
    const [lista, status] = await Promise.all([
      supabase.from("cdados_jobs").select("*").order("criado_em", { ascending: false }).limit(60),
      supabase
        .from("cdados_robo_status")
        .select("visto_em,info")
        .eq("id", "principal")
        .maybeSingle(),
    ]);
    if (lista.error) return setErro(lista.error.message);
    setErro(null);
    setColetas(lista.data as ColetaT[]);
    setRobo((status.data as RoboStatus | null) ?? null);
    setAgora(Date.now());
  }, []);

  usePolling(atualizar, haAtiva ? 2000 : 6000);

  const online = robo !== null && agora - new Date(robo.visto_em).getTime() < 30_000;
  const atual = coletas.find((c) => c.id === selecionada) ?? null;
  const perguntando =
    coletas.find((c) => c.status === "aguardando" && c.resultado.pergunta) ?? null;
  const visiveis = coletas.filter(
    (c) => (!filtroStatus || c.status === filtroStatus) && (!filtroTipo || c.tipo === filtroTipo),
  );

  async function cancelar(id: string) {
    const { error } = await supabase
      .from("cdados_jobs")
      .update({ status: "cancelado" })
      .eq("id", id)
      .in("status", ATIVO);
    if (error) setErro(error.message);
    else atualizar();
  }

  async function responder(coleta: ColetaT, retomar: "sim" | "nao") {
    const { error } = await supabase
      .from("cdados_jobs")
      .update({ params: { ...coleta.params, retomar }, status: "executando" })
      .eq("id", coleta.id)
      .eq("status", "aguardando");
    if (error) setErro(error.message);
    else atualizar();
  }

  return (
    <>
      <div className="cabecalho">
        <h1>Central de coleta</h1>
        <span
          className={`selo ${online ? "ok" : "baixa"}`}
          title={robo ? `Visto em ${fmtDataHora(robo.visto_em)}` : undefined}
        >
          {online
            ? `● Robô conectado${robo?.info.ocupado ? " (executando)" : " (pronto)"}`
            : "● Robô desconectado"}
        </span>
      </div>
      {!online && (
        <p className="aviso-robo">
          O robô local não está rodando. Abra o <strong>iniciar.bat</strong> (ou{" "}
          <code>python worker.py</code>) no computador que tem as senhas do Moodle e do SIORG. Os
          pedidos ficam na fila até ele conectar.
        </p>
      )}
      {erro && <p className="erro">{erro}</p>}

      {perguntando?.resultado.pergunta && (
        <div className="fundo-modal">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="titulo-retomar">
            <h2 id="titulo-retomar">Retomar execução?</h2>
            <p>Foi encontrada uma extração incompleta para esta lista de alunos.</p>
            <p>
              <strong>
                {perguntando.resultado.pergunta.processados} de{" "}
                {perguntando.resultado.pergunta.total} alunos
              </strong>{" "}
              concluídos ({perguntando.resultado.pergunta.percentual}%).
              <br />
              Último processado: <strong>{perguntando.resultado.pergunta.ultimo}</strong>
            </p>
            <p className="resumo">Se recomeçar do zero, o progresso anterior é descartado.</p>
            <div className="acoes-modal">
              <button type="button" onClick={() => responder(perguntando, "sim")}>
                Continuar de onde parou
              </button>
              <button
                type="button"
                className="secundario"
                onClick={() => responder(perguntando, "nao")}
              >
                Recomeçar do zero
              </button>
              <button type="button" className="secundario" onClick={() => cancelar(perguntando.id)}>
                Cancelar coleta
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="duas-colunas">
        <NovaColeta
          robo={robo}
          aoCriar={(id) => {
            setSelecionada(id);
            atualizar();
          }}
        />
        <section>
          <h2>Execuções recentes</h2>
          <div className="barra">
            <select
              value={filtroStatus}
              onChange={(e) => setFiltroStatus(e.target.value)}
              aria-label="Filtrar por situação"
            >
              <option value="">Todas as situações</option>
              {(Object.keys(ROTULO_STATUS) as StatusColeta[]).map((s) => (
                <option key={s} value={s}>
                  {ROTULO_STATUS[s]}
                </option>
              ))}
            </select>
            <select
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
              aria-label="Filtrar por tipo"
            >
              <option value="">Todos os tipos</option>
              {(Object.keys(ROTULO_TIPO) as TipoColeta[]).map((t) => (
                <option key={t} value={t}>
                  {ROTULO_TIPO[t]}
                </option>
              ))}
            </select>
          </div>
          <ul className="coletas">
            {visiveis.length === 0 && <li className="vazio">Nenhuma coleta encontrada.</li>}
            {visiveis.map((c) => (
              <li key={c.id} className={c.id === selecionada ? "ativa" : undefined}>
                <button type="button" className="linha-coleta" onClick={() => setSelecionada(c.id)}>
                  <span className={`selo st-${c.status}`}>{ROTULO_STATUS[c.status]}</span>
                  <strong>{ROTULO_TIPO[c.tipo]}</strong>
                  {c.params.simular === true && <span className="selo">teste</span>}
                  <small>{fmtDataHora(c.criado_em)}</small>
                  {ATIVO.includes(c.status) && <Barra coleta={c} agora={agora} compacta />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {atual && <Detalhe coleta={atual} agora={agora} aoCancelar={() => cancelar(atual.id)} />}
    </>
  );
}

function Barra({
  coleta,
  agora,
  compacta = false,
}: {
  coleta: ColetaT;
  agora: number;
  compacta?: boolean;
}) {
  const pct = Math.round(coleta.progresso * 100);
  const decorrido = coleta.iniciado_em
    ? (agora - new Date(coleta.iniciado_em).getTime()) / 1000
    : 0;
  const restante =
    coleta.progresso > 0.03 ? (decorrido * (1 - coleta.progresso)) / coleta.progresso : null;
  const etapa = coleta.resultado.etapa;
  return (
    <span className={compacta ? "barra-prog compacta" : "barra-prog"}>
      <progress value={pct} max={100} />
      <small>
        {coleta.status === "pendente"
          ? "Aguardando o robô…"
          : coleta.status === "aguardando"
            ? "Aguardando a sua resposta…"
            : `${etapa ? `${etapa} · ` : ""}${pct}%`}
        {coleta.status === "executando" &&
          ` · Tempo: ${relogio(decorrido)} | Estimativa de conclusão: ${restante !== null ? relogio(restante) : "--:--"}`}
      </small>
    </span>
  );
}

function Detalhe({
  coleta,
  agora,
  aoCancelar,
}: {
  coleta: ColetaT;
  agora: number;
  aoCancelar: () => void;
}) {
  const [logs, setLogs] = useState<LogColeta[]>([]);
  const ultimo = useRef(0);
  const idAtual = useRef(coleta.id);

  // Nova coleta selecionada: recomeça o log.
  useEffect(() => {
    idAtual.current = coleta.id;
    ultimo.current = 0;
    setLogs([]);
  }, [coleta.id]);

  const ativa = ATIVO.includes(coleta.status);
  const buscar = useCallback(async () => {
    const id = coleta.id;
    const { data } = await supabase
      .from("cdados_job_logs")
      .select("id,job_id,nivel,mensagem,contexto,criado_em")
      .eq("job_id", id)
      .gt("id", ultimo.current)
      .order("id")
      .limit(1000);
    if (idAtual.current !== id || !data || data.length === 0) return;
    ultimo.current = (data[data.length - 1] as LogColeta).id;
    setLogs((anteriores) => [...anteriores, ...(data as LogColeta[])]);
  }, [coleta.id]);

  usePolling(buscar, ativa ? 2000 : 15000);
  // Uma última leitura quando a coleta termina, para não perder as linhas finais.
  useEffect(() => {
    if (!ativa) buscar();
  }, [ativa, buscar]);

  const duracao = coleta.iniciado_em
    ? ((coleta.finalizado_em ? new Date(coleta.finalizado_em).getTime() : agora) -
        new Date(coleta.iniciado_em).getTime()) /
      1000
    : null;
  const r = coleta.resultado;

  return (
    <section className="detalhe-coleta">
      <div className="cabecalho">
        <h2>
          {ROTULO_TIPO[coleta.tipo]}{" "}
          <span className={`selo st-${coleta.status}`}>{ROTULO_STATUS[coleta.status]}</span>
        </h2>
        {ativa && (
          <button type="button" className="parar" onClick={aoCancelar}>
            ⏹ Interromper execução
          </button>
        )}
      </div>
      {ativa && <Barra coleta={coleta} agora={agora} />}
      <dl className="ficha-coleta">
        <dt>Criada</dt>
        <dd>{fmtDataHora(coleta.criado_em)}</dd>
        {duracao !== null && (
          <>
            <dt>Duração</dt>
            <dd>{relogio(duracao)}</dd>
          </>
        )}
        {r.moodle && (
          <>
            <dt>Moodle gravado</dt>
            <dd>
              {r.moodle.cursos} cursos · {r.moodle.notas} notas · {r.moodle.participantes}{" "}
              participantes · {r.moodle.inscricoes} inscrições · {r.moodle.sem_aluno} nomes sem
              vínculo
            </dd>
          </>
        )}
        {r.academico && (
          <>
            <dt>Acadêmico gravado</dt>
            <dd>
              {r.academico.notas} notas de {r.academico.alunos} alunos · {r.academico.falhas} falhas
              de busca
            </dd>
          </>
        )}
        {r.sheets && (
          <>
            <dt>Google Sheets</dt>
            <dd>
              {r.sheets.enviados} envio(s) concluído(s)
              {r.sheets.falhas ? ` · ${r.sheets.falhas} com falha` : ""}
            </dd>
          </>
        )}
        {coleta.erro && (
          <>
            <dt>Erro</dt>
            <dd className="erro">{coleta.erro}</dd>
          </>
        )}
      </dl>
      <VisualizadorLog
        logs={logs}
        seguir={ativa}
        nomeArquivo={`log_${coleta.tipo}_${coleta.criado_em.slice(0, 19).replace(/[-:T]/g, "")}.txt`}
      />
    </section>
  );
}
