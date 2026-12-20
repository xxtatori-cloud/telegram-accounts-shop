let authInitData = '';

export function setAuthInitData(value: string): void {
  authInitData = value;
}

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(message: string, status: number, code = 'ERROR', fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

type QueryValue = string | number | boolean | null | undefined;

export function buildQuery(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const str = search.toString();
  return str ? `?${str}` : '';
}

async function parseError(res: Response): Promise<ApiError> {
  let message = `Ошибка сервера (${res.status}). Попробуйте позже.`;
  let code = 'ERROR';
  let fields: Record<string, string> | undefined;
  try {
    const data = (await res.json()) as { error?: string; code?: string; fields?: Record<string, string> };
    if (data.error) message = data.error;
    if (data.code) code = data.code;
    if (data.fields) fields = data.fields;
  } catch {
    // ignore non-json response
  }
  return new ApiError(message, res.status, code, fields);
}

async function request<T>(method: string, path: string, body?: unknown, formData?: FormData): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (authInitData) headers.Authorization = `tma ${authInitData}`;
  let payload: BodyInit | undefined;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте интернет и попробуйте снова.', 0, 'NETWORK_ERROR');
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('Сервер вернул неожиданный ответ. Попробуйте позже.', res.status, 'BAD_RESPONSE');
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, file: File | Blob, filename = 'photo.jpg') => {
    const fd = new FormData();
    fd.append('file', file, filename);
    return request<T>('POST', path, undefined, fd);
  },
};

/** Запросы без авторизации (только dev-вход и проверка статуса). */
export async function publicRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as T;
}

/** Скачивание CSV с авторизацией. */
export async function downloadOrdersCsv(query = ''): Promise<void> {
  const res = await fetch(`/api/admin/orders/export.csv${query}`, {
    headers: authInitData ? { Authorization: `tma ${authInitData}` } : {},
  });
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'orders.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
