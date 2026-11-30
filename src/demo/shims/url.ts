/** Browser demo stand-in for node:url. */
export const fileURLToPath = (u: string | URL) => String(u);
export default { fileURLToPath };
