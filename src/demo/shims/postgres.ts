/** Browser demo: there is no PostgreSQL server; the in-browser database (PGlite) is used instead. */
export default function postgres(): never {
  throw new Error('No PostgreSQL server in the browser demo.');
}
