# Boceto de referencia — Compras · Solicitudes · Carriles (Claude Design)

Estos archivos son el **boceto original de Claude Design** para la pantalla de
**Solicitudes (variante Carriles / swimlanes)** del área Compras. Se guardan acá como
**referencia de calidad visual** para los pulidos sucesivos de esa pantalla, de modo que
cualquier chat futuro tenga el original y no una reinterpretación.

## Qué es y qué NO es

- **Es** la referencia de jerarquía visual, densidad de datos, indicadores, riel de carriles,
  drawer y micro-interacciones. Cuando un prompt dice *"igual al boceto"*, *"recuperar la
  riqueza del boceto"* o *"estética de Claude Design"*, se refiere a ESTOS archivos.
- **No es** código de producción. Es HTML/CSS/JS plano sin build. La implementación real vive
  en `app/dashboard/compras-a/solicitudes/` y consume los **tokens de la app** (Inter-SF, 3
  temas, utilidades semánticas `bg-surface`/`text-fg`/`text-accent`/`border-line`). **Los
  tokens de la app SIEMPRE ganan** sobre la tipografía/colores crudos del boceto.

## Estructura (espejo del paquete original)

```
compras-solicitudes-carriles/
  Compras - Solicitudes Carriles (pulido).html   ← pantalla (markup + orden de scripts)
  DESIGN_TOKENS.css                               ← tokens copy-paste (dark + light + grey)
  README.md                                       ← README original del boceto
  assets/
    boceto-c.css   ← sistema de diseño del boceto: tokens, Inter, 3 temas, componentes base
    carriles.css   ← estilos propios (panel de obras, globo, carriles, drawer)
    carriles.js    ← lógica + datos mock + render + drawer + temas
    iec-icons.js   ← set de íconos del prototipo (en producción se usa Lucide)
```

## Notas de fidelidad

- **Encoding:** los textos en español (comentarios CSS, títulos, datos mock en `carriles.js`)
  pueden tener artefactos de codificación (p. ej. `·`, `é`, `—` mal renderizados) por el
  traspaso desde el chat. **Esto NO afecta el valor de referencia**: todo el CSS funcional
  (selectores, valores, tokens), la estructura del markup y la lógica de render son ASCII y
  están intactos. La implementación de producción usa UTF-8 correcto + tokens de la app.
- **Capturas:** las PNG del paquete original (`preview.png`, `screenshots/` con los 3 temas y
  el drawer abierto) **no se pudieron guardar** (eran imágenes embebidas en el chat, no
  archivos). El handoff `docs/bocetos/HANDOFF_pulido_solicitudes_carriles.md` describe en texto
  qué muestran.
- **Variante:** este boceto es la variante **Carriles** (1 pedido = 1 fila que avanza por 4
  etapas). Existía una variante alternativa Kanban (columnas) que NO se eligió.

## Para qué sirve en cada pulido

Leer estos archivos antes de tocar la pantalla de Solicitudes para **recuperar detalle** que
la implementación haya simplificado de más: indicadores por ítem, jerarquía de color por etapa,
riel sólido/punteado, nodos ✓/hueco, globitos "Analizando"/"Esperando precios", drawer rico.
