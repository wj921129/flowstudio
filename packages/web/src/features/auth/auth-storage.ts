export const DIAGRAM_SIGNS_STORAGE_KEY = 'fs-diagram-signs';
export const ADMIN_TOKEN_STORAGE_KEY = 'fs-admin-token';
export const USER_SIGN_STORAGE_KEY = 'fs-user-sign';
export const USER_SIGN_PROMPTED_KEY = 'fs-user-sign-prompted';

function readSignsMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DIAGRAM_SIGNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function writeSignsMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(DIAGRAM_SIGNS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function getDiagramSign(diagramId: string): string | null {
  if (!diagramId) return null;
  const val = readSignsMap()[diagramId];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

export function setDiagramSign(diagramId: string, sign: string): void {
  if (!diagramId) return;
  const trimmed = sign.trim();
  if (!trimmed) {
    removeDiagramSign(diagramId);
    return;
  }
  const map = readSignsMap();
  map[diagramId] = trimmed;
  writeSignsMap(map);
}

export function removeDiagramSign(diagramId: string): void {
  if (!diagramId) return;
  const map = readSignsMap();
  if (!(diagramId in map)) return;
  delete map[diagramId];
  writeSignsMap(map);
}

export function getAdminToken(): string | null {
  try {
    const raw = sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function setAdminToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, trimmed);
    else sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {}
}

export function clearAdminToken(): void {
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {}
}

export function getUserSign(): string | null {
  try {
    const raw = localStorage.getItem(USER_SIGN_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function setUserSign(sign: string): void {
  try {
    const trimmed = sign.trim();
    if (trimmed) localStorage.setItem(USER_SIGN_STORAGE_KEY, trimmed);
    else localStorage.removeItem(USER_SIGN_STORAGE_KEY);
  } catch {}
}

export function clearUserSign(): void {
  try {
    localStorage.removeItem(USER_SIGN_STORAGE_KEY);
  } catch {}
}

export function hasPromptedUserSign(): boolean {
  try {
    return localStorage.getItem(USER_SIGN_PROMPTED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markUserSignPrompted(): void {
  try {
    localStorage.setItem(USER_SIGN_PROMPTED_KEY, '1');
  } catch {}
}

export function buildWsAuthToken(diagramId: string): string {
  const adminToken = getAdminToken();
  if (adminToken) return `admin:${adminToken}`;
  const userSign = getUserSign();
  const sign = getDiagramSign(diagramId) || extractSignFromLocation();
  if (userSign && sign) return `user:${userSign};sign:${sign}`;
  if (userSign) return `user:${userSign}`;
  if (sign) return `sign:${sign}`;
  return '';
}

export function extractSignFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    const sign = hashParams.get('sign')?.trim();
    if (sign) return sign;
  }
  const searchParams = new URLSearchParams(window.location.search || '');
  const sign = searchParams.get('sign')?.trim();
  return sign || null;
}

export function stripSignFromLocation(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  let search = window.location.search || '';
  let changed = false;
  if (search.includes('sign=')) {
    const searchParams = new URLSearchParams(search);
    if (searchParams.has('sign')) {
      searchParams.delete('sign');
      const nextSearch = searchParams.toString();
      search = nextSearch ? `?${nextSearch}` : '';
      changed = true;
    }
  }
  let hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    if (hashParams.has('sign')) {
      hashParams.delete('sign');
      const nextQuery = hashParams.toString();
      hash = nextQuery ? `${hash.slice(0, qIdx)}?${nextQuery}` : hash.slice(0, qIdx);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState(null, '', `${window.location.pathname}${search}${hash}`);
  }
}

export function buildReadOnlyShareUrl(diagramId: string): string {
  const origin = window.location.origin;
  const pathname = window.location.pathname;
  return `${origin}${pathname}#/diagram/${encodeURIComponent(diagramId)}`;
}

export function buildEditShareUrl(diagramId: string, editSign: string): string {
  const origin = window.location.origin;
  const pathname = window.location.pathname;
  return `${origin}${pathname}#/diagram/${encodeURIComponent(diagramId)}?sign=${encodeURIComponent(editSign)}`;
}
