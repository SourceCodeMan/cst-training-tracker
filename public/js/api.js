export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch('/api' + path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  } catch {
    const e = new ApiError('You appear to be offline. Check the Wi‑Fi and try again.', 0); e.offline = true; throw e;
  }
  if (res.headers.get('x-cst-cache')) globalThis.cstOffline = true; // served from the tablet's saved copy
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) { const e = new ApiError((data && data.error) || `Request failed (${res.status})`, res.status); e.data = data; throw e; }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const patch = (p, b = {}) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
