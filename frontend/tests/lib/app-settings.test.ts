import { beforeEach, describe, expect, it } from 'vitest';
import { defaultAppSettings, readAppSettings, saveAppSettings, SETTINGS_KEY, SETTINGS_VERSION, validateAppSettings } from '@/lib/app-settings';
describe('validated application settings', () => {
  beforeEach(() => localStorage.clear());
  it('rejects unsupported fields, unsafe URLs and unbounded defaults', () => {
    const invalid = { ...defaultAppSettings(), apiUrl: 'javascript:alert(1)', defaultField: 'anything', defaultTimeSteps: 500000 };
    expect(Object.keys(validateAppSettings(invalid as ReturnType<typeof defaultAppSettings>))).toEqual(expect.arrayContaining(['apiUrl', 'defaultField', 'defaultTimeSteps']));
    expect(() => saveAppSettings(invalid as ReturnType<typeof defaultAppSettings>)).toThrow();
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
  });
  it('uses valid stored endpoints and repairs corrupted legacy values', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiUrl: 'https://compute.example.org', defaultField: 'garbage', defaultTimeSteps: -1 }));
    expect(readAppSettings().apiUrl).toBe('https://compute.example.org');
    expect(readAppSettings().defaultField).toBe('pressure');
    expect(readAppSettings().defaultTimeSteps).toBe(100);
  });
});

describe('result display defaults (settings version 2)', () => {
  beforeEach(() => localStorage.clear());

  it('opens results on pore pressure with mesh edges on when nothing is stored', () => {
    expect(defaultAppSettings().defaultField).toBe('pressure');
    expect(defaultAppSettings().wireframeDefault).toBe(true);
    expect(readAppSettings().defaultField).toBe('pressure');
    expect(readAppSettings().wireframeDefault).toBe(true);
  });

  it('gives an unversioned save that only recorded the old defaults the new defaults', () => {
    // Exactly what Settings wrote before version 2 when the visitor saved an
    // API URL without touching the display section.
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      apiUrl: 'https://compute.example.org', wsUrl: '', defaultTimeSteps: 80, defaultTolerance: '1e-7',
      defaultColorMap: 'turbo', defaultField: 'displacement', wireframeDefault: false,
    }));
    const settings = readAppSettings();
    expect(settings.defaultField).toBe('pressure');
    expect(settings.wireframeDefault).toBe(true);
    // Everything else the visitor saved is untouched.
    expect(settings.apiUrl).toBe('https://compute.example.org');
    expect(settings.defaultTimeSteps).toBe(80);
    expect(settings.defaultTolerance).toBe('1e-7');
  });

  it('keeps an unversioned value that differs from the old default: it was chosen', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ defaultField: 'von_mises', wireframeDefault: false }));
    expect(readAppSettings().defaultField).toBe('von_mises');
    expect(readAppSettings().wireframeDefault).toBe(true);
  });

  it('respects displacement and edges off when chosen after the change', () => {
    saveAppSettings({ ...defaultAppSettings(), defaultField: 'displacement', wireframeDefault: false });
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY)!);
    expect(raw.settingsVersion).toBe(SETTINGS_VERSION);
    expect(SETTINGS_VERSION).toBe(2);
    expect(readAppSettings().defaultField).toBe('displacement');
    expect(readAppSettings().wireframeDefault).toBe(false);
  });

  it('does not leak the schema marker into the settings object', () => {
    saveAppSettings(defaultAppSettings());
    expect(Object.keys(readAppSettings())).not.toContain('settingsVersion');
  });
});
