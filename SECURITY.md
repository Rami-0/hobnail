# Security

## Reporting a vulnerability

Please report security problems privately, not in a public issue:
[open a private report](https://github.com/Rami-0/hobnail/security/advisories/new)
(Security tab → Report a vulnerability).

Include the Hobnail version (`hobnail version`), how it is installed and
the steps to reproduce. Hobnail is maintained by volunteers: expect a first
answer within a week. A fix is released before the details are published,
and you are credited unless you prefer not to be.

## Supported versions

Only the latest release gets security fixes.

## What to know when you run it

- **Docker access is root-equivalent.** Hobnail only sends `GET` requests to
  the Docker socket, but neither a read-only mount nor the `docker` group
  enforces that. To enforce it, put a read-only socket proxy in front and set
  `RH_DOCKER_SOCKET` ([install](docs/install.md)).
- **The first visitor becomes the owner.** Set the owner password before you
  open the port to your network. Both installs listen on 127.0.0.1 only
  until you add an address.
- **Do not publish it on the internet directly.** Use a VPN (WireGuard,
  Tailscale) or a reverse proxy with its own authentication.
- **Check your download.** Release files are listed in `SHA256SUMS`, and each
  file and the image carry a signed build provenance:
  `gh attestation verify <file> -R Rami-0/hobnail`.
- **Integration credentials are stored unencrypted** in the SQLite database
  and its snapshots (created with file mode `0600`). Hobnail needs the original
  credentials to authenticate to services; encrypting them with a key stored
  alongside the database would not protect against an operator or host process
  that can read both. Restrict access to the data directory and backups, and
  use host or volume encryption when protection at rest is needed. Write-only
  API fields prevent read-back through the app, not access from the host.
