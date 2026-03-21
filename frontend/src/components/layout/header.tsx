export function Header() {
  return (
    <header className="flex h-14 items-center justify-between border-b border-gray-200 bg-white px-6">
      <h1 className="text-lg font-semibold tracking-tight">
        Poroelasticidade 3D
      </h1>

      {/* User menu */}
      <div className="flex items-center gap-3">
        <span className="text-sm text-gray-500">v0.1.0</span>
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-medium text-blue-700">
          U
        </div>
      </div>
    </header>
  );
}
