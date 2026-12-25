import type { TunerBatch, TunerSeedOption } from '../types';

export const MOCK_ONBOARDING_SEEDS: TunerSeedOption[] = [
  { id: 'seed-four-tet', label: 'Four Tet', kind: 'artist', artistId: 'a-four-tet', tags: ['electronic', 'uk-electronic'] },
  { id: 'seed-fontaines', label: 'Fontaines D.C.', kind: 'artist', artistId: 'a-fontaines-dc', tags: ['post-punk', 'indie-rock'] },
  { id: 'seed-bicep', label: 'Bicep', kind: 'artist', artistId: 'a-bicep', tags: ['electronic', 'breakbeat', 'live-av'] },
  { id: 'seed-overmono', label: 'Overmono', kind: 'artist', artistId: 'a-overmono', tags: ['electronic', 'uk-garage'] },
  { id: 'seed-idles', label: 'IDLES', kind: 'artist', artistId: 'a-idles', tags: ['post-punk', 'punk'] },
  { id: 'seed-caribou', label: 'Caribou', kind: 'artist', artistId: 'a-caribou', tags: ['electronic', 'indie-electronic'] },
  { id: 'seed-genre-uk-elec', label: 'Electrónica UK / Club', kind: 'genre', tags: ['electronic', 'uk-electronic', 'club'] },
  { id: 'seed-genre-postpunk', label: 'Post-punk / Indie UK', kind: 'genre', tags: ['post-punk', 'indie-rock'] },
  { id: 'seed-genre-euskal', label: 'Escena Euskadi', kind: 'genre', tags: ['euskal-scene', 'garage-rock'] },
  { id: 'seed-genre-modular', label: 'Modular / Ambient', kind: 'genre', tags: ['modular', 'ambient', 'live-av'] },
];

