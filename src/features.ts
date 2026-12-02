/**
 * Features that are built but not shown on the site yet.
 *
 * ACCOUNTS: @handle + PIN sign-in, the leaderboard, saved scores and /@handle profiles.
 * Off for the demo: everyone plays as a guest with a name, and the leaderboard reads "coming soon".
 * The API stays deployed. To try them locally, run `VITE_ACCOUNTS=1 npm run dev`
 * (in PowerShell: `$env:VITE_ACCOUNTS='1'; npm run dev`).
 */
export const ACCOUNTS = import.meta.env.VITE_ACCOUNTS === '1';
