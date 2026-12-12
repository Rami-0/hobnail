# Login and security

Application data requires login. On first run, copy the setup code from the
container log (`docker logs hobnail`) or binary service journal
(`sudo journalctl -u hobnail`). Open `/app`, enter that code and set the owner
username and password (at least eight characters). Wrong codes use the login
back-off. The installer prints the code after first startup, and its Docker
LAN/VPN bind choices survive upgrades in `compose.override.yaml`. For a host
name, set `RH_ALLOWED_HOSTS`. The code works only until an owner exists;
restarting before setup generates a new code. Existing owner accounts are unaffected.

For automation, set `RH_SETUP_CODE` to 16–128 ASCII letters, digits, hyphens or
underscores before starting Hobnail. Use a randomly generated secret. The code
is printed only in the startup log and is never returned by an API or written
to the database/events. In-app container logs and environment views redact it. An empty or malformed preset prevents a fresh instance
from starting. Host recovery with `hobnail set-password` still works.

Sign in with username and password. The client returns to the requested `/app`
path; foreign origins, protocol-relative paths, backslashes and control
characters are refused. The application needs JavaScript.
The owner, sign-in and invitation forms focus Username first. Account creation
shows the eight-character password minimum and focuses Confirm password when
the passwords differ, marking that field invalid.

The Owner invites Admin and Viewer accounts, assigns roles and grants board
and integration scopes in Settings → Users. An unrestricted Admin edits normal
settings; a Viewer reads data and manages their own account. Scoped Admins can
edit granted boards/integrations, but cannot create/delete them or edit global
settings. Scoped accounts see containers only through granted boards; host-wide
Overview, Host, History, Widgets, Bookmarks and Alerts reads are refused.
An empty scope grants nothing; an unrestricted account has no scope restriction.

The Account page changes a password using the current password, lists sessions,
and revokes one or all other sessions. Password changes keep the current
session signed in and revoke all other sessions. The Owner can disable users,
change scopes/roles, sign them out and delete invited users; the sole Owner
cannot be demoted, disabled or deleted. Invitations are single-use, expire, and can be revoked.

**How it is enforced**

- The shared route gate in `src/api/access.rs` checks roles and scopes before
  dispatch. [The API reference](../api.md) lists exceptions for credential
  entry and public shell/assets/health probes.
- Every write requires an Origin (or Referer) matching Host. Authenticated
  writes additionally require `X-RH-CSRF`. `GET /api/v1/session`, `no-store`,
  supplies the token only for a valid cookie; retrying after sign-in preserves
  unsaved input without reloading the document.
- Unknown Host names return 421. IP literals, localhost, `RH_HOSTNAME` and
  `RH_ALLOWED_HOSTS` globs are accepted; `/healthz` is exempt.
- New passwords are stored as salted Argon2id hashes in SQLite, using
  7,168 KiB, five passes and one lane. This is one of the
  [equivalent OWASP profiles](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id).
  A successful login verifies a legacy 19,456 KiB/two-pass hash with its
  original settings and then replaces it atomically. A failed upgrade write
  leaves the original hash and the new session valid. The server runs one
  credential operation at a time on a blocking worker. Eight requests can
  queue asynchronously for up to five seconds, retaining only parsed
  credentials and request state. A full queue or an expired wait returns
  429 with `Retry-After: 1`.