export const MOCK_TUNER_BATCHES: Omit<TunerBatch, 'hasMore' | 'totalRounds' | 'provider'>[] = [
  {
    roundIndex: 0,
    title: 'Tanda 1 · Electrónica UK y directo AV',
    subtitle: 'Productores y directos pensados para sala oscura o festival.',
    suggestions: [
      {
        artist: {
          id: 'a-rival-consoles',
          name: 'Rival Consoles',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'modular', 'ambient', 'live-av'],
          bio: 'Sintetizadores analógicos con pulso cinemático en directo.',
        },
        reason: 'Afín a Four Tet y Floating Points; pasa por Sala BBK.',
      },
      {
        artist: {
          id: 'a-ben-ufo',
          name: 'Ben UFO',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'uk-garage', 'club', 'breakbeat'],
          bio: 'Selector de referencia en UK garage, dubstep y techno.',
        },
        reason: 'Misma órbita club que Overmono y Bicep; fecha en Shake!.',
      },
      {
        artist: {
          id: 'a-john-talabot',
          name: 'John Talabot',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'house', 'club'],
          bio: 'House profundo y sesiones largas con estética disco oscura.',
        },
        reason: 'Muy presente en carteles como Dekmantel y salas locales.',
      },
      {
        artist: {
          id: 'a-moderat',
          name: 'Moderat',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'berlin', 'live-av', 'breakbeat'],
          bio: 'Directo audiovisual berlinés de alto impacto.',
        },
        reason: 'Si disfrutas el formato AV de Bicep, encaje directo.',
      },
      {
        artist: {
          id: 'a-romy',
          name: 'Romy',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'club', 'uk-electronic'],
          bio: 'Club pop emocional producido junto a Fred again.. y Stuart Price.',
        },
        reason: 'Conecta el universo Jamie xx con pista de baile.',
      },
      {
        artist: {
          id: 'a-max-cooper',
          name: 'Max Cooper',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'live-av', 'ambient', 'modular'],
          bio: 'Electrónica envolvente y visuales generativos de gran escala.',
        },
        reason: 'Referente en directos AV inmersivos de electrónica.',
      },
    ],
  },
  {
    roundIndex: 1,
    title: 'Tanda 2 · Post-punk y guitarras nerviosas',
    subtitle: 'Bandas con energía de sala pequeña y presencia habitual en Europa.',
    suggestions: [
      {
        artist: {
          id: 'a-bar-italia',
          name: 'bar italia',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'indie-rock', 'lo-fi'],
          bio: 'Trío londinense de tensión contenida y guitarras crudas.',
        },
        reason: 'Cercano a Fontaines D.C. y fecha confirmada en Sala Azkena.',
      },
      {
        artist: {
          id: 'a-king-krule',
          name: 'King Krule',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'jazz-punk', 'indie-rock'],
          bio: 'Voz rasgada sobre jazz nocturno, dub y post-punk.',
        },
        reason: 'Uno de los directos más personales del circuito alternativo.',
      },
      {
        artist: {
          id: 'a-nilufer-yanya',
          name: 'Nilüfer Yanya',
          status: 'neutral',
          source: 'suggested',
          tags: ['indie-rock', 'art-rock', 'soul'],
          bio: 'Indie británico con guitarras rítmicas y gran presencia vocal.',
        },
        reason: 'Pasa por Bilborock y encaja en Bilbao BBK Live.',
      },
      {
        artist: {
          id: 'a-squid',
          name: 'Squid',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'krautrock', 'art-rock'],
          bio: 'Post-punk mutante con batería cantante y capas krautrock.',
        },
        reason: 'Misma escena británica que IDLES y Fontaines D.C.',
      },
      {
        artist: {
          id: 'a-dry-cleaning',
          name: 'Dry Cleaning',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'spoken-word', 'indie-rock'],
          bio: 'Spoken word irónico sobre guitarras afiladas.',
        },
        reason: 'Muy recomendable en formato sala mediana.',
      },
      {
        artist: {
          id: 'a-shame',
          name: 'Shame',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'punk', 'indie-rock'],
          bio: 'Directo explosivo del sur de Londres.',
        },
        reason: 'Energía similar a IDLES en recintos cerrados.',
      },
    ],
  },
  {
    roundIndex: 2,
    title: 'Tanda 3 · Escena local y radar Bilbao',
    subtitle: 'Bandas cercanas para aprovechar salas locales seguidas.',
    suggestions: [
      {
        artist: {
          id: 'a-ezpalak',
          name: 'Ezpalak',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'garage-rock', 'euskal-scene'],
          bio: 'Garage y post-punk guitarrero desde Gipuzkoa.',
        },
        reason: 'Fecha muy próxima en Nave 9 y presentes en BBK Live.',
      },
      {
        artist: {
          id: 'a-merina-gris',
          name: 'Merina Gris',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'indie-pop', 'euskal-scene'],
          bio: 'Electrónica oscura y pop contundente en directo.',
        },
        reason: 'Conecta escena vasca con producción electrónica actual.',
      },
      {
        artist: {
          id: 'a-kelly-lee-owens',
          name: 'Kelly Lee Owens',
          status: 'neutral',
          source: 'suggested',
          tags: ['electronic', 'techno-pop', 'dream-pop'],
          bio: 'Techno melódico y atmósfera dream-pop.',
        },
        reason: 'Concierto en Kafe Antzokia y cartel de Dekmantel.',
      },
      {
        artist: {
          id: 'a-alizzz',
          name: 'Alizzz',
          status: 'neutral',
          source: 'suggested',
          tags: ['indie-pop', 'electronic', 'spanish-indie'],
          bio: 'Pop nocturno con pulso electrónico y guitarras.',
        },
        reason: 'Frecuente en salas locales y festivales estatales.',
      },
      {
        artist: {
          id: 'a-los-punsetes',
          name: 'Los Punsetes',
          status: 'neutral',
          source: 'suggested',
          tags: ['indie-rock', 'spanish-indie'],
          bio: 'Directo sin adornos y letras mordaces.',
        },
        reason: 'Clásico de sala que pasa por Dock Bilbao.',
      },
      {
        artist: {
          id: 'a-toc',
          name: 'Toc',
          status: 'neutral',
          source: 'suggested',
          tags: ['post-punk', 'indie-rock', 'euskal-scene'],
          bio: 'Banda de Mungia de guitarras crudas y melodías directas.',
        },
        reason: 'Escena vizcaína muy activa en salas de Bilbao.',
      },
    ],
  },
];
