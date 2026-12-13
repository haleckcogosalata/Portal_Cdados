import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Portas fixas e fora da faixa padrão (5173+) para não colidir com outros projetos Vite.
// strictPort: se a porta estiver ocupada o Vite falha, em vez de pegar a próxima livre.
export const PORTA_DEV = 5290;
export const PORTA_PREVIEW = 5291;

export default defineConfig({
  plugins: [react()],
  // O .env fica na raiz do monorepo. Só variáveis com prefixo VITE_ chegam ao navegador.
  envDir: "../..",
  server: { port: PORTA_DEV, strictPort: true },
  preview: { port: PORTA_PREVIEW, strictPort: true },
});