- Sessions use 32 random bytes; only their SHA-256 is stored. The cookie is
  `HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`. Database expiry and cookie
  slide on authenticated responses. Hobnail adds `Secure` when a
  [trusted proxy](../configuration.md#incoming-reverse-proxy) reports HTTPS.
  Plain HTTP continues to work. Successful session checks share a bounded
  30-second in-process cache with live and log streams; logout, account changes,
  password changes and revocation invalidate it immediately. Expiry is checked
  on every use, including the 30-day absolute lifetime; a slide writes only
  when an extension of at least one hour is due.
- Failed logins use per-client-address exponential back-off (1, 2, 4 …
  60 seconds; IPv6 addresses share a /64 slot). Global back-off starts after
  five failures and applies only while at least three distinct address slots
  have failed within the last minute. It is capped at three seconds. An
  address with a successful sign-in in the last fifteen minutes skips the
  global delay, while its own failed-login delay still applies. One noisy
  address cannot delay everyone else's sign-in. Argon2 and the single hashing
  permit continue to bound distributed guessing work. The limiter uses the
  connection peer by default. A trusted proxy can supply the client IP via
  [`X-Forwarded-For`](../configuration.md#incoming-reverse-proxy). Password
  changes have separate per-account back-off. The client displays the retry
  countdown.
- Viewers never receive configuration, secrets, integration URL paths, container
  environment values, process commands or probe diagnostics. Authentication
  events are administrative data. Streams recheck session validity and grants.
- Command widgets remain file-only. Config secret references stay destination
  bound; integration credentials are write-only and origin-bound in SQLite.
- Provider requests never follow redirects. Hobnail checks resolved
  addresses and connects to those same addresses. A hostname allow-list
  delegates trust in matching hostnames' DNS answers to the operator.
  Public provider destinations require a separate Settings opt-in.
- Provider HTTPS uses public roots by default. A per-integration pin
  verifies the exact leaf certificate and still requires a valid TLS
  handshake signature. Compare the presented SHA-256 fingerprint with
  the service certificate before confirming it. See [Integrations](integrations.md).

**Recovery and upgrades**

`hobnail set-password [username]` is optional recovery on the host (TTY without
echo, or stdin), not first-run setup. It recovers the owner and revokes sessions.
A database migrated from the legacy shared-password model is locked against
browser ownership claims: the old password is discarded and host recovery is
required. Keep a pre-upgrade database copy; migrations only move forward.

Existing 19 MiB Argon2id hashes keep their original work factor until a
successful sign-in rehashes each password at 7 MiB. Even an unsuccessful
attempt against an old hash uses the original work factor. In M5 the first
successful sign-in peaked at about 20.5 MiB. This is an **accepted budget
exception, pending owner sign-off**: it happens once per legacy account, it
is the only path above the 20 MiB budget, and it is refused under a memory
limit below 36 MiB (next paragraph), so a capped container never runs it.

If the server's memory limit (cgroup v2 `/sys/fs/cgroup/memory.max`, or the
cgroup v1 `memory.limit_in_bytes`) is below 36 MiB, Hobnail does not verify legacy hashes at all. Sign-in to such an
account fails exactly like a wrong password, with the same response delay,
and the server logs a one-line warning naming `hobnail reset-password`
(without the username or password). The 36 MiB threshold is the 12.45 MiB
M5 workload peak plus the 19 MiB hash, with headroom. Without a limit, or
with `max`, legacy sign-ins work and migrate as before. Disabled accounts
are always checked against a current-profile dummy record, so a disabled
legacy account never migrates by itself: run `hobnail reset-password
<username>` for it too.

Finish the migration before enforcing a hard 20 MiB container limit. Either
have every account sign in once while the container has no limit, or reset
the remaining passwords with `hobnail reset-password <username>`. The reset
preserves the existing account and revokes its sessions. It reads the new
password from the TTY without echo or from stdin, just like owner recovery.

`reset-password` and `set-password` hash the new password and open the
database themselves. `docker exec` runs them inside the server's own cgroup,
so they share its memory limit and can be OOM-killed with it. Run them with
`docker exec` only while the container has no hard limit. Once a limit is in
place, stop the server and run the command in a one-off container on the same
data volume, without a memory limit, then start the server again:

```sh
image=$(docker inspect --format '{{.Config.Image}}' hobnail)
docker stop hobnail
docker run --rm -it --user 1000:1000 -v /opt/hobnail/data:/data \
  "$image" reset-password USERNAME
docker start hobnail
```

Replace `USERNAME` with the account to reset. This uses the installed
container's image and the Docker installer's default data directory. If you
installed elsewhere, mount that installation's `data` directory instead, and
match its file owner's UID/GID if different from `1000:1000`. Do not use
`docker compose run`: it applies the service's own memory limit.

Run `hobnail list-legacy-hashes` against the same data directory or volume.
It prints one username per line and exits successfully with no output when
migration is complete. The Owner-only `GET /api/v1/users` response also marks
each account with `legacy_hash`. The shipped Compose and deploy
configurations set no memory limit.

While legacy hashes remain, or when the server cannot tell whether any
remain, every sign-in that reaches the credential queue (wrong password,
unknown or disabled account, back-off refusal after queueing, and success)
is answered no earlier than a floor after it obtained the single credential
permit, and the permit is held until then. A queued request therefore waits
for the previous holder's deadline rather than its hash, and a client that
disconnects does not release the permit early.

The floor is an estimate of a legacy verification: twice the slowest
current-profile verification of the last two and a half to five minutes,
plus 50 ms, at least 150 ms and at most two seconds. A legacy verify costs
1.09 times a current one by memory and passes, and 1.55 times in M5.
Only current-profile verifications are measured, including the dummy
record checked for unknown and disabled accounts. Legacy verifications are
never measured, so the floor does not move in a way that depends on which
account was tried. Requests refused before hashing record nothing. When
nothing recent was measured, the latest sample holds, so the floor does not
fall below the last measured hash speed. A slow outlier ages out within five
minutes. An operation that still runs past its floor is answered two
seconds after it obtained the permit, so the size of an overrun is not
measurable.

While legacy hashes remain, the server verifies one current-profile dummy
hash at start (under the credential permit) so the floor is measured
before the first sign-in. This raised the boot peak from about 4.2 MiB to
about 8.8 MiB in M5 measurements, well under a 20 MiB limit.

In a loopback test of the pre-fix release, 30 failed attempts per profile
had medians of 68.85 ms for legacy hashes, 44.52 ms for current hashes and
51.44 ms for unknown accounts. Their maxima were 82.52, 67.69 and 106.20 ms,
respectively. Residual risk: a legacy verification slower than the
estimate (for example right after the host's load rises, before a current
verification has measured it) answers at the two-second overrun time,
which differs from the usual answer time. Past two seconds no padding is
applied. On hardware where a current verification takes about 975 ms or
more, the floor sits at two seconds and sign-ins are limited to about one
every two seconds while legacy hashes remain.

Cold SQLite reads can also raise the container's reported memory usage. The
kernel charges file-cache pages to the container that brings them into cache
and can reclaim them under memory pressure. The capped M5 cold run completed
startup, authentication with the new hash profile, and 40 full-history reads
at 20 MiB with no OOM kills. See the
[M5 memory results](../plans/react-port-phase-2-5.md#finish-hobnail-m5-server-memory).

## Guided setup

After browser owner creation, setup opens five stable named steps: Look (the
theme), Services, Connections, Alerts and Finish. Auto starts selected when it
is the current default. Connections explains when nothing needs an address. Use Back and Continue to move through them, or Skip
setup to go straight to Finish. The draft lives
in SQLite, so signing in as the same owner in another browser resumes the
saved step and choices. The selected theme previews during setup and applies
as the dashboard default on creation.

The Services step lists what discovery found (Docker services grouped by
compose stack, bookmarks, widgets and saved integrations) as checkboxes, and
everything chosen in one "On your board" list where each item can be renamed,
given a section or removed. Back and Continue stay visible while scrolling;
Select all confirms how many matching items will be added before adding them. When Docker is unavailable it says so once, links
to the install guide, and you can add links and services (Connect a service)
by hand. Connection tests run from Hobnail. You can continue after a
failed test. Save a credential explicitly to include it with the connection.
Draft responses show the origin of each saved credential. Setup and the
integration dialog share conditional connection fields and a folded Advanced
section, including the selected Pi-hole API version's credential. Required
options for the recommended data widget (such as repositories) are shown below
the connection fields.

Alerts offers three unchecked starter rules: a container stopped for one
minute, any disk above 90% for five minutes, and memory above 90% for five
minutes. “Add selected rules and continue” enables just those selected,
using the existing alert-rule API and preserving existing names. These
rules initially appear only in Hobnail's alert log: they notify nobody until
a channel is added and assigned on Alerts. The step links to Add channel in
a new tab. Disk and memory rules require host metrics. Rules save immediately
when accepted, independently of subsequent board creation.

Creating the board saves the reviewed selection once, even if the request is
retried: it joins the Home board under its host section (or makes a Home
board when there is none), which opens immediately. Its Add and Discover
actions are described in [Boards](boards.md#the-home-board).

All routed responses, including API errors, disable MIME sniffing and framing.

Settings › Security shows authentication and administration events: account role,
access and status changes, account deletion, sign-out and session revocation,
invitations, password changes, channel changes and integration credential changes.
Events identify the actor and affected account or resource, with a timestamp;
passwords, invitation tokens and credential values are never included. Clear
history preserves these events. The usual event retention still applies
(180 days, capped at 100,000 rows).

actions are described in [Boards](boards.md#the-home-board). Connected and
reused services get their recommended data widgets at their default size,
rather than bare integration tiles. Credentialed Generic HTTP connections
start with the safe HTTP status widget unless explicit JSON paths are entered
in setup. These paths can also be configured later from Add widget. Matching connection tests carry over to the
saved integration for up to ten minutes, only when the current connection
inputs are identical to those tested. Like ordinary integration tests, this evidence is held in memory,
not across server restarts.
