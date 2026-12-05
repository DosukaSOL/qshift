# Deployment

Nothing has been deployed. This is the plan and the configuration reference. Do not deploy to a public host, publish packages or make the repository public without the owner's approval.

## Process

One Node process serves the API and the web app.

```bash
NODE_ENV=production \
QSHIFT_HOST=127.0.0.1 QSHIFT_PORT=8787 \
QSHIFT_RPC_MAINNET=https://<your-provider> \
node apps/api/src/main.ts
```

| Variable | Default | Notes |
| --- | --- | --- |
| `QSHIFT_HOST` | `127.0.0.1` | Bind to loopback and put a TLS-terminating reverse proxy in front |
| `QSHIFT_PORT` | `8787` | |
| `QSHIFT_RPC_MAINNET`, `_DEVNET`, `_TESTNET` | public endpoints | HTTPS only. Treat a URL containing a key as a secret |
| `QSHIFT_RATE_LIMIT_PER_MIN` | `30` | Per client, scan and verify endpoints |
| `QSHIFT_TRUST_PROXY` | `0` | Set to `1` only behind a proxy you control that sets `X-Forwarded-For` |
| `QSHIFT_FIXTURE_MODE` | `0` | Refused when `NODE_ENV=production` |

## Hardening checklist

- [ ] TLS at the proxy; HSTS at the proxy.
- [ ] `NODE_ENV=production`.
- [ ] RPC URL injected from a secret manager, not a file in the repository.
- [ ] Proxy access logs do not record query strings or full paths if you want the same privacy as the application logs.
- [ ] Process runs as an unprivileged user with a read-only file system.
- [ ] Health check on `/healthz`, readiness on `/readyz`.

## Not built yet

Persistence (reports live in memory and are lost on restart), metrics and tracing, backups, a status page and a runbook. See `docs/BUILD_STATUS.md`.

## Rollback

The service is stateless today: roll back by starting the previous commit. Once PostgreSQL is wired, migrations must be forward-only with a tested restore.
