import { defineConfig } from 'vite';

// base './': las rutas de la compilación son relativas, así el mismo resultado funciona
// en la raíz de un dominio (Vercel) y en una subcarpeta (GitHub Pages: /tarjetas-web/).
export default defineConfig({
  base: './',
});
