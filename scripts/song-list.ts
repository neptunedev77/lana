// The 50 songs (spec §8.3). Order = popularity ranking.
// Tracks are matched inside the pinned original album edition on iTunes (explicit, standard),
// which avoids compilations, clean editions and covers. overrides.json can pin exact IDs.
export interface SongSeed {
  title: string;
  album: string;
  /** Original album edition on iTunes. Missing → search by title (soundtracks). */
  collectionId?: number;
  /** Edition the track lives on, if not the standard album (e.g. a deluxe-only track). Cover stays the album's. */
  editionId?: number;
}

const BTD = 1440811595; // Born to Die
const BTD_DELUXE = 1440810064;
const UV = 1440831284; // Ultraviolence
const UV_DELUXE = 1440818509;
const NFR = 1474669063; // Norman Fucking Rockwell!
const PARADISE = 1440853031;
const HONEYMOON = 1440827260;
const LFL = 1440899893; // Lust for Life
const CHEM = 1545567745; // Chemtrails Over the Country Club
const OCEAN = 1655349115; // Did You Know That There's a Tunnel Under Ocean Blvd
const BB = 1584675130; // Blue Banisters
const OCEAN_NAME = "Did You Know That There's a Tunnel Under Ocean Blvd";

export const SONG_LIST: SongSeed[] = [
  { title: 'Summertime Sadness', album: 'Born to Die', collectionId: BTD },
  { title: 'Young and Beautiful', album: 'The Great Gatsby' },
  { title: 'Video Games', album: 'Born to Die', collectionId: BTD },
  { title: 'West Coast', album: 'Ultraviolence', collectionId: UV },
  { title: 'Brooklyn Baby', album: 'Ultraviolence', collectionId: UV },
  { title: 'Born to Die', album: 'Born to Die', collectionId: BTD },
  { title: 'Say Yes to Heaven', album: 'Say Yes to Heaven', collectionId: 1688315711 },
  { title: "Doin' Time", album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Cinnamon Girl', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Diet Mountain Dew', album: 'Born to Die', collectionId: BTD },
  { title: 'Radio', album: 'Born to Die', collectionId: BTD },
  { title: 'National Anthem', album: 'Born to Die', collectionId: BTD },
  { title: 'Blue Jeans', album: 'Born to Die', collectionId: BTD },
  { title: 'Dark Paradise', album: 'Born to Die', collectionId: BTD },
  { title: 'Chemtrails Over the Country Club', album: 'Chemtrails Over the Country Club', collectionId: CHEM },
  { title: 'Art Deco', album: 'Honeymoon', collectionId: HONEYMOON },
  { title: 'Ride', album: 'Paradise', collectionId: PARADISE },
  { title: 'Off to the Races', album: 'Born to Die', collectionId: BTD },
  { title: 'Lolita', album: 'Born to Die', collectionId: BTD, editionId: BTD_DELUXE },
  { title: 'Pretty When You Cry', album: 'Ultraviolence', collectionId: UV },
  { title: 'Ultraviolence', album: 'Ultraviolence', collectionId: UV },
  { title: 'Love', album: 'Lust for Life', collectionId: LFL },
  { title: 'Lust for Life', album: 'Lust for Life', collectionId: LFL },
  { title: 'Norman Fucking Rockwell', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Mariners Apartment Complex', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'The Greatest', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Old Money', album: 'Ultraviolence', collectionId: UV },
  { title: 'Gods & Monsters', album: 'Paradise', collectionId: PARADISE },
  { title: 'Carmen', album: 'Born to Die', collectionId: BTD },
  { title: 'Million Dollar Man', album: 'Born to Die', collectionId: BTD },
  { title: 'Without You', album: 'Born to Die', collectionId: BTD, editionId: BTD_DELUXE },
  { title: 'This Is What Makes Us Girls', album: 'Born to Die', collectionId: BTD },
  { title: 'Salvatore', album: 'Honeymoon', collectionId: HONEYMOON },
  { title: 'Honeymoon', album: 'Honeymoon', collectionId: HONEYMOON },
  { title: 'Shades of Cool', album: 'Ultraviolence', collectionId: UV },
  { title: 'Sad Girl', album: 'Ultraviolence', collectionId: UV },
  { title: 'Cherry', album: 'Lust for Life', collectionId: LFL },
  { title: 'Once Upon a Dream', album: 'Maleficent' },
  { title: 'Happiness Is a Butterfly', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Venice Bitch', album: 'Norman Fucking Rockwell!', collectionId: NFR },
  { title: 'Let Me Love You Like a Woman', album: 'Chemtrails Over the Country Club', collectionId: CHEM },
  { title: 'White Dress', album: 'Chemtrails Over the Country Club', collectionId: CHEM },
  { title: 'A&W', album: OCEAN_NAME, collectionId: OCEAN },
  { title: OCEAN_NAME, album: OCEAN_NAME, collectionId: OCEAN },
  { title: 'Candy Necklace', album: OCEAN_NAME, collectionId: OCEAN },
  { title: 'High by the Beach', album: 'Honeymoon', collectionId: HONEYMOON },
  { title: 'Watercolor Eyes', album: 'Euphoria', collectionId: 1604633837 },
  { title: 'Blue Banisters', album: 'Blue Banisters', collectionId: BB },
  { title: 'Bel Air', album: 'Paradise', collectionId: PARADISE },
  { title: 'Henry, Come On', album: 'Henry, Come On', collectionId: 1807425305 },
];

// Next most popular Lana-led songs, used if a title above has no preview (spec §8.3).
export const RESERVES: SongSeed[] = [
  { title: 'Arcadia', album: 'Blue Banisters', collectionId: BB },
  { title: 'Fucked My Way Up to the Top', album: 'Ultraviolence', collectionId: UV, editionId: UV_DELUXE },
  { title: 'Black Beauty', album: 'Ultraviolence', collectionId: UV, editionId: UV_DELUXE },
  { title: 'Kintsugi', album: OCEAN_NAME, collectionId: OCEAN },
  { title: 'Tulsa Jesus Freak', album: 'Chemtrails Over the Country Club', collectionId: CHEM },
];
