export const SETTINGS_KEY = 'poro3d-settings';
export const SETTINGS_EVENT = 'poro3d:settings-changed';
export const FIELD_OPTIONS = ['displacement', 'pressure', 'von_mises'] as const;
export interface AppSettings {
  apiUrl: string;
  wsUrl: string;
  defaultTimeSteps: number;
  defaultTolerance: string;
  defaultColorMap: string;
  defaultField: typeof FIELD_OPTIONS[number];
  wireframeDefault: boolean;
}
export function defaultAppSettings(): AppSettings {
  return { apiUrl: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000',
    wsUrl: process.env.NEXT_PUBLIC_WS_URL || '', defaultTimeSteps: 100,
    defaultTolerance: '1e-6', defaultColorMap: 'turbo', defaultField: 'displacement', wireframeDefault: false };
}
export function validServiceUrl(value: unknown, websocket = false): boolean {
  if (websocket && value === '') return true;
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (websocket ? ['ws:', 'wss:'] : ['http:', 'https:']).includes(url.protocol) &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
export function validateAppSettings(settings: AppSettings): Partial<Record<keyof AppSettings, string>> {
  const errors: Partial<Record<keyof AppSettings, string>> = {};
  if (!validServiceUrl(settings.apiUrl)) errors.apiUrl = 'Enter an http:// or https:// service URL without credentials, query or fragment.';
  if (!validServiceUrl(settings.wsUrl, true)) errors.wsUrl = 'Enter a ws:// or wss:// URL, or leave blank to derive it from the API URL.';
  if (!Number.isInteger(settings.defaultTimeSteps) || settings.defaultTimeSteps < 1 || settings.defaultTimeSteps > 500)
    errors.defaultTimeSteps = 'Use a whole number from 1 to 500 time steps.';
  const tolerance = Number(settings.defaultTolerance);
  if (!settings.defaultTolerance?.trim() || !Number.isFinite(tolerance) || tolerance < 1e-12 || tolerance > 1e-3)
    errors.defaultTolerance = 'Use a tolerance from 1e-12 to 1e-3.';
  if (!FIELD_OPTIONS.includes(settings.defaultField)) errors.defaultField = 'Choose displacement, pressure or von Mises stress.';
  if (settings.defaultColorMap !== 'turbo') errors.defaultColorMap = 'The current result viewer uses the Turbo colour map.';
  if (typeof settings.wireframeDefault !== 'boolean') errors.wireframeDefault = 'Choose on or off.';
  return errors;
}
export function readAppSettings(): AppSettings {
  const defaults = defaultAppSettings();
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const candidate = Object.fromEntries(Object.keys(defaults).map(key => [key, raw[key] ?? defaults[key as keyof AppSettings]])) as unknown as AppSettings;
    const errors = validateAppSettings(candidate);
    return Object.fromEntries(Object.entries(candidate).map(([key, value]) => [key, errors[key as keyof AppSettings] ? defaults[key as keyof AppSettings] : value])) as unknown as AppSettings;
  } catch { return defaults; }
}
export function saveAppSettings(settings: AppSettings): void {
  const errors = validateAppSettings(settings);
  if (Object.keys(errors).length) throw new Error(Object.values(errors).join(' '));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, apiUrl: settings.apiUrl.replace(/\/+$/, ''), wsUrl: settings.wsUrl.replace(/\/+$/, '') }));
  window.dispatchEvent(new Event(SETTINGS_EVENT));
}
