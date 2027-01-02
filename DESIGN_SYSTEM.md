# Design System — Radar de Conciertos

Sistema visual **industrial minimalista monocromo** (referencia editorial Resident Advisor + precisión técnica de instrumento de radio/audio) con microinteracciones táctiles inspiradas en Balatro y una única fuente de color real en pantalla: la escala térmica cálida **Brasa** (más 3 variantes cálidas seleccionables en Ajustes: *Magma*, *Forja* y *Cobre*).

---

## 1. Principios de diseño

1. **Monocromo estructural (Stark White):** todo el chrome de interfaz —botones primarios, tabs activas, selector de alcance, controles de reproducción, inputs y navegación— es estrictamente monocromo (`#060608` / `#14141A` / `#FFFFFF`). Queda prohibido usar morado, azul o verde en elementos estructurales.
2. **El color es dato térmico:** el único color real que entra en pantalla proviene de la paleta de afinidad activa, indicando temperatura de evento, del día o nivel de señal de artista.
3. **Geometría afilada y hairlines:** esquinas secas (`radius: 3` o `4` máximo; cero tarjetas muy redondeadas ni pill buttons genéricos) y bordes nítidos de `1px`.
4. **Separación estricta de dominio:**
   - **Artistas** se valoran mediante el **Mando Vertical de Señal** en 5 estados discretos: `OFF` (`-1` / `muted`), `NEUTRO` (`0` / `neutral`), `ME VA` (`+1` / `like`), `ME FLIPA` (`+2` / `love`) y `OBSESIÓN` (`+3` / `idol`).
   - **Eventos** comunican afinidad mediante etiquetas textuales (`SIN SEÑAL`, `EN RADAR`, `PINTA BIEN`, `PLANAZO`, `IMPERDIBLE`) coloreadas con la escala térmica + icono `ⓘ` tocable para ver el desglose numérico.
   - **Intención sobre evento:** `VOY` (futuros) y `FUI` (pasados), siempre discretos y monocromos.
5. **Tacto Balatro Industrial (microinteracción, nunca ruido visual):**
   - Sacudida horizontal seca (`150ms`) al activar `OFF` (`-1`), rebote *spring* + micro-tilt en `+1/+2/+3`, destello *foil* concentrado exclusivamente en la barra térmica lateral de `4px`, vibración háptica progresiva en cada salto del fader (`expo-haptics`) y chip flotante industrial afilado (`OFF`, `ME VA`, `ME FLIPA`, `OBSESIÓN`).
   - Sin llamas parpadeantes, confeti de partículas ni fondos saturados chillones.

---

## 2. Tokens de color (`src/theme.ts` y `src/themePalettes.ts`)

### Superficies y bordes
| Token | Hex | Uso |
|---|---|---|
| `COLORS.background` | `#060608` | Lienzo base de pantallas y tab bar |
| `COLORS.surface` | `#14141A` | Tarjetas, filas de lista, inputs (contraste nítido sobre `#060608`) |
| `COLORS.surfaceElevated` | `#1D1D26` | MiniPlayer, modals, cajón de calendario, bottom sheets |
| `COLORS.border` | `#282833` | Divisores y bordes estándar `1px` |
| `COLORS.borderStrong` | `#3C3C4A` | Bordes de énfasis, separación del MiniPlayer y controles activos |

### Texto
| Token | Hex | Uso |
|---|---|---|
| `COLORS.textPrimary` | `#F4F4F6` | Títulos, artistas, fechas y texto principal |
| `COLORS.textSecondary` | `#9CA3AF` | Salas, géneros, subtítulos y metadatos |
| `COLORS.textMuted` | `#6B7280` | Iconos inactivos, horas secundarias, tabs inactivas, CTAs deshabilitados |

### Acento estructural único (Stark White)
| Token | Hex | Uso |
|---|---|---|
| `COLORS.accent` | `#FFFFFF` | CTAs activos, subrayado de `UnderlineTabs`, ventana activa de `ScopeFilterBar`, tab activa |
| `COLORS.onAccent` | `#060608` | Texto e iconos sobre fondo `#FFFFFF` |
| `COLORS.accentSoft` | `rgba(255, 255, 255, 0.10)` | Relleno sutil en estados de foco o selección monocroma |

