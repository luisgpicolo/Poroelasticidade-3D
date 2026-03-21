export function Header() {
  return (
    <header
      className="flex h-14 items-center justify-between border-b px-6"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-primary)',
      }}
    >
      <h1 className="text-lg font-semibold tracking-tight">
        Poroelasticidade 3D
      </h1>

      {/* User menu */}
      <div className="flex items-center gap-3">
        <span
          className="text-sm"
          style={{ color: 'var(--text-tertiary)' }}
        >
          v0.1.0
        </span>
        <div
          className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-medium"
          style={{
            backgroundColor: 'var(--accent-subtle)',
            color: 'var(--accent-primary)',
          }}
        >
          U
        </div>
      </div>
    </header>
  );
}
