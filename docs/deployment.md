# Deployment

This guide covers building, running, and cutting over **Orbyn Account** (`account-staging.orbyn.dev` and `account.orbyn.dev`).

## Overview and hosts

Orbyn Account is a static single-page application served behind unprivileged nginx (`deploy/nginx.conf`) or an equivalent edge host. It connects directly to `orbyn-engine` with no backend-for-frontend proxy.

| Environment | Portal host | Engine (`VITE_ENGINE_URL`) |
| --- | --- | --- |
| Local dev | `http://127.0.0.1:5174` | `http://127.0.0.1:8080` |
| Staging | `https://account-staging.orbyn.dev` | `https://api-staging.orbyn.dev` |
| Production | `https://account.orbyn.dev` | `https://api.orbyn.dev` |

## Build-time configuration and CSP headers

`VITE_ENGINE_URL` is baked into the bundle at build time:

- The JavaScript bundle talks only to that engine origin.
- `scripts/headers.mjs` reads `dist/index.html` and `VITE_ENGINE_URL` (which must be `https://` for deployed builds) and writes `/etc/nginx/snippets/security-headers.conf`:
  - Locks `connect-src` to `'self'`, the engine HTTPS origin, and its `wss:` origin.
  - Hashes the inline theme script in `index.html` (`'sha256-...'`) so no other inline script can execute.
  - Allows `'wasm-unsafe-eval'` for `orbyn-wasm` (OPAQUE and device-key crypto) without allowing `eval()`.
  - Sets `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `frame-ancestors 'none'`, and `object-src 'none'`.

Verify headers against a running deployment:

```bash
curl -fsSI https://account-staging.orbyn.dev/
```

Check that `Content-Security-Policy` includes `connect-src 'self' https://api-staging.orbyn.dev wss://api-staging.orbyn.dev` (or `api.orbyn.dev` in production) and `'wasm-unsafe-eval'`.

## Docker and Docker Compose

### Standalone Docker build and run

```bash
docker build \
  --build-arg VITE_ENGINE_URL=https://api-staging.orbyn.dev \
  --build-arg GIT_SHA="$(git rev-parse --short HEAD)" \
  -t orbyn-account:staging .

docker run --rm -d \
  --name orbyn-account \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:18083:8080 \
  orbyn-account:staging
```

For production, pass `--build-arg VITE_ENGINE_URL=https://api.orbyn.dev`.

### Docker Compose (`compose.staging.yaml`)

1. Copy `.env.staging.example` to `.env.staging` (gitignored) and adjust values:

   ```bash
   cp .env.staging.example .env.staging
   ```

2. Build and start the hardened container (unprivileged nginx on container port `8080`, bound to loopback `127.0.0.1:18083` on the host):

   ```bash
   docker compose -f compose.staging.yaml --env-file .env.staging up -d --build
   ```

3. To also run the optional Cloudflare Tunnel sidecar, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env.staging` and include `--profile tunnel`:

   ```bash
   docker compose -f compose.staging.yaml --env-file .env.staging --profile tunnel up -d --build
   ```

### Health and version checks

```bash
curl -fsS http://127.0.0.1:18083/healthz      # returns: ok
curl -fsS http://127.0.0.1:18083/version.txt  # returns: GIT_SHA baked at build time
```

## Cloudflare deployment options

### Option A: Cloudflare Tunnel (Docker Compose)

1. In Cloudflare Zero Trust -> **Networks** -> **Tunnels**, create or open a tunnel and copy its token into `CLOUDFLARE_TUNNEL_TOKEN` in `.env.staging`.
2. Add a public hostname route:
   - Hostname: `account-staging.orbyn.dev` (or `account.orbyn.dev`)
   - Service: `http://account:8080` (when running `cloudflared` via `--profile tunnel` on the compose network) or `http://127.0.0.1:18083` (when using a host-installed `cloudflared`).
3. Start the stack with `--profile tunnel` and verify `curl -fsSI https://account-staging.orbyn.dev/healthz`.

### Option B: Cloudflare Workers (Static Assets)

1. Build the static bundle for the target engine:

   ```bash
   VITE_ENGINE_URL=https://api.orbyn.dev npm run build
   ```

2. Generate the build's security headers to inspect the exact CSP and inline-script hash:

   ```bash
   VITE_ENGINE_URL=https://api.orbyn.dev node scripts/headers.mjs dist/index.html /tmp/orbyn-account-headers.conf
   cat /tmp/orbyn-account-headers.conf
   rm -f /tmp/orbyn-account-headers.conf
   ```

3. Deploy `dist/` as Static Assets on Cloudflare Workers with `not_found_handling: "single-page-application"` so SPA routes (`/protection`, `/protection/two-factor`, `/devices`, `/delete-account`, `/sign-in`, `/sign-up`, `/cancel-deletion`, `/delete-unused`) resolve to `index.html`.
4. Attach the exact security headers from step 2 via `_headers` or Worker response middleware. On `/cancel-deletion` and `/delete-unused`, enforce `Referrer-Policy: no-referrer` and ensure access logs/analytics do not record query-string tokens.

## Cutover checklist from `orbyn-planner`

1. **Engine configuration:** Confirm `orbyn-engine` has `ORBYN_ALLOWED_ORIGINS`, `ORBYN_KS_ALLOWED_ORIGINS`, and `ORBYN_ACCOUNT_URL` set to `https://account-staging.orbyn.dev` (staging) or `https://account.orbyn.dev` (production).
2. **Deploy and smoke-test `orbyn-account`:**
   - Verify `GET /healthz` (`200 ok`), `GET /version.txt`, and `Content-Security-Policy` headers.
   - Verify `/sign-in`, `/sign-up`, `/cancel-deletion`, and `/delete-unused` load cleanly and that `/cancel-deletion` and `/delete-unused` do not fetch the WASM bundle.
3. **Switch routing:** Point the Cloudflare Tunnel or DNS route for `account-staging.orbyn.dev` (or `account.orbyn.dev`) from `planner:8080` to `account:8080` (or the Cloudflare Worker).
4. **Planner handoff and link drain:** Verify `orbyn-planner` builds with `VITE_ACCOUNT_URL` pointing to `https://account-staging.orbyn.dev` (or `https://account.orbyn.dev`). Wait for existing email links to expire — 24 hours for `/delete-unused` and 7 days for `/cancel-deletion` — before removing those legacy routes from `orbyn-planner`.
