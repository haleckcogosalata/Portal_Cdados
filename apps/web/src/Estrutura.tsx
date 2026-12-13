import type { Session } from "@supabase/supabase-js";
import { useEffect } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { precarregar, useCarga } from "./lib/dados";
import { supabase } from "./lib/supabase";
import { AlunoDetalhe } from "./paginas/AlunoDetalhe";
import { Alunos, carregarAlunos } from "./paginas/Alunos";
import { Coleta } from "./paginas/Coleta";
import { Comunicados } from "./paginas/Comunicados";
import { Cronograma } from "./paginas/Cronograma";
import { DisciplinaDetalhe } from "./paginas/DisciplinaDetalhe";
import { carregarDisciplinas, Disciplinas } from "./paginas/Disciplinas";
import { Docentes } from "./paginas/Docentes";
import { Ferramentas } from "./paginas/Ferramentas";
import { Inicio } from "./paginas/Inicio";
import { Relatorios } from "./paginas/Relatorios";
import { carregarTurmas, Turma } from "./paginas/Turma";
import { CadastroTurmas } from "./paginas/turmas/CadastroTurmas";

// Gerenciamento: os cadastros (que também servem para consulta), abertos numa segunda linha.
const LINKS_GERENCIAMENTO = [
  { para: "/turmas", rotulo: "Turmas" },
  { para: "/alunos", rotulo: "Alunos" },
  { para: "/disciplinas", rotulo: "Disciplinas" },
  { para: "/docentes", rotulo: "Docentes e tutores" },
] as const;

const noGerenciamento = (caminho: string) =>
  LINKS_GERENCIAMENTO.some((l) => caminho === l.para || caminho.startsWith(`${l.para}/`));

// Área à parte: coleta dos robôs e ferramentas de tratamento dos dados.
const LINKS_PROCESSAMENTO = [
  { para: "/coleta", rotulo: "Coleta" },
  { para: "/ferramentas", rotulo: "Ferramentas" },
] as const;

export function Estrutura({ sessao }: { sessao: Session }) {
  const gerenciando = noGerenciamento(useLocation().pathname);
  // O RLS deixa cada usuário ver apenas a própria linha de cdados_admins.
  const admin = useCarga("admin", async () => {
    const { data, error } = await supabase.from("cdados_admins").select("user_id").maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  });

  const liberado = admin.dados === true;
  useEffect(() => {
    // Aquece o cache para as telas abrirem já com os dados ao navegar.
    if (!liberado) return;
    precarregar("turmas", carregarTurmas);
    precarregar("alunos", carregarAlunos);
    precarregar("disciplinas", carregarDisciplinas);
  }, [liberado]);

  if (admin.carregando) return <p className="centro">Verificando acesso…</p>;

  if (!admin.dados) {
    return (
      <main className="centro">
        <div className="cartao aviso">
          <h1>Acesso não liberado</h1>
          <p>
            {sessao.user.email} não está em <code>cdados_admins</code>. Peça a um administrador para
            liberar o acesso.
          </p>
          {admin.erro && <p className="erro">{admin.erro}</p>}
          <button type="button" onClick={() => supabase.auth.signOut()}>
            Sair
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="app">
      <header className="menu">
        <strong className="marca">Portal CDADOS</strong>
        <nav aria-label="Principal">
          <NavLink to="/" end>
            Início
          </NavLink>
          <NavLink to="/acompanhamento">Acompanhamento</NavLink>
          <Link
            to="/turmas"
            className={gerenciando ? "active" : undefined}
            aria-expanded={gerenciando}
          >
            Gerenciamento <span aria-hidden="true">{gerenciando ? "▴" : "▾"}</span>
          </Link>
          <NavLink to="/cronograma">Cronograma</NavLink>
          <NavLink to="/comunicados">Comunicados</NavLink>
          <NavLink to="/relatorios">Relatórios</NavLink>
        </nav>
        <nav className="menu-processamento" aria-label="Processamento">
          <span className="menu-grupo" aria-hidden="true">
            ⚙ Processamento
          </span>
          {LINKS_PROCESSAMENTO.map((l) => (
            <NavLink key={l.para} to={l.para}>
              {l.rotulo}
            </NavLink>
          ))}
        </nav>
        <span className="usuario">{sessao.user.email}</span>
        <button type="button" className="secundario" onClick={() => supabase.auth.signOut()}>
          Sair
        </button>
        {gerenciando && (
          <nav className="submenu" aria-label="Gerenciamento">
            {LINKS_GERENCIAMENTO.map((l) => (
              <NavLink key={l.para} to={l.para}>
                {l.rotulo}
              </NavLink>
            ))}
          </nav>
        )}
      </header>
      <main className="conteudo">
        <Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/acompanhamento" element={<Turma />} />
          <Route path="/acompanhamento/:turmaId" element={<Turma />} />
          <Route path="/gerenciamento" element={<Navigate to="/turmas" replace />} />
          <Route path="/turmas" element={<CadastroTurmas />} />
          <Route path="/turmas/:turmaId" element={<CadastroTurmas />} />
          <Route path="/turmas/:turmaId/:aba" element={<CadastroTurmas />} />
          <Route path="/alunos" element={<Alunos />} />
          <Route path="/alunos/:alunoId" element={<AlunoDetalhe />} />
          <Route path="/disciplinas" element={<Disciplinas />} />
          <Route path="/disciplinas/:codigo" element={<DisciplinaDetalhe />} />
          <Route path="/cronograma" element={<Cronograma />} />
          <Route path="/cronograma/:turmaId" element={<Cronograma />} />
          <Route path="/comunicados" element={<Comunicados />} />
          <Route path="/relatorios" element={<Relatorios />} />
          <Route path="/relatorios/:relatorio" element={<Relatorios />} />
          <Route path="/docentes" element={<Docentes />} />
          <Route path="/coleta" element={<Coleta />} />
          <Route path="/ferramentas" element={<Ferramentas />} />
          <Route path="*" element={<p>Página não encontrada.</p>} />
        </Routes>
      </main>
    </div>
  );
}