### Escala térmica por defecto — «Brasa Calibrada» (`THERMAL`)
| Nivel | Estado interno | Etiqueta artista | Color sólido | Fondo celda calendario / día (Opción A) | Borde celda |
|---|---|---|---|---|---|
| `-1` | `muted` (`discard`) | `OFF` | `#2A2E38` *(feedback pizarra fría `#7B92B2` en badge/shake, claramente opuesto al cálido de `+3`)* | `#111218` | `#282833` |
| `0` | `neutral` | `NEUTRO` | `#64748B` *(LEDs apagados en negro carbón `#0A0A0E` + borde `#363646`)* | `#13161E` | `#262D3B` |
| `+1` | `like` (`warm`) | `ME VA` | `#EAB308` | `#261F0B` | `#6B530E` |
| `+2` | `love` (`hot`) | `ME FLIPA` | `#F95A14` | `#2E160B` | `#8A3410` |
| `+3` | `idol` (`peak`) | `OBSESIÓN` | `#FF244C` | `#330D17` | `#991834` |

> **Regla de contraste Opción A (Calendario y botón de día en Radar):** nunca usan fondo saturado al 100%; utilizan los tonos oscurecidos (`cellBg`) + borde fino `1px` (`cellBorder`) de la tabla superior para garantizar legibilidad alta del texto blanco `#F4F4F6` en todas las paletas.

### Etiquetas de afinidad de eventos (`AFFINITY_TIERS`)
| Rango de puntos | Etiqueta | Nivel térmico | Color (Brasa) |
|---|---|---|---|
| `< 15 pts` | `SIN SEÑAL` | `discard` | `#6B7280` (barra `#2A2E38`) |
| `15–54 pts` | `EN RADAR` | `neutral` | `#64748B` |
| `55–104 pts` | `PINTA BIEN` | `warm` | `#EAB308` |
| `105–219 pts` | `PLANAZO` | `hot` | `#F95A14` |
| `≥ 220 pts` | `IMPERDIBLE` | `peak` | `#FF244C` |

---

## 3. Tipografía

- **Display / Editorial (`Barlow Condensed` vía `expo-font`):**
  - `BarlowCondensed_500Medium` — subtítulos técnicos, etiquetas secundarias
  - `BarlowCondensed_600SemiBold` — tabs, filtros de alcance, etiquetas de afinidad, subtítulos de sección
  - `BarlowCondensed_700Bold` — nombres de eventos/artistas destacados, fechas, CTAs, métricas en Perfil
  - `BarlowCondensed_800ExtraBold` — títulos hero en pantallas de detalle y cabeceras principales
  - **Regla técnica React Native (Android):** al aplicar `fontFamily: FONT_FAMILIES.display*`, **no** añadir `fontWeight` numérico en el mismo estilo (provoca fallback a Roboto en Android).
- **Cuerpo y metadatos:** sans limpia de sistema (`System`).
- **Cifras alineadas:** aplicar `fontVariant: ['tabular-nums']` en horas (`21:30`), precios (`15/18 €`), distancias (`467 km`), puntos (`1400 pts`), contadores (`+4`) y días del calendario.

---

## 4. Geometría, navegación y componentes clave

