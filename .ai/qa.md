# AI Nugget QA

AI Nugget is a zero-runtime-dependency TypeScript library. Its public contract
must work in supported Node versions and in a real browser; it has no
standalone product UI, local storage, or IndexedDB flow to test.

## Executable profile

`.ai/qa.yaml` defines levels 1–13 explicitly for QAI-ality. No inferred
project-type fallback or product UI is required. Install Chromium before level 4.
The profile never enables paid live tests. Node 22, npm and git are prerequisites;
run installation/build levels before checks that consume their output.

## Required checks

For every change, install from the lockfile and run:

```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm test
```

Changes to source, provider adapters, request handling, streaming, policy,
redaction, telemetry, or agent loops must also run:

```bash
npm run test:browser
npm run build:nugget
git diff --exit-code -- dist nugget
```

The browser suite requires Chromium. In CI, install it with
`npx playwright install --with-deps chromium`. If Chromium is unavailable
locally, record that skip and rely on the required CI browser job before
merging.

Run `node examples/steel-chat/verify.mjs` after the build to check the demo with a local provider fixture. Add `--browser` to exercise the UI in Chromium.
For edited guides run `npx --yes markdownlint-cli2@0.25.0 '**/*.md'` on Node 24.
The repository configuration excludes archived snapshots and dependency trees.

## Invariants

- Keep `dependencies` empty; development-only test tooling belongs in
  `devDependencies`.
- Never put provider keys in browser code, fixtures, snapshots, or logs.
- Preserve server/app ownership of provider allowlists and model selection.
- Keep retry, timeout, redaction, and telemetry behavior deterministic.
- Regenerate both `dist/` and `nugget/` whenever public source changes.

## Optional live checks

`npm run test:live` is intentionally environment-gated. Run it only with an
explicitly configured test provider. A missing provider or API key is a skip,
not proof that the live path passed.
