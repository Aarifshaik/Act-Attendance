import type {
  AuditLogRecord,
  AuthUser,
  CreateUserInput,
  CreateWalkInInput,
  EmployeeAccess,
  EmployeeWithAttendance,
  ImportCommitInput,
  ImportPreviewResponse,
  LoginInput,
  RegionInput,
  RegionRecord,
  ResetEventInput,
  ResetTargets,
  SaveAttendanceInput,
  TokenBadgeDelta,
  UpdateEmployeeInput,
  UpdateRegionInput,
  UpdateUserInput,
  UserRecord,
} from '@markme/shared';

export const API_URL: string = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;

  constructor(message: string, status: number, code?: string, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export interface AuthSessionResponse {
  accessToken: string;
  user: AuthUser;
}

let accessToken: string | null = null;
let refreshPromise: Promise<AuthSessionResponse | null> | null = null;
let onSessionRefreshed: ((session: AuthSessionResponse) => void) | null = null;
let onSessionExpired: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function registerSessionCallbacks(handlers: {
  onRefreshed?: (session: AuthSessionResponse) => void;
  onExpired?: () => void;
}) {
  onSessionRefreshed = handlers.onRefreshed ?? null;
  onSessionExpired = handlers.onExpired ?? null;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  const text = await response.text();
  return text || null;
}

function extractErrorMessage(body: unknown, fallback: string): { message: string; code?: string } {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const message =
      (typeof record.error === 'string' && record.error) ||
      (typeof record.message === 'string' && record.message) ||
      fallback;
    const code = typeof record.code === 'string' ? record.code : undefined;
    return { message, code };
  }
  if (typeof body === 'string' && body.trim()) {
    return { message: body };
  }
  return { message: fallback };
}

export async function refreshAccessToken(): Promise<AuthSessionResponse | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_URL}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'markme',
        },
      });
      if (!response.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await response.json()) as AuthSessionResponse;
      setAccessToken(data.accessToken);
      onSessionRefreshed?.(data);
      return data;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuthRetry?: boolean;
  includeCredentials?: boolean;
}

async function rawFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const { body, skipAuthRetry, includeCredentials, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (!isFormData && body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers,
    credentials: includeCredentials ? 'include' : rest.credentials,
    body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 && !skipAuthRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed?.accessToken) {
      const retryHeaders = new Headers(customHeaders);
      if (!isFormData && body !== undefined && !retryHeaders.has('Content-Type')) {
        retryHeaders.set('Content-Type', 'application/json');
      }
      retryHeaders.set('Authorization', `Bearer ${refreshed.accessToken}`);
      return fetch(`${API_URL}${path}`, {
        ...rest,
        headers: retryHeaders,
        credentials: includeCredentials ? 'include' : rest.credentials,
        body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      });
    }
    onSessionExpired?.();
  }

  return response;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await rawFetch(path, options);
  const body = await parseResponseBody(response);

  if (!response.ok) {
    const { message, code } = extractErrorMessage(
      body,
      `Request failed with status ${response.status}`
    );
    throw new ApiError(message, response.status, code, body);
  }

  return body as T;
}

function parseDownloadFilename(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const utfMatch = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1]);
    } catch {
      return utfMatch[1];
    }
  }
  const simpleMatch = /filename="?([^";\n]+)"?/i.exec(disposition);
  return simpleMatch?.[1]?.trim() || fallback;
}

export async function downloadBlob(path: string, fallbackFilename: string): Promise<string> {
  const response = await rawFetch(path, { method: 'GET' });
  if (!response.ok) {
    const body = await parseResponseBody(response);
    const { message, code } = extractErrorMessage(
      body,
      `Download failed with status ${response.status}`
    );
    throw new ApiError(message, response.status, code, body);
  }

  const blob = await response.blob();
  const filename = parseDownloadFilename(
    response.headers.get('Content-Disposition'),
    fallbackFilename
  );

  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }

  return filename;
}

export const authApi = {
  login: (input: LoginInput) =>
    apiRequest<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: input,
      includeCredentials: true,
      skipAuthRetry: true,
    }),
  refresh: () => refreshAccessToken(),
  logout: () =>
    apiRequest<{ ok: true }>('/api/auth/logout', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'markme',
      },
      includeCredentials: true,
      skipAuthRetry: true,
    }),
  me: () =>
    apiRequest<{ user: AuthUser }>('/api/auth/me', {
      method: 'GET',
      includeCredentials: true,
    }),
};

export const usersApi = {
  list: () => apiRequest<{ users: UserRecord[] }>('/api/users'),
  create: (input: CreateUserInput) =>
    apiRequest<{ user: UserRecord }>('/api/users', { method: 'POST', body: input }),
  update: (id: number, input: UpdateUserInput) =>
    apiRequest<{ user: UserRecord }>(`/api/users/${id}`, { method: 'PATCH', body: input }),
  remove: (id: number) =>
    apiRequest<{ ok: true }>(`/api/users/${id}`, { method: 'DELETE' }),
};

