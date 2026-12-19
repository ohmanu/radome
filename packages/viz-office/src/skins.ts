import { Engine, Role } from '@radome/protocol';

/**
 * Pixel-art people for the 16-bit office (RF-M5-04, RF-M5-06). One 16×16 base body, recoloured
 * per engine (palette swap of the jacket: solid, dither or outline, as the brand tells engines
 * apart) and dressed per role with a generic insignia: a headgear and, for some, what they carry.
 *
 * Pixels are ink keys, not colours, so every theme (and the terminal) paints the same skins.
 */
export type Ink = 'ink' | 'graphite' | 'ash' | 'paper' | 'paper2' | 'rule' | 'navy' | 'signal' | 'olive';
export type Inks = Record<Ink, string>;

/** The brand tokens (packages/ui/src/tokens.ts): the default for clients without a theme. */
export const DEFAULT_INKS: Inks = {
  paper: '#F4EFE3',
  paper2: '#EBE5D6',
  ash: '#D6CFBE',
  rule: '#B9B2A1',
  graphite: '#7A776E',
  ink: '#1B1B18',
  olive: '#4E5531',
  navy: '#1F2E4A',
  signal: '#A3271C',
};

export const SPRITE = 16;
export type Frame = 'stand' | 'walk1' | 'walk2' | 'sit' | 'type';
export const FRAMES: readonly Frame[] = ['stand', 'walk1', 'walk2', 'sit', 'type'];

// K outline/ink · S skin · J jacket (engine fill) · T trousers · G graphite · A ash · P paper.
const HEAD = [
  '................',
  '................',
  '.....KKKKKK.....',
  '....KKKKKKKK....',
  '....KSKSSKSK....',
  '....KSSSSSSK....',
  '.....KKSSKK.....',
];
const TORSO = [
  '....KJJJJJJK....',
  '...KJJJJJJJJK...',
  '..KJKJJJJJJKJK..',
  '..KJKJJJJJJKJK..',
  '..KSKJJJJJJKSK..',
];
const SEATED = ['....KJJJJJJK....', '...KJJJJJJJJK...', '...KJJJJJJJJK...', '...KJJJJJJJJK...'];
const LEGS = ['....KTTTTTTK....', '....KTTKKTTK....', '....KTTKKTTK....', '....KKK..KKK....'];

const BASE: Record<Frame, readonly string[]> = {
  stand: [...HEAD, ...TORSO, ...LEGS],
  walk1: [...HEAD, ...TORSO, LEGS[0]!, LEGS[1]!, '...KTTK.KTTK....', '...KKK..KKK.....'],
  walk2: [...HEAD, ...TORSO, LEGS[0]!, LEGS[1]!, '....KTTK.KTTK...', '.....KKK..KKK...'],
  sit: [...HEAD, ...SEATED, '...KSSJJJJSSK...', ...LEGS],
  type: [...HEAD, ...SEATED, '....KSSJJSSK....', ...LEGS],
};

interface Dress {
  /** What the role wears or carries, in words: the gallery legend and the textual legend. */
  insignia: string;
  /** Rows (index → 16 columns) painted over the base; `.` keeps the base pixel. */
  over: Record<number, string>;
  /** Carried in the hand: drawn standing and walking, left on the desk when seated. */
  item?: Record<number, string>;
}

