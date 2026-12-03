/**
 * Features that are built but not shown on the site yet.
 *
 * ACCOUNTS: accounts (an email code or Google, then an @handle), the leaderboard, saved scores,
 * /@handle profiles and the "save your progress" invite after a guest's 2nd game.
 * Off on the live site until it's ready: everyone plays as a guest, the leaderboard reads "coming soon".
 * The API stays deployed. To try them locally, run `VITE_ACCOUNTS=1 npm run dev`
 * (in PowerShell: `$env:VITE_ACCOUNTS='1'; npm run dev`).
 */
export const ACCOUNTS = import.meta.env.VITE_ACCOUNTS === '1';
