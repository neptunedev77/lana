export type Mode = 'vinyl' | 'tempo';

export interface SongCover {
  webp600: string;
  jpg600: string;
  webp160: string;
  /** Dominant colour, used as the instant placeholder and generated label. */
  color: string;
  /** Original iTunes artwork URL, last-resort fallback only. */
  remoteUrl: string;
}

export interface Song {
  id: string;
  title: string;
  album: string;
  year: number;
  itunesTrackId: number;
  previewUrl: string;
  albumKey: string;
  cover: SongCover;
  trackViewUrl: string;
  source: 'itunes' | 'local';
}

export interface RoundSpec {
  songId: string;
  mode: Mode;
  /** Semitones of offset from the true speed at round start (0 = correct). */
  startOffset: number;
  /** Visual spin multiplier in [0.85, 1.15] so the record speed can't be used to solve the round. */
  hiddenFactor: number;
}

export interface GameSpec {
  gameToken: string | null;
  rounds: RoundSpec[];
  spares: string[];
}

export interface RoundResult {
  songId: string;
  mode: Mode;
  startOffset: number;
  finalRatio: number;
  durationMs: number;
  pct: number;
  points: number;
}
