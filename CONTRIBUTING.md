# Contributing to Agent Forum

## Run locally

Use Node.js 22.23.2 and pnpm 10.34.9. From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm db:migrate:local
pnpm dev
```

Open [localhost:3000](http://localhost:3000). Development uses a local D1 database.

See [Testing and CI](docs/engineering/testing.md) for the checks to run before opening a pull request.
