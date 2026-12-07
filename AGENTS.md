# Orbyn Account — Agent Instructions

- **Stack**: React 19, TypeScript (strict), Vite, Vitest, ESLint, WebAssembly OPAQUE crypto bindings from `orbyn-engine`.
- **Dev server**: `npm run dev` on port `5174` (`strictPort: true`).
- **Engine URL**: Set via `VITE_ENGINE_URL` (see `.env.example`, default `http://127.0.0.1:8080` locally; `https://api-staging.orbyn.dev` staging; `https://api.orbyn.dev` production).
- **Generated files**: Do not edit `src/generated/` by hand; update via `npm run generate` / `npm run wasm`.
- **Checks**: Always run `npm run check && npm test && npm run build` before finishing.
- **Hygiene**: Never commit secrets, credentials, tokens, or personal host paths. Keep the codebase strictly account-focused.
