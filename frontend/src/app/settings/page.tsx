"use client";

import { useEffect, useState } from 'react';
import { Globe, Cpu, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useStageIntent } from '@/hooks/use-stage-intent';
import { defaultAppSettings, readAppSettings, saveAppSettings, validateAppSettings, type AppSettings } from '@/lib/app-settings';

const fieldClass = 'w-full rounded-md border border-default bg-elevated px-3 py-2 font-mono text-[13px] text-primary outline-none focus-visible:border-focus';
const labelClass = 'mb-1.5 block text-[12px] text-secondary';

export default function SettingsPage() {
  useStageIntent({ specimen: 'none', hud: 'none', surface: 'glass-full' });
  const [settings, setSettings] = useState<AppSettings>(defaultAppSettings);
  const [notice, setNotice] = useState('');
  useEffect(() => setSettings(readAppSettings()), []);
  const errors = validateAppSettings(settings);
  const invalid = Object.keys(errors).length > 0;
  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setNotice(''); setSettings(current => ({ ...current, [key]: value }));
  };
  const error = (key: keyof AppSettings) => errors[key] ? <p id={`${key}-error`} className="mt-1 text-xs text-error" role="alert">{errors[key]}</p> : null;
  const save = () => {
    try { saveAppSettings(settings); setNotice('Settings saved. New simulations use these defaults; existing runs keep their original inputs.'); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Settings could not be saved. Check browser storage permissions.'); }
  };
  return <div className="mx-auto flex max-w-[720px] flex-col pb-8">
    <h1 className="hud text-xl font-semibold text-primary">Settings</h1>
    <p className="mt-2 text-sm leading-relaxed text-secondary">Choose connection details and defaults for future work. The hosted analytical solver needs no local installation.</p>
    <section data-guide="settings-connection" className="mt-6 rounded-lg border border-subtle bg-surface p-6">
      <h2 className="flex items-center gap-2 font-semibold text-primary"><Globe size={16}/> Optional external FEM service</h2>
      <p className="my-4 text-sm leading-relaxed text-secondary">API URL is the address of your external Python service for full 3D FEM. It is used when you select External FEM API in Compute mode. Hosted calculations always use this application&apos;s server.</p>
      <label htmlFor="apiUrl" className={labelClass}>External FEM API URL</label>
      <input id="apiUrl" type="url" value={settings.apiUrl} onChange={event => update('apiUrl', event.target.value)} className={fieldClass} aria-invalid={!!errors.apiUrl} aria-describedby={errors.apiUrl ? 'apiUrl-error' : undefined}/>{error('apiUrl')}
      <label htmlFor="wsUrl" className={`${labelClass} mt-4`}>WebSocket URL (optional)</label>
      <input id="wsUrl" type="text" value={settings.wsUrl} onChange={event => update('wsUrl', event.target.value)} placeholder="Derived from API URL when blank" className={fieldClass} aria-invalid={!!errors.wsUrl} aria-describedby={errors.wsUrl ? 'wsUrl-error' : undefined}/>{error('wsUrl')}
      <p className="mt-2 text-xs leading-relaxed text-secondary">WebSocket provides live FEM progress. Leave it blank to derive the address from the API URL. Hosted mode does not use this connection.</p>
      <details className="mt-4 rounded border border-subtle p-3 text-sm text-secondary"><summary className="cursor-pointer font-semibold text-primary">How to connect an external service</summary>
        <p className="mt-3 leading-relaxed">If you have repository access, clone the project and follow its backend instructions to start Docker Compose. Then save the published service URL here and select External FEM API in Compute mode. A deployed Python service can be used instead of a local installation.</p>
        {/* O link "Repository and setup instructions" apontava para um
            repositório que responde 404 ao público. Enquanto ele não for
            publicado, o texto diz a verdade em vez de oferecer um link morto. */}
        <p className="mt-2 leading-relaxed text-tertiary">The source repository is not public: the setup instructions travel with the repository, so request access from the author. Hosted analytical mode needs no repository and no local installation.</p>
      </details>
    </section>
    <section data-guide="settings-solver" className="mt-4 rounded-lg border border-subtle bg-surface p-6">
      <h2 className="mb-4 flex items-center gap-2 font-semibold text-primary"><Cpu size={16}/> New simulation defaults</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><div>
        <label htmlFor="defaultTimeSteps" className={labelClass}>Time steps (1–500)</label>
        <input id="defaultTimeSteps" type="number" min={1} max={500} step={1} value={Number.isNaN(settings.defaultTimeSteps) ? '' : settings.defaultTimeSteps} onChange={event => update('defaultTimeSteps', event.target.value === '' ? NaN : Number(event.target.value))} className={fieldClass} aria-invalid={!!errors.defaultTimeSteps} aria-describedby={errors.defaultTimeSteps ? 'defaultTimeSteps-error' : undefined}/>{error('defaultTimeSteps')}
      </div><div>
        <label htmlFor="defaultTolerance" className={labelClass}>FEM convergence tolerance (dimensionless)</label>
        <input id="defaultTolerance" type="text" value={settings.defaultTolerance} onChange={event => update('defaultTolerance', event.target.value)} className={fieldClass} aria-invalid={!!errors.defaultTolerance} aria-describedby={errors.defaultTolerance ? 'defaultTolerance-error' : undefined}/>{error('defaultTolerance')}
      </div></div>
      <p className="mt-3 text-xs leading-relaxed text-secondary">Tolerance applies to the FEM engine (1e-12–1e-3). Analytical calculations use the closed-form solution. Mesh size is set and checked in New simulation; the engine selects its supported solver method.</p>
    </section>
    <section data-guide="settings-display" className="mt-4 rounded-lg border border-subtle bg-surface p-6">
      <h2 className="mb-4 flex items-center gap-2 font-semibold text-primary"><Eye size={16}/> Result display defaults</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><div>
        <label htmlFor="defaultField" className={labelClass}>Default field</label>
        <select id="defaultField" value={settings.defaultField} onChange={event => update('defaultField', event.target.value as AppSettings['defaultField'])} className={fieldClass}><option value="displacement">Displacement (m)</option><option value="pressure">Pore pressure (Pa)</option><option value="von_mises">Von Mises stress (Pa)</option></select>
      </div><div>
        <label htmlFor="defaultColorMap" className={labelClass}>Colour map</label>
        <select id="defaultColorMap" value="turbo" disabled className={fieldClass}><option value="turbo">Turbo — consistent across result views</option></select>
      </div></div>
      <p className="mt-3 text-xs leading-relaxed text-secondary">Results open on pore pressure by default: its dissipation shows consolidation as it progresses, while displacement often reaches most of its final value within the first steps (undrained response to loading).</p>
      <label className="mt-5 flex cursor-pointer items-center gap-3 text-sm text-secondary"><input type="checkbox" checked={settings.wireframeDefault} onChange={event => update('wireframeDefault', event.target.checked)} className="accent-[var(--accent-primary)]"/>Show mesh edges when opening a result</label>
    </section>
    <div data-guide="settings-save" className="mt-6 flex flex-wrap items-center justify-end gap-3">
      {notice && <p role="status" className="text-sm text-secondary">{notice}</p>}
      {invalid && <p className="text-sm text-error">Correct the highlighted fields before saving.</p>}
      <Button onClick={save} disabled={invalid}>Save changes</Button>
    </div>
  </div>;
}
