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
  /** Semitones of offset from the true speed at round start (0 = correct). */
  startOffset: number;
  /** Visual spin multiplier in [0.85, 1.15] so the record speed can't be used to solve the round. */
  hiddenFactor: number;
}

export interface GameSpec {
  gameToken: string | null;
  /** The id of this game's share link (/r/<id>); none for a game made offline. */
  shareId?: string | null;
  rounds: RoundSpec[];
  spares: string[];
}

export interface RoundResult {
  songId: string;
  startOffset: number;
  finalRatio: number;
  durationMs: number;
  pct: number;
  points: number;
}

/** A shared results card, as /api/share returns it. Points and grades are worked out again from finalRatio. */
export interface SharedCard {
  player: { kind: 'guest'; name: string } | { kind: 'account'; handle: string };
  total: number;
  at: number;
  rounds: { songId: string; finalRatio: number; durationMs: number }[];
}
