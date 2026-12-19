# Tarjetas 3D: web con three.js

Escena de las tarjetas exportada desde Blender 5.2 y reproducida con three.js + Vite.

- **Demo en vivo:** https://edgargarci.github.io/tarjetas-web/
- **Video:** [media/demo.mp4](media/demo.mp4)

## Ejecutar

```powershell
npm install
npm run dev
```

Abre http://localhost:5173. Para generar la versión de producción, usa `npm run build`; el resultado queda en `dist/`.

## Publicación

- **GitHub Pages:** cada push a `main` compila y publica el sitio con el flujo `.github/workflows/pages.yml`.
- **Vercel:** `npx vercel deploy --prod` desde esta carpeta.

La compilación usa rutas relativas (`base: './'` en `vite.config.js`), así que el mismo resultado funciona en la raíz de un dominio y en una subcarpeta como `/tarjetas-web/`.

## Interacción

1. La animación se reproduce una sola vez y termina cuando las tarjetas forman el abanico (fotograma 300 de Blender, `T_PAUSA` en `src/main.js`). Desde ahí las tarjetas quedan en el abanico, flotando suavemente; no hay botón para volver a reproducir.
2. Al hacer clic en una tarjeta, esta pasa al frente y la cámara se acerca. Las tarjetas que estaban delante de ella suben, pasan por encima del abanico y bajan a los huecos de atrás (efecto flipper); las demás avanzan.
3. **← Volver al centro** (o Esc) regresa la cámara a la vista del abanico. Los botones **‹ ›** (y las flechas del teclado) pasan a la tarjeta anterior o siguiente.

Con `?depurar` al final de la URL se cuentan los choques reales entre tarjetas: `window.escena.choques()` en la consola.

## Estructura

| Archivo | Qué es |
|---|---|
| `public/models/escena.glb` | Geometría, materiales, texturas y animación (Draco, ~1.5 MB) |
| `public/models/escena.json` | Lo que glTF no transporta: lente por fotograma, luces de área y World |
| `public/draco/` | Decodificador Draco (copiado de `three/examples/jsm/libs/draco/gltf`) |
| `src/main.js` | Carga, luces, cámara, animación y bucle de render |
| `blender/exportar_glb.py` | Script para volver a exportar desde Blender |

## Volver a exportar después de cambiar algo en Blender

Abre `blender/exportar_glb.py` en la pestaña **Scripting** de Blender y pulsa **Run Script**. Sobrescribe `escena.glb` y `escena.json`.

## Diferencias con Cycles

- **Luces:** las luces de área se recrean con `RectAreaLight`, que no proyecta sombras. Una `DirectionalLight` suave añade las sombras.
- **Tono:** Blender usa AgX con el look *Medium High Contrast*, que three.js no tiene. Se usa `NeutralToneMapping` con exposición 0.85.
- **Profundidad de campo:** no está incluida. Los datos de foco están en `escena.json` (`focusDistance`, `fstop`) por si se quiere añadir un bokeh de posprocesado.
- **Chip:** su material procedural se convirtió a color de vértice (`Chip_Color`).
- **Intensidad:** se ajusta con `AJUSTES` al principio de `src/main.js` (`exposicion`, `factorLuces`, `entorno`, `sombras`).

## Pendiente recomendado

- **Texturas:** los frentes de las tarjetas miden ~600×380 px y se verán suaves en pantallas retina. Conviene reemplazarlos por versiones de ≥2048 px y volver a exportar.
- **Navegación:** `window.escena.irA(segundos)` salta a un momento de la animación desde la consola.
