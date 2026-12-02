# ChromiumCloud

ChromiumCloud is a self-hosted web gateway for persistent Chromium workspaces. The repository contains an Express application, a SQLite database, and a Docker-backed Chromium session manager. The web client is served from `public/`.

## Table of contents

- [Current scope](#current-scope)
- [Requirements](#requirements)
- [Installation and deployment](#installation-and-deployment)
- [Operations](#operations)
- [Routes](#routes)
- [Architecture](#architecture)
- [Security](#security)
- [Verification status](#verification-status)

## Current scope

- Server-side login with Argon2id password hashes, HTTP-only secure cookies, CSRF tokens, rate-limited login attempts, and admin/user roles.
- Persistent SQLite account, authentication-session, browser-session UUID, and audit records.
- One persistent Chromium profile per account, started on demand in a resource-limited container.
- Authenticated reverse proxy for browser HTTP and WebSocket traffic.
- Admin pages for users, browser state, resource snapshots, settings, exports, and audit records.
- Up to 11 concurrent browser containers by default. Change `MAX_SESSIONS` to fit the host's available resources.

A browser-session UUID is a stable identifier for an account's current browser profile. It does not create multiple browser profiles for one account. Existing Chromium profiles on the host have not been mapped automatically; follow the [host audit and preservation](#host-audit-and-preservation) steps before deployment.

## Requirements

- Ubuntu or another Linux host with Docker Engine and the Docker Compose plugin.
- The existing Docker network `nginx-proxy-manager_default`.
- Sufficient memory for the configured number of Chromium containers (each is limited to 1.2 GiB and 0.5 CPU by the session manager).
- A TLS-terminating reverse proxy. ChromiumCloud sets secure authentication cookies.

## Installation and deployment

### Host audit and preservation

Do not start this Compose project until the host's existing Chromium container and profile volume have been identified and backed up. Run these read-only inventory commands on the Ubuntu Docker host:

```sh
docker ps -a --no-trunc
docker network ls
docker volume ls
docker inspect <existing-chromium-container>
```

Inspect the container's mounts and reverse-proxy labels, then take a separate backup of its profile volume. Do not remove, recreate, rename, or mount that profile into a new account until its ownership and current contents are confirmed. The existing browser at `chrome.theoserver.duckdns.org` was not inspectable from the development environment used for this implementation.

The app currently names managed containers `chromium-u-<user-id>` and profile volumes `chromiumcloud_profile_<user-id>`. Its SQLite database assigns each account a stable browser-session UUID. A pre-existing profile is preserved only if the host operator deliberately maps the verified profile volume to the correct account; no automatic mapping is safe without the host inventory.

### Prerequisites

- Docker Engine and Docker Compose plugin on the Ubuntu host.
- The pre-existing external network `nginx-proxy-manager_default`.
- A working TLS reverse proxy and DNS records managed separately.
- Adequate host capacity. Each browser container is capped at 1.2 GiB RAM and 0.5 CPU; the default maximum is 11 concurrent containers.

Check that the NPM network exists before deployment:

```sh
docker network inspect nginx-proxy-manager_default
```

The Compose file will create a project network named `chromiumcloud-browser`. It does not publish ports on the host and does not change NPM or any other container.

### Configure and start

1. Copy `.env.example` to `.env` and set a unique administrator password (at least 24 random characters is recommended). Keep the file private and readable only by the deployment operator.
2. Review the existing containers, networks, and volumes before changing anything. Back up the Chromium profile you intend to preserve.
3. Start the gateway:

   ```sh
   docker compose up -d --build
   docker compose ps
   docker compose logs --tail=100 chromium-gateway
   ```

Registration is disabled by default. The first startup creates the admin account only if the database contains no users; changing bootstrap credentials later does not reset an existing account.

The gateway listens on port `3000` inside Docker. Chromium containers also listen on `3000` inside the browser network. Neither port is published to the host. Session containers are created dynamically when a user first signs in or opens their browser.

### Nginx Proxy Manager

Create or verify the Proxy Host entries manually; this project never edits NPM configuration:

- `chromium.theoserver.duckdns.org` -> `http://chromium-gateway:3000`
- Enable WebSocket support for the ChromiumCloud host.
- Attach NPM's existing `nginx-proxy-manager_default` network to the gateway (Compose already attaches the gateway to that external network).
- Configure a valid TLS certificate and force HTTPS. Authentication cookies are `Secure` and will not be sent over plain HTTP.

Do not point `chrome.theoserver.duckdns.org` at ChromiumCloud unless the existing personal browser has been independently backed up and you explicitly intend to change its routing. No Proxy Host changes are made automatically. An `admin.` hostname is optional; the application already protects `/admin` by role.

### Users and sessions

The bootstrap administrator can create accounts in `/admin`. Self-registration is disabled unless `ALLOW_REGISTRATION=true` is explicitly configured. Each account receives one browser-session UUID and one persistent profile volume. The UUID in `/session/:uuid` is checked against the authenticated account on the server; knowing another user's UUID is insufficient.

Stopping or restarting a browser container does not delete its named profile volume. Deleting a user removes the Docker container but does not currently delete the persistent profile volume. Treat volume cleanup as a separate, explicitly confirmed data-destruction task.

### Backups and restore

Back up both the SQLite volume (`chromiumcloud_chromium-gateway-data` under the default Compose project name) and each `chromiumcloud_profile_<user-id>` volume. The project script can archive volumes:

```sh
BACKUP_DIR=/path/on/backup-storage ./scripts/backup.sh
```

The script creates temporary Alpine helper containers and requires Docker access. Store backups encrypted and outside the project directory. Verify the actual volume names with `docker volume ls`; a Compose project name override changes the database volume's prefix.

For restoration, stop only this project's gateway and affected browser containers, make a copy of the current target volumes, then restore each archive into its corresponding named volume. Confirm ownership and volume names before running any restore command. Start the project again and check account-to-profile mapping. No restore was performed as part of this implementation.

### Troubleshooting

- Compose cannot find the NPM network: verify the exact external network name; do not create or rename NPM's network from this project.
- Browser shows a gateway error: check gateway logs, image pull status, browser container state, and that both gateway and browser containers share `chromiumcloud-browser`.
- Login cookie is missing: access through HTTPS and verify the proxy forwards the original host and scheme.
- Browser session starts blank: stop and inspect the mapped profile volume before making changes; do not reset or delete the volume.
- Health endpoint: `GET /health` on the gateway reports process status and configured session capacity.

## Operations

```sh
docker compose logs -f chromium-gateway
docker compose restart chromium-gateway
docker compose down
```

`docker compose down` stops and removes the gateway container and Compose network, but retains named volumes. Do not use `-v` unless you deliberately intend to delete application data.

Back up SQLite data and browser profile volumes before upgrades or restoration work. The existing `scripts/backup.sh` requires Docker access and backs up volumes whose names match this project's current naming convention.

## Routes

- `/` home page
- `/login` sign-in
- `/session` redirects to the signed-in user's UUID session
- `/session/:uuid` owner-checked browser workspace
- `/admin` admin console
- `/health` process health endpoint

The requested public hostnames are `chromium.theoserver.duckdns.org` for the application and `chrome.theoserver.duckdns.org` for the existing personal browser. These DNS and NPM entries must be configured and verified on the server; this repository does not edit them.

## Architecture

### Request path

```text
User browser --HTTPS--> Nginx Proxy Manager --existing Docker network--> Express gateway
                                                               |
                                                    private browser bridge
                                                               |
                                          per-account Chromium containers
```

Nginx Proxy Manager remains an external dependency. The gateway joins its existing `nginx-proxy-manager_default` network and the project-managed `chromiumcloud-browser` network. Browser containers are attached only to the latter. No host ports are published by this Compose file.

### Application components

- `server.js`: Express routes, HTML delivery, authentication middleware, admin endpoints, audit calls, HTTP and WebSocket proxying.
- `src/auth.js`: opaque authentication tokens, Argon2id password hashing using Node's built-in crypto API, secure cookies, CSRF validation, role checks, same-origin checks.
- `src/db.js`: synchronous SQLite access and additive schema migrations. SQLite is stored in `/data` on a named volume.
- `src/containers.js`: Docker CLI wrapper, dynamic container lifecycle, readiness polling, idle stop, per-container limits, and resource collection.
- `public/`: static HTML, CSS, and browser-side code.

The gateway uses the Docker socket to create and manage session containers. It does not expose Docker APIs or commands through user-facing HTTP endpoints, but compromise of the gateway has host-level Docker impact. Treat the gateway as a trusted administrative service.

### Identity and persistence

`users` store account identity, role, activity state, and Argon2id hashes. `sessions` store hashed authentication tokens and expiry. `browser_sessions` store one UUID per user, creation time, and last activity. Migrations backfill a UUID for existing users without changing their user ID, container name, or profile volume name.

The current manager supports one Chromium profile per account. A container named `chromium-u-<user-id>` mounts the account's persistent `chromiumcloud_profile_<user-id>` volume at `/config`. Container restarts retain that volume. Session UUIDs are validated and resolved server-side; the page and browser proxy reject requests unless the UUID belongs to the authenticated user.

Browser containers are created on demand from `CHROMIUM_IMAGE`, with a 1.2 GiB memory cap, 0.5 CPU limit, 1 GiB shared memory, and a configurable concurrency ceiling. `IDLE_STOP_MS` controls idle shutdown. The Compose project does not define ten fixed browser services.

### Browser display

The LinuxServer Chromium image provides its browser UI over HTTP on container port 3000. The gateway reverse-proxies regular HTTP and WebSocket requests under `/browser/:uuid/`; the session page embeds that path and offers full-screen display. noVNC is provided by the Chromium image rather than a separate project service.

### Database schema

- `users`: account data and role.
- `sessions`: authenticated web sessions; token values are stored as hashes.
- `browser_sessions`: stable browser UUID per account.
- `audit_log`: account and administrative activity.

Database migrations are performed at startup with `CREATE TABLE IF NOT EXISTS` and additive column checks. This is intentionally a small SQLite deployment; use a managed database and a migration framework before multi-instance operation.

### Isolation boundaries and limitations

Each account's Chromium process runs in a separate container with a distinct `/config` volume. The gateway checks browser-session ownership before proxying. Browser containers currently share one user-defined Docker bridge network; they are not mutually network-segmented, and the deployment has not been tested against hostile tenant workloads. Do not treat this configuration as a hardened public multi-tenant service without per-session network isolation and a restricted Docker API proxy.

The existing personal profile at `chrome.theoserver.duckdns.org` was not visible from the environment used to edit this repository. ChromiumCloud does not inspect, import, reset, or replace it. The operator must identify its container and volume on the Docker host and establish a verified mapping before deployment.

The current implementation provisions one browser session per account, not multiple UUID sessions for one account. Admin functionality manages users and their associated browser containers; full independent session CRUD and destructive profile-reset workflows are not implemented.

## Security

### Controls in the application

- Passwords are hashed with Argon2id; authentication tokens are random and only their SHA-256 hashes are persisted.
- Authentication cookies are HttpOnly, Secure, SameSite=Lax, and scoped to `/`. Use HTTPS end to end through NPM.
- Mutating authenticated API calls require a session-bound CSRF token and same-origin validation.
- Login attempts are rate-limited in process. Authorization and browser-session ownership are checked on the server.
- SQL statements use SQLite prepared statements. Admin-rendered database values are HTML-escaped.
- Audit entries record security and administrative events; passwords, cookies, and authentication tokens must never be logged.
- The Compose file publishes no host ports. Browser containers are not attached to NPM's network.

### Deployment requirements

- Replace the example admin password before first startup. Restrict `.env` permissions and keep it out of source control.
- Keep `ALLOW_REGISTRATION=false` unless public signup is deliberately required.
- Terminate TLS at NPM and enable WebSocket proxying. Do not expose the gateway or Chromium container ports directly to the Internet.
- Back up SQLite and every profile volume before upgrades. Encrypt backups and restrict their access; Chromium profiles contain cookies and authenticated site data.
- Review and pin the Chromium image to a tested tag or digest. The current default uses `latest`, which is convenient but not reproducible.
- Monitor host memory and CPU before raising `MAX_SESSIONS`.

### Important residual risks

The gateway receives the host Docker socket. Docker access is effectively host-administrator access; a gateway compromise can create privileged workloads or access host resources. The current setup does not use a Docker socket authorization proxy.

Browser containers share the `chromiumcloud-browser` bridge. Their profile volumes are separate, but the network does not prevent one browser container from connecting to another container's reachable ports. Per-session networks or equivalent network policy are required before accepting hostile users.

The LinuxServer Chromium image, Compose deployment, and browser sandbox configuration could not be exercised in the available development environment. The existing session at `chrome.theoserver.duckdns.org` was not inspected. Do not claim that it has been preserved or mapped until the host-side container and volume have been verified.

The in-memory login limiter resets when the process restarts and does not coordinate across gateway replicas. The app is designed as a single-instance service until rate limiting and SQLite are moved to shared services.

## Verification status

The current editor environment has neither Node.js nor Docker nor a mounted Docker socket. Static editor diagnostics were available, but startup, Compose validation, authentication flows, Chromium rendering, persistence, network isolation, and the existing personal session could not be tested here. See [RAPPORT_FINAL.txt](RAPPORT_FINAL.txt) for the exact audit results and required host-side checks.
