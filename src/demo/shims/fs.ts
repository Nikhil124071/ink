/** Browser demo: migrations are passed in directly, so the file system is never read. */
export const readdirSync = (): string[] => [];
export const readFileSync = (): string => {
  throw new Error('No file system in the browser demo.');
};
export default { readdirSync, readFileSync };
