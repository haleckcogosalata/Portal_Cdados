import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { BrowserRouter } from "react-router-dom";
import { Estrutura } from "./Estrutura";
import { Login } from "./Login";
import { supabase } from "./lib/supabase";

export function App() {
  const [sessao, setSessao] = useState<Session | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSessao(data.session);
      setCarregando(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_evento, nova) => setSessao(nova));
    return () => data.subscription.unsubscribe();
  }, []);

  if (carregando) return <p className="centro">Carregando…</p>;
  if (!sessao) return <Login />;
  return (
    <BrowserRouter>
      <Estrutura sessao={sessao} />
    </BrowserRouter>
  );
}
