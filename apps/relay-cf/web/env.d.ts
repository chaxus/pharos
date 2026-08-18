/**
 * Ambient declarations for the things Vite resolves that TypeScript cannot see.
 *
 * `types: []` in this project's tsconfig keeps every `@types/*` package out on purpose — the
 * console runs in a browser and has no business seeing Node's globals. That also means no
 * package can quietly supply this declaration for us: until a dependency bump changed the
 * hoisting, `import './style.css'` typechecked only because some other package happened to
 * declare `*.css`, and the day it stopped, `tsc` failed with TS2882 in a file nobody edited.
 *
 * Stating it here costs one line and cannot be taken away by a resolver decision. Pulling in
 * all of `vite/client` instead would work too, and would drag `import.meta.env` and the rest
 * of Vite's surface in with it — more than this project imports.
 */
declare module '*.css';
