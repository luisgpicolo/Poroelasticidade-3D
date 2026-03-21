export function Footer() {
  return (
    <footer
      className="border-t px-6 py-3"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <p
        className="text-center text-xs"
        style={{ color: 'var(--text-tertiary)' }}
      >
        Poroelasticidade 3D &mdash; Finite Element Poroelastic Simulation
        Platform
      </p>
    </footer>
  );
}
