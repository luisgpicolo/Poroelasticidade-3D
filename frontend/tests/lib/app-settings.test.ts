import { beforeEach, describe, expect, it } from 'vitest';
import { defaultAppSettings, readAppSettings, saveAppSettings, SETTINGS_KEY, validateAppSettings } from '@/lib/app-settings';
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
    expect(readAppSettings().defaultField).toBe('displacement');
    expect(readAppSettings().defaultTimeSteps).toBe(100);
  });
});
