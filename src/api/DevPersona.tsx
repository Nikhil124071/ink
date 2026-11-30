import { useApi } from './ApiProvider';

const PERSONAS = [
  ['sm@sim.aliens.test', 'Studio Manager · SIM01'],
  ['ces@sim.aliens.test', 'CES · SIM01, SIM02'],
  ['artist@sim.aliens.test', 'Artist · Sim Artist 001'],
  ['tl@sim.aliens.test', 'Team Leader · SIM01'],
  ['cm@sim.aliens.test', 'Cluster Manager · SIM-C1'],
  ['designops@sim.aliens.test', 'Design Ops Manager'],
  ['revenue@sim.aliens.test', 'Director of Revenue'],
  ['director@sim.aliens.test', 'Director'],
  ['admin@sim.aliens.test', 'System Admin'],
] as const;

/** Local development only: switch between simulated test personas. Never shown in production builds. */
export function DevPersona() {
  const { devMode, devUser, setDevUser, status } = useApi();
  if (!devMode) return null;
  return (
    <div
      className="dev-persona"
      style={{
        background: 'var(--surface)',
        border: '1px dashed var(--border-button)',
        borderRadius: 12,
        padding: '6px 10px',
        fontSize: 12,
        color: 'var(--text-2)',
        display: 'flex',
        gap: 6,
        alignItems: 'center',
      }}
    >
      <label htmlFor="dev-persona">{import.meta.env.VITE_DEMO_BACKEND === 'true' ? 'Demo · view as' : 'Test persona'}</label>
      <select
        id="dev-persona"
        value={devUser ?? ''}
        onChange={(e) => setDevUser(e.target.value || null)}
        style={{ background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: 8, fontSize: 12, padding: 4 }}
      >
        {PERSONAS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
        <option value="">Google sign-in</option>
      </select>
      <span aria-live="polite">{status === 'ready' ? '●' : '○'}</span>
      {import.meta.env.VITE_DEMO_BACKEND === 'true' && (
        <button
          type="button"
          title="Delete this browser's demo data and start fresh"
          onClick={() => import('../demo/browserApi').then((m) => m.resetDemoData())}
          style={{ background: 'transparent', color: 'var(--text-2)', border: '1px solid var(--border-strong)', borderRadius: 8, fontSize: 12, padding: '2px 6px', cursor: 'pointer' }}
        >
          Reset
        </button>
      )}
    </div>
  );
}