export const DRESS: Record<Role, Dress> = {
  orchestrator: {
    insignia: 'cascos con micrófono',
    over: {
      1: '.....GGGGGG.....',
      2: '....GKKKKKKG....',
      3: '...GKKKKKKKKG...',
      4: '...G........G...',
      5: '...GG.......G...',
      6: '....GG..........',
    },
  },
  analyst: {
    insignia: 'lupa',
    over: { 3: '....KKKKKSSK....' },
    item: {
      8: '............KKK.',
      9: '...........KPAPK',
      10: '...........KAPAK',
      11: '............KKK.',
      12: '...........K....',
      13: '..........K.....',
    },
  },
  architect: {
    insignia: 'boina y escuadra',
    over: { 1: '....KKKKKKK.....', 2: '...KKKKKKKKKK...', 3: '....KSSSSSSK....' },
    item: {
      9: '............K...',
      10: '............KK..',
      11: '............KPK.',
      12: '............KPPK',
      13: '............KKKK',
    },
  },
  frontend: {
    insignia: 'melena',
    over: {
      3: '....KKKKKKKK....',
      4: '...KK......KK...',
      5: '...KK......KK...',
      6: '...KK......KK...',
      7: '...K........K...',
    },
  },
  backend: {
    insignia: 'gorro de punto',
    over: { 1: '.....GGGGGG.....', 2: '....GGGGGGGG....', 3: '....GPGPGPGP....' },
  },
  'data-integration': {
    insignia: 'moño y cable',
    over: { 0: '.......KK.......', 1: '......KKKK......' },
    item: {
      10: '............KK..',
      11: '............KGK.',
      12: '.............K..',
      13: '.............K..',
      14: '............K...',
    },
  },
  verifier: {
    insignia: 'gorra y portapapeles',
    over: { 1: '.....KKKKKK.....', 2: '....KKKKKKKK....', 3: '...KKKKKKKKKK...' },
    item: {
      8: '............KKK.',
      9: '...........KPPPK',
      10: '...........KPKPK',
      11: '...........KPPPK',
      12: '...........KKKKK',
    },
  },
  reviewer: {
    insignia: 'canas y gafas',
    over: { 2: '.....GGGGGG.....', 3: '....GGGGGGGG....', 4: '....KKKKKKKK....' },
  },
  'skill-maintainer': {
    insignia: 'pañuelo y llave',
    over: { 2: '.....GGGGGG.....', 3: '....GGGGGGGGGG..', 4: '.............G..' },
    item: {
      9: '............K.K.',
      10: '............KKK.',
      11: '.............K..',
      12: '.............K..',
      13: '.............K..',
    },
  },
};

export type EngineFill = 'solid' | 'dither' | 'outline';
/** Same rule as the brand (tokens ENGINE_FILL): engines differ by fill, never by colour or logo. */
export const ENGINE_FILL: Record<Engine, EngineFill> = {
  claude: 'solid',
  codex: 'dither',
  copilot: 'outline',
};
export const FILL_LABEL: Record<EngineFill, string> = {
  solid: 'chaqueta lisa',
  dither: 'chaqueta tramada',
  outline: 'chaqueta en blanco',
};

const KEY: Record<string, Ink> = { K: 'ink', S: 'ash', T: 'graphite', G: 'graphite', A: 'ash', P: 'paper' };

/** A skin's pixels: 16 rows of 16 ink keys (`undefined` is transparent). */
export type Pixels = (Ink | undefined)[][];

export function skinPixels(role: Role, engine: Engine, frame: Frame = 'stand'): Pixels {
  const dress = DRESS[role];
  const seated = frame === 'sit' || frame === 'type';
  const rows = BASE[frame].map((r, y) => {
    let row = r;
    for (const layer of [dress.over, seated ? undefined : dress.item]) {
      const o = layer?.[y];
      if (o) row = [...row].map((c, x) => (o[x] === '.' ? c : o[x]!)).join('');
    }
    return row;
  });
  const fill = ENGINE_FILL[engine];
  return rows.map((row, y) =>
    [...row].map((c, x): Ink | undefined => {
      if (c === '.') return undefined;
      if (c === 'J')
        return fill === 'solid' ? 'ink' : fill === 'outline' ? 'paper' : (x + y) % 2 ? 'ink' : 'paper';
      return KEY[c];
    }),
  );
}

export const ROLES: readonly Role[] = Role.options;
export const ENGINES: readonly Engine[] = Engine.options;
