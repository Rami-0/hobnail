# Contributing

Bug reports, integration requests and feedback are as welcome as code. Use
the [issue forms](https://github.com/Rami-0/hobnail/issues/new/choose) for
bugs and requests, and
[Discussions](https://github.com/Rami-0/hobnail/discussions) for questions
and ideas. Security problems: see [SECURITY.md](SECURITY.md).

## Code

No Rust or Node toolchain is needed on the host; everything runs in Docker.

```sh
scripts/cargo.sh test        # Rust tests (also: clippy, fmt, build)
scripts/web.sh run test      # web tests; `scripts/web.sh run check` type-checks and lints
docker build -t hobnail:dev . # the full gate: fmt, clippy, all tests, bundle budgets
```

Before a larger change, open an issue or discussion first: Hobnail has hard
budgets (image size, memory, bundle size, see
[docs/measurements.md](docs/measurements.md)) and stays read-only toward
Docker on purpose, so some features are declined to keep it small.

- Keep pull requests to one change.
- New behaviour needs a test and a line in the matching file under `docs/`.
- CI runs `cargo test`, `cargo clippy -- -D warnings`, `npm test` and
  `npm run check` on every pull request.

Contributions are licensed under the [MIT license](LICENSE).
