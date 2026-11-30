/** Current sign-in headers for raw fetches (file downloads); kept in sync by ApiProvider. */
let current: () => Record<string, string> = () => ({});
export const setAuthHeaders = (fn: () => Record<string, string>) => {
  current = fn;
};
export const authHeaders = () => current();
