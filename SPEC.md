# App: Radar de Conciertos Personal (v1)

## Objetivo

App móvil para uso personal que muestra conciertos cercanos, giras europeas de artistas favoritos, programación de salas locales y festivales afines.

## Arquitectura (Contratos estables + Implementación por fases)

- Separar estrictamente UI, lógica de ranking (funciones puras) y capa de datos (interfaces/adaptadores).
- En la Iteración 1 todos los proveedores de datos y la IA usan adaptadores Mock en memoria/JSON local.
- Reservar la interfaz `ArtistSeedProvider` para poder añadir Spotify OAuth en el futuro sin tocar pantallas.

## Navegación (4 pestañas)

1. **Recomendaciones (Local):** Conciertos cercanos ordenados por score configurable + botón "Afinar perfil" (reabre rondas de calibración con IA).
2. **Mis Artistas (Europa):** Giras y fechas de artistas `love` y `like` sin límite de distancia, con filtro rápido "Solo imprescindibles (`love`)".
3. **Salas:** Lista de salas/bares locales seguidos (ej. ~15 de Bilbao); al pulsar una, muestra su próxima programación.
4. **Festivales:** Carteles puntuados por coincidencias con `love` y `like` (mostrando primero mis coincidencias arriba).

## Sistema de 4 niveles (ArtistStatus)

- `love`: Imprescindible (peso alto; ancla principal para IA y festivales).
- `like`: Me gusta (peso medio).
- `neutral`: Sin señal (0).
- `muted`: No me lo sugieras más (excluido del feed y de sugerencias).

## Intención por concierto (EventIntent)

Diferencia cuánto te gusta un artista en estudio de cuánto estás dispuesto a moverte en directo:

- `going`: Voy / Fui (señal fuerte de disposición real a desplazarse si el evento está lejos).
- `would_go`: Iría / Me hubiera gustado (señal casi igual que `going` para calibrar qué artistas/escenas te mueven aunque no puedas asistir por fechas).
- `passed`: Paso de este concierto (solo oculta esa fecha concreta; no penaliza al artista).

## Reglas de negocio y UX

- En cada tarjeta de concierto: botones rápidos para marcar `going` / `would_go` / `passed` sin penalizar al artista en `passed`.
- En el detalle de artista: deep links rápidos de búsqueda a Spotify (`open.spotify.com/search/...`) y YouTube (`youtube.com/results?search_query=...+live`).
- Onboarding inicial: entrevista en rondas (`MockTunerProvider` en v1; Gemini API Structured Outputs en fase posterior). El usuario elige 3-5 artistas/géneros y evalúa tandas de 5-8 sugerencias con los 4 botones.

## Modelo de datos mínimo (`types.ts`)

- `Artist`: id, name, status (`love|like|neutral|muted`), source (`manual|suggested|spotify`), tags[], externalIds?
- `Venue`: id, name, city, lat, lng, followed, sourceUrl?
- `Event`: id, artistId, venueId, startsAt, url?, source, hidden?, intent? (`going|would_go|passed`)
- `Festival`: id, name, city, country, startDate, endDate, lineupArtistIds[], url?

## Pesos iniciales del ranking (configurables)

- Feed local: `love` (+300), `like` (+100), `suggested` (+60), `sala seguida` (+80), penalización suave por km.
- Bonus de viaje (Europa / futuro): si el artista o su escena acumula `going` o `would_go` fuera de la ciudad base, priorizarlo también a mayor distancia.
- Festivales: `love` (+10), `like` (+2), `suggested` (+1).

## Fuera de alcance en Iteración 1

- OAuth real de Spotify.
- Scraping en tiempo real desde el móvil.
- Llamadas reales a Gemini API o Ticketmaster API (se dejan interfaces preparadas).
