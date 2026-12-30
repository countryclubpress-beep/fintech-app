// Thin fetch wrapper for the app backend. Session cookies are sent with every
// request; writes reject when the server reports an error.
//
// Error bodies can come from the app backend ({ error: "text" }) or from a
// hosting platform ({ error: { code, message } }). Both shapes are converted
// into one readable sentence so the UI never shows "[object Object]".

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(String(message || `Request failed (${status}).`));
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function cleanText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

// Read a readable message from a string, Error, array, or nested error object.
// Returns "" when no usable text exists. It never returns "[object Object]".
function readMessage(value: unknown, depth = 0): string {
  if (value == null || depth > 3) return '';
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = readMessage(item, depth + 1);
      if (text) return text;
    }
    return '';
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['message', 'error_description', 'msg', 'error', 'detail', 'details', 'reason']) {
      const text = readMessage(record[key], depth + 1);
      if (text && !/^\[object .+\]$/.test(text)) return text;
    }
  }
  return '';
}

function errorCode(data: unknown): string | undefined {
  const raw = data && typeof data === 'object' ? (data as Record<string, any>) : {};
  const nested = raw.error && typeof raw.error === 'object' ? raw.error : null;
  const code = raw.code ?? raw.error_code ?? nested?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined;
}

function errorFromResponse(data: unknown, res: Response): ApiError {
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const given =
    readMessage(raw.error) ||
    readMessage(raw.message) ||
    readMessage(raw.error_description) ||
    readMessage(raw.msg);
  let message = given;
  if (!message) {
    message =
      res.status === 404
        ? 'The server could not find this API route (404). The backend may not be deployed on this server.'
        : `Request failed (${res.status}).`;
  } else if (res.status === 404 && /^not found$/i.test(message)) {
    // Platform-level 404 (for example a hosting provider with no API route).
    message = 'The server could not find this API route (404). The backend may not be deployed on this server.';
  }
  return new ApiError(message, res.status, errorCode(data));
}

async function parse(res: Response): Promise<any> {
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';
  let data: any = null;
  let isJson = false;
  if (text) {
    try {
      data = JSON.parse(text);
      isJson = true;
    } catch {
      data = null;
    }
  }
  if (!res.ok) throw errorFromResponse(data, res);
  if (!isJson) {
    if (!text && (res.status === 204 || res.status === 205)) return null;
    const isHtml = contentType.includes('text/html') || /^\s*</.test(text);
    throw new ApiError(
      isHtml
        ? 'The server returned a web page instead of an API response. The backend API is not available at this address.'
        : 'The server returned an unexpected response. Try again.',
      502,
      'invalid_response',
    );
  }
  return data;
}

export function apiGet<T = any>(path: string): Promise<T> {
  return fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } }).then(parse);
}

export function apiSend<T = any>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(parse);
}

export function errorMessage(error: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (error instanceof ApiError) return error.message || fallback;
  if (error instanceof Error) {
    const text = readMessage(error.message);
    return text && !/^\[object .+\]$/.test(text) ? text : fallback;
  }
  const text = readMessage(error);
  return text && !/^\[object .+\]$/.test(text) ? text : fallback;
}