- **Radios (`RADIUS`):** `xs: 2`, `sm: 3`, `md: 4`, `lg: 4`, `dot: 999` (solo puntos de estado de `4–6px`).
- **Bordes:** `1px` estándar (`COLORS.border` / `COLORS.borderStrong`).
- **Barra térmica vertical:** `4px` de ancho, primer hijo directo en tarjetas con `flexDirection: 'row'` y `overflow: 'hidden'`, flush al borde izquierdo.
- **Hero de pantallas de detalle (`DetailImmersiveHeader` + `DetailFloatingTopBar`):**
  - Altura **estrictamente unificada `252px`** (`~3:2` editorial en móvil) en las 3 pantallas (`EventDetailScreen`, `ArtistDetailScreen`, `VenueDetailScreen`), tanto en fotografía como en fallbacks geométricos y Blueprint técnico de sala.
  - El hero **scrollea integrado** con el contenido bajo `DetailFloatingTopBar` (que funde un fondo `#060608` + borde `1px` + título compacto al superar el hero).
  - Fotos estándar (`0.85 <= ratio <= 2.15`, cubriendo `1:1`, `4:3`, `3:2` y `16:9`): full-bleed `cover` con foco superior (`top: '22%'`) en cuadradas/retratos; extremos (pósters `< 0.85` o banners ultra-anchos `> 2.15`): `contain` centrado sobre aura oscurecida/difuminada para no cortar tipografía ni logos.
  - En `EventDetailScreen` mono-artista se eliminan las secciones relacionadas (*"Más fechas de..."* y *"Próximamente en..."*) para mantener la ficha enfocada y limpia.
- **Filtro acumulativo de alcance (`ScopeFilterBar` — V5):**
  - Ventana envolvente continua de `0..k` con borde derecho blanco + **micro-regla graduada técnica** de 16 intervalos en el borde inferior (sin nodos de stepper ni icono lateral).
  - Los contadores `+N` en alcances exteriores cuentan **únicamente planes calientes** (`score >= 55` o artista ídolo), siempre coloreados con la paleta térmica activa.
- **Cabecera de día en `RadarScreen` y transición de `CalendarScreen`:**
  - `CalendarScreen` abre/cierra con `animation: 'fade'` (`160ms`) como cambio de vista (zoom out del Radar).
  - En `RadarScreen`, el botón central `dayTrigger` adopta los tokens **Opción A** (`cellBg` + `cellBorder` + icono calendario térmico + fecha blanca) cuando el día tiene al menos un plan `>= PINTA BIEN` en el alcance activo; las flechas `<` `>` y `Hoy` permanecen monocromas.
  - En `CalendarScreen`, el cajón inferior de previsualización tiene `maxHeight: 232` (muestra **3 eventos completos + ~40% del 4º** con degradado inferior dinámico y barra de scroll visible) y usa el copy **`N SEÑALES`** (`1 SEÑAL`).
- **Listados diarios en `RadarScreen`:**
  - Sin oscurecimiento por penalización de tags en `EventCard`; solo se atenúa (`opacity: 0.52`) un artista marcado explícitamente como `OFF` (`muted`).
  - `RadarScreen` consulta `selectRadarByDay(..., { includeMuted: true })` y congela tanto el orden como la partición visible/oculta mientras el usuario permanece en el mismo día (nada salta ni desaparece bajo el dedo al valorar o silenciar).
  - Al cambiar de día o volver al Radar, los eventos con `score < 0` (incluyendo los `OFF`) se colapsan tras el botón **`VER N FUERA DE RADAR`** al final del listado (o estado limpio `SIN SEÑALES AFINES ESTE DÍA` + `VER LOS N EVENTOS` si no hay positivos).

---

## 5. Valoración de artistas — Mando Vertical de Señal (Fader)

Sustituye los 2 botones clásicos (`👎 / 👍 / ❤️ / 👑`) por **un único icono vertical** a la derecha de cada fila/tarjeta (`RatingControls` en `src/components/ArtistQuickActions.tsx` + `SignalBarsIcon.tsx` + overlay global `SignalFaderOverlay.tsx` montado en `App.tsx` y `TunerModal.tsx`):

| Estado | Nivel | Icono (vertical de abajo a arriba) | Etiqueta | Color |
|---|---|---|---|---|
| `muted` | `-1` | Badge afilado `OFF` | `OFF` | `#7B92B2` (pizarra fría) |
| `neutral` | `0` | 3 segmentos LED apagados en **negro carbón** (`#0A0A0E` + borde `#363646`) | `NEUTRO` | Neutro / Stand-by |
| `like` | `+1` | 1 LED inferior encendido | `ME VA` | `thermal.warm.solid` |
| `love` | `+2` | 2 LEDs inferiores encendidos | `ME FLIPA` | `thermal.hot.solid` |
| `idol` | `+3` | 3 LEDs encendidos | `OBSESIÓN` | `thermal.peak.solid` |

