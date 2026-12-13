import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error("Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env da raiz do projeto.");
}

// Chave anon: pública por natureza. O que protege os dados é o RLS (só admins leem cdados_*).
export const supabase = createClient(url, anonKey);
