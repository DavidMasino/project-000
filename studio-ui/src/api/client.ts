import type {
  AckWrapsResponse, AddProjectResponse, BrowseFolderResponse, DismissRunsRequest, DismissRunsResponse, GhostsResponse,
  JobActionResponse, JobResponse, KaizenResponse, KaizenWindow, LaunchRequest, PlanReviewRequest, PlaybackResponse, ProjectState,
  ProjectsResponse, RemoveProjectResponse, RestoreRunRequest, RestoreRunResponse, SaveCyclesRequest, SaveCyclesResponse,
  SaveSettingsRequest, SaveSettingsResponse, SettingsResponse, SyncResponse, Theme, UpgradeResponse, WrapsResponse,
} from './types';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

// `status` lets callers recover (404: project gone, 409: busy or conflict); `body` carries conflict details such as the
// latest saved cycles.
export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === 'string' ? body.error : `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function send(method: Method, url: string, body: object = {}): Promise<Response> {
  const init: RequestInit = method === 'GET' ? { method } : {
    method,
    headers: { 'X-Project000-Studio': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  const res = await fetch(url, init);
  if (res.ok) return res;
  const data: unknown = await res.json().catch(() => null);
  throw new ApiError(res.status, data !== null && typeof data === 'object' ? { ...data } : {});
}

async function request<T>(method: Method, url: string, body?: object): Promise<T> {
  const res = await send(method, url, body);
  return (await res.json()) as T;
}

const projectUrl = (id: string, action?: string) => `/api/projects/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

export const api = {
  listProjects: () => request<ProjectsResponse>('GET', '/api/projects'),
  addProject: (path: string) => request<AddProjectResponse>('POST', '/api/projects', { path }),
  removeProject: (id: string) => request<RemoveProjectResponse>('DELETE', projectUrl(id)),
  browseFolder: () => request<BrowseFolderResponse>('POST', '/api/browse-folder'),

  getWraps: () => request<WrapsResponse>('GET', '/api/wraps'),
  // Pass the wrap's own `ack_timestamp`, so runs that finished after it was shown stay unseen.
  ackWraps: (timestamp: string) => request<AckWrapsResponse>('POST', '/api/wraps/ack', { timestamp }),

  getState: (id: string, { refresh = false }: { refresh?: boolean } = {}) =>
    request<ProjectState>('GET', `${projectUrl(id, 'state')}${refresh ? '?refresh=1' : ''}`),
  sync: (id: string) => request<SyncResponse>('POST', projectUrl(id, 'sync')),
  getWorkbook: async (id: string, theme: Theme = 'light'): Promise<Blob> =>
    (await send('GET', `${projectUrl(id, 'workbook')}?theme=${theme}`)).blob(),
  saveCycles: (id: string, body: SaveCyclesRequest) => request<SaveCyclesResponse>('PUT', projectUrl(id, 'cycles'), body),

  launch: (id: string, body: LaunchRequest) => request<JobActionResponse>('POST', projectUrl(id, 'launch'), body),
  planReview: (id: string, body: PlanReviewRequest = {}) => request<JobActionResponse>('POST', projectUrl(id, 'plan-review'), body),
  getJob: (id: string) => request<JobResponse>('GET', projectUrl(id, 'job')),
  // Naming the job the user saw means a different, newer job is never stopped by mistake.
  cancelJob: (id: string, jobId: string) => request<JobActionResponse>('POST', projectUrl(id, 'job/cancel'), { jobId }),

  // Keys are the server's own `board.runKey` values, unchanged. At most 100 per request: see chunkDismissKeys.
  dismissRuns: (id: string, keys: string[]) =>
    request<DismissRunsResponse>('POST', projectUrl(id, 'runs/dismiss'), { keys } satisfies DismissRunsRequest),
  restoreRun: (id: string, key: string) =>
    request<RestoreRunResponse>('POST', projectUrl(id, 'runs/restore'), { key } satisfies RestoreRunRequest),

  getKaizen: (id: string, window: KaizenWindow = '7d') =>
    request<KaizenResponse>('GET', `${projectUrl(id, 'kaizen')}?window=${window}`),
  upgrade: (id: string, { dryRun = false }: { dryRun?: boolean } = {}) =>
    request<UpgradeResponse>('POST', projectUrl(id, 'upgrade'), { dryRun }),
  getPlayback: (id: string, limit?: number) =>
    request<PlaybackResponse>('GET', `${projectUrl(id, 'playback')}${limit === undefined ? '' : `?limit=${limit}`}`),
  getGhosts: (id: string) => request<GhostsResponse>('GET', projectUrl(id, 'ghosts')),
  getSettings: (id: string) => request<SettingsResponse>('GET', projectUrl(id, 'settings')),
  saveSettings: (id: string, body: SaveSettingsRequest) => request<SaveSettingsResponse>('PUT', projectUrl(id, 'settings'), body),
};
