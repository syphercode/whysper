const TOKEN_KEY = 'sc_token';
const WORKSPACE_KEY = 'sc_active_workspace';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
};
export const getActiveWorkspaceId = () => localStorage.getItem(WORKSPACE_KEY);
export const setActiveWorkspaceId = (id: string | null) => {
  if (id) localStorage.setItem(WORKSPACE_KEY, id);
  else localStorage.removeItem(WORKSPACE_KEY);
};

export class ApiError extends Error {
  constructor(public status: number, public payload: any) {
    super(payload?.error || `HTTP ${status}`);
  }
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined)
  };
  // Only advertise application/json when we're actually sending a JSON body.
  // Fastify's JSON content-type parser rejects empty bodies with 400 — so
  // sending POST/DELETE/PATCH with no body must not declare a content-type.
  if (options.body !== undefined && options.body !== null && headers['Content-Type'] === undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  const wsId = getActiveWorkspaceId();
  if (wsId && headers['X-Workspace-Id'] === undefined) headers['X-Workspace-Id'] = wsId;
  const r = await fetch(path, { ...options, headers, credentials: 'include' });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new ApiError(r.status, data);
  return data as T;
}
