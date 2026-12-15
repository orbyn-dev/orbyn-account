# Orbyn Account

The dedicated account portal (`account.orbyn.dev`) for managing Orbyn accounts: OPAQUE sign-up and sign-in, two-factor sign-in, data protection, trusted devices, and account deletion.

It is a standalone React and TypeScript web application in the Orbyn house style, connecting directly to [orbyn-engine](https://github.com/orbyn-dev/orbyn-engine) (`http://127.0.0.1:8080` locally, `https://api-staging.orbyn.dev` on staging, `https://api.orbyn.dev` in production).

Status: early. Nothing here is released.

Product-line setup and cross-repo architecture live in [orbyn-doc](https://github.com/orbyn-dev/orbyn-doc). The UI designs live in [orbyn-designs](https://github.com/orbyn-dev/orbyn-designs) — note that `orbyn-designs` is open-source for **Orbyn products only**; the Orbyn name, logos, and design assets are not licensed for third-party or unrelated products.

## Layout

- `src/features/portal/`: the account portal shell and pages (`/protection`, `/protection/two-factor`, `/devices`, `/delete-account`).
- `src/features/account/`: OPAQUE authentication, device approval, two-factor, protection, and isolated email-callback pages (`/cancel-deletion`, `/delete-unused`).
- `src/generated/`: wire types and WebAssembly crypto bindings generated from `orbyn-engine`. Do not edit by hand.
- `scripts/`: contract/WASM sync scripts (`generate.mjs`, `wasm.mjs`, `binaryen.mjs`) and CSP header generator (`headers.mjs`).
- `deploy/nginx.conf`, `Dockerfile` & `compose.staging.yaml`: unprivileged static nginx container and standalone staging compose.
- [docs/deployment.md](docs/deployment.md): build-time CSP headers, Docker Compose, Cloudflare deployment, and cutover runbook.

## Local development

```bash
cp .env.example .env
npm install
npm run dev
```

The dev server runs on port `5174` (`http://localhost:5174`) and points to `VITE_ENGINE_URL` (`http://127.0.0.1:8080` by default in `.env.example`).

## Hosted sign-in for the Compute dashboard

Choose **Sign in with Orbyn** in the Compute web dashboard. Account opens in the same tab at `/sign-in`. It restores the existing Account session when available or uses the normal OPAQUE sign-in, including any required second factor and device approval. Only a trusted device can authorize access. Check the displayed account and destination before choosing **Continue to Compute**. Cancel returns to Compute without issuing a code.

Account requests a one-use code from Engine and returns it in the registered destination’s fragment with the original state. Compute removes the fragment and exchanges the code with its S256 PKCE verifier. The Account session and device keys stay in Account. Compute holds a separate read-only grant in memory for at most 15 minutes. Reloading requires a new sign-in. Disconnecting in Compute revokes that grant without signing out of Account.

Use the matching row for all three services. The redirect must include the trailing slash.

| Account origin | `VITE_ENGINE_URL` | Engine `ORBYN_COMPUTE_WEB_REDIRECT_URI` |
| --- | --- | --- |
| `http://127.0.0.1:5174` | `http://127.0.0.1:8080` | `http://127.0.0.1:19090/` |
| `https://account-staging.orbyn.dev` | `https://api-staging.orbyn.dev` | `https://compute-staging.orbyn.dev/` |
| `https://account.orbyn.dev` | `https://api.orbyn.dev` | `https://compute.orbyn.dev/` |

For loopback tests, use the IP literals above and Engine’s staging environment. Set Engine’s `ORBYN_ACCOUNT_URL` to the matching Account origin and include both browser origins in `ORBYN_ALLOWED_ORIGINS`. Configure the authenticated private listener for Hub session checks. Never expose that listener through the public tunnel.

## Checks

```bash
npm run check && npm test && npm run build
```

## Deployment

See [docs/deployment.md](docs/deployment.md) for Docker / Docker Compose (`compose.staging.yaml`), Cloudflare Tunnel and Workers Static Assets setup, CSP header verification, and the cutover checklist from `orbyn-planner`.

## Licence

Orbyn Account is source-available under the [PolyForm Strict License 1.0.0](LICENSE): you may read the source and use the app for personal, non-commercial purposes, but not copy, change, or redistribute it. The engine crates it uses keep their own licences (MIT or Apache 2.0); see [orbyn-engine](https://github.com/orbyn-dev/orbyn-engine). Third-party packages keep their own licences and notices. The Orbyn name and logo are trademarks and are not licensed.
