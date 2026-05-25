/// <reference types="vite/client" />

// Vite resolves `?url` / `?worker` suffixed imports to asset URLs at build
// time. The reference above declares the standard ones; this extra
// declaration covers the explicit `.mjs?url` path used to load the pdf.js
// worker, which TypeScript's module resolution otherwise can't find.
declare module '*.mjs?url' {
  const src: string;
  export default src;
}