### Mecánica táctil y háptica
- **Mantener y deslizar verticalmente (1 gesto continuo):** deslizar hacia arriba sube `NEUTRO → ME VA → ME FLIPA → OBSESIÓN`; hacia abajo baja hasta `OFF`. En listas con scroll usa una arquitectura anti-scroll de 2 capas: mover el dedo antes de `~105 ms` cede el gesto al `FlatList`/`ScrollView` de forma nativa; mantener quieto `~105 ms` engancha el fader y bloquea el scroll mientras deslizas. En el MiniPlayer (`instantSlide`) engancha a `0 ms` al mover `6 px`. Incluye **compresión adaptativa asimétrica en bordes** (hasta `14 px` mínimo) para que `OFF` y `OBSESIÓN` siempre sean alcanzables. Soltar **cierra el fader al instante** (sin retardo de confirmación), dejando el feedback limpio en el pulso/destello seco del botón y tarjeta + foil en la barra térmica de `4 px` en `+3`.
- **Tap corto limpio (modo 2 toques):** abre **siempre las 5 filas completas** (`260×320 px`) posicionadas en la **zona cómoda del pulgar** (`~60%` de altura en HUD centrado) para elegir cualquier nivel en un 2º toque sin estirar la mano (zurdos y diestros).
- **Vibración progresiva (`src/utils/feedback.ts`):** clacks crecientes por nivel (`Soft` en `OFF`, `Selection` en `NEUTRO`, `Light` en `+1`, `Medium` en `+2`, `Heavy + Success` en `+3`) + opción de micro-muescas intermedias tipo dial (`Selection`), acompañados de una física visual seca (`clack` de `100ms` con `Easing.out(Easing.cubic)`, sin rebote oscilatorio).
- **Parámetros experimentales en vivo (`src/state/faderSettings.ts` → Perfil → Ajustes → Zona de prueba):**
  - Icono vertical: `vu-uniform` (V-A Vúmetro), `vu-pyramid` (V-B Ampli), `column-meter` (V-D Columna).
  - Estilo visual del fader al deslizar: `drum` (S2, tambor `260×188 px` con retícula central fija de `72px`, vecinos legibles completos de `58px` arriba/abajo y topes técnicos `MÁX` / `FIN`) o `panel` (S1, 5 filas `260×320 px` con filas de `64px`). En 2 toques siempre abre las 5 filas.
  - Posición en pantalla: `center` (HUD centrado con cabecera del nombre del artista: tercio superior-medio al deslizar y zona del pulgar al tocar) o `side` (anclado lateral junto al dedo).
  - Recorrido por salto (`24 / 34 / 46 px`), textura háptica (`notches / clack_only / off`), intensidad (`subtle / balanced / strong`) y activación en listas (`105 / 165 ms`, siempre `0 ms` en el MiniPlayer).

---

## 6. Estado actual y pendientes para la siguiente iteración

1. **Cerrar la configuración definitiva del Mando de Señal (cuando termines de probar en dispositivo):** elegir el icono vertical definitivo (`V-A / V-B / V-D`), el modo visual (`drum` vs `panel`), la posición (`HUD centrado` vs `Lateral`), el recorrido/háptica óptimos y decidir si simplificar o retirar los controles experimentales de `ProfileSettingsTab.tsx`.
2. **Alineación completada:** el tutorial de onboarding (`FestivalOnboardingFlow.tsx`), Afinador (`TunerRoundsView.tsx`, `ArtistEventsContext.tsx`, `GeminiTunerProvider.ts`), pestaña Artistas (`ProfileArtistsTab.tsx`), toasts educativos (`MilestoneToast.tsx`, `AppStateContext.tsx`), desgloses (`EventDetailScreen.tsx`, `ArtistDetailScreen.tsx`, `scoring/explanation.ts`) y niveles de Radar (`radarLevel.ts`) ya usan al 100% el sistema de Señal (`OFF / NEUTRO / ME VA / ME FLIPA / OBSESIÓN` + `SignalBarsIcon`).