export const regionsApi = {
  list: () => apiRequest<{ regions: RegionRecord[] }>('/api/regions'),
  create: (input: RegionInput) =>
    apiRequest<{ region: RegionRecord }>('/api/regions', { method: 'POST', body: input }),
  update: (id: number, input: UpdateRegionInput) =>
    apiRequest<{ region: RegionRecord }>(`/api/regions/${id}`, { method: 'PATCH', body: input }),
  remove: (id: number) =>
    apiRequest<{ ok: true }>(`/api/regions/${id}`, { method: 'DELETE' }),
};

export interface EmployeesListResponse {
  employees: EmployeeWithAttendance[];
  regions: RegionRecord[];
  /** Ids of every employee visible to the current user. */
  employeeIds: string[];
  syncedAt: string;
}

export const employeesApi = {
  list: (cluster?: string | null) => {
    const query = cluster ? `?cluster=${encodeURIComponent(cluster)}` : '';
    return apiRequest<EmployeesListResponse>(`/api/employees${query}`);
  },
  lookup: (empId: string) =>
    apiRequest<{ employee: EmployeeWithAttendance | null; access: EmployeeAccess | null }>(
      `/api/employees/lookup/${encodeURIComponent(empId.trim())}`
    ),
  createWalkIn: (input: CreateWalkInInput) =>
    apiRequest<{ employee: EmployeeWithAttendance }>('/api/employees/walk-in', {
      method: 'POST',
      body: input,
    }),
  update: (empId: string, input: UpdateEmployeeInput) =>
    apiRequest<{ employee: EmployeeWithAttendance }>(
      `/api/employees/${encodeURIComponent(empId)}`,
      { method: 'PATCH', body: input }
    ),
  remove: (empId: string) =>
    apiRequest<{ ok: true }>(`/api/employees/${encodeURIComponent(empId)}`, {
      method: 'DELETE',
    }),
};

export interface SaveAttendanceResponse {
  employee: EmployeeWithAttendance;
  tokenBadgeDelta: TokenBadgeDelta;
  /** True when nobody was selected and the attendance record was removed. */
  reset: boolean;
  /** True when the employee record itself was removed (reset of a walk-in). */
  deleted: boolean;
  /** Whether the row should remain in the current user's roster after this change. */
  visible: boolean;
}

export interface VersionConflictPayload {
  error: string;
  code: 'VERSION_CONFLICT';
  latest: EmployeeWithAttendance;
}

export const attendanceApi = {
  save: (empId: string, input: SaveAttendanceInput) =>
    apiRequest<SaveAttendanceResponse>(`/api/attendance/${encodeURIComponent(empId)}`, {
      method: 'PUT',
      body: input,
    }),
};

export interface SyncResponse {
  employees: EmployeeWithAttendance[];
  regions: RegionRecord[];
  employeeIds: string[];
  fullReloadRequired: boolean;
  syncedAt: string;
}

export const syncApi = {
  sync: (since?: string | null, cluster?: string | null) => {
    const params = new URLSearchParams();
    if (since) params.set('since', since);
    if (cluster) params.set('cluster', cluster);
    const qs = params.toString();
    return apiRequest<SyncResponse>(`/api/sync${qs ? `?${qs}` : ''}`);
  },
};

export interface ImportCommitResponse {
  importedCount: number;
  regionsAdded: number;
  addedRegions?: string[];
  mode: 'merge' | 'replace';
}

export interface ResetEventResponse {
  ok: true;
  targets: ResetTargets;
  requiresRelogin: boolean;
  syncedAt: string;
}

export const dataApi = {
  previewImport: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest<ImportPreviewResponse>('/api/data/import/preview', {
      method: 'POST',
      body: formData,
    });
  },
  commitImport: (input: ImportCommitInput) =>
    apiRequest<ImportCommitResponse>('/api/data/import/commit', {
      method: 'POST',
      body: input,
    }),
  downloadTemplate: (format: 'csv' | 'xlsx') =>
    downloadBlob(`/api/data/template?format=${format}`, `markme-template.${format}`),
  downloadExcelExport: () => downloadBlob('/api/data/export/excel', 'markme-attendance.xlsx'),
  downloadCsvExport: (params?: { cluster?: string; status?: string }) => {
    const sp = new URLSearchParams();
    if (params?.cluster) sp.set('cluster', params.cluster);
    if (params?.status) sp.set('status', params.status);
    const qs = sp.toString();
    return downloadBlob(
      `/api/data/export/csv${qs ? `?${qs}` : ''}`,
      'markme-attendance.csv'
    );
  },
  downloadBackup: () => downloadBlob('/api/data/backup', 'markme-backup.db'),
  resetEvent: (input: ResetEventInput) =>
    apiRequest<ResetEventResponse>('/api/data/reset', {
      method: 'POST',
      body: input,
    }),
};

export const auditApi = {
  list: (limit = 100) => apiRequest<{ logs: AuditLogRecord[] }>(`/api/audit?limit=${limit}`),
};
