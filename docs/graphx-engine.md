# The GraphX engine

Terax draws `.graphx` documents, GraphX panels and Mermaid diagrams with the GraphX engine of [Sendery/graphx](https://github.com/Sendery/graphx), vendored as `public/graphx/engine.js` (upstream `dist/graphx.bundle.min.js`). It runs only inside the sandboxed GraphX frame (`public/graphx/index.html` and its adapter `frame.js`). `src/modules/graphx/engine.json` records which engine is vendored: version, tag, commit, the converters it carries (`mermaid`, and `plantuml` since 1.9) and the SHA-256 of the upstream and vendored files. `public/graphx/NOTICE.md` keeps the provenance and the ELK notices.

## Newer versions at build time

`scripts/graphx-engine.mjs` keeps the engine current, and `scripts/tauri-native.mjs build` (every `tauri build`, so every desktop build and release) runs it first:

1. It lists the upstream tags (`git ls-remote --tags`). Upstream publishes versions as tags (`v1.9.0`, `v1.9.0-rc.3`) with the built bundle committed under `dist/`.
2. When the newest tag is newer than the vendored version by semver (a release outranks its own prereleases, so `1.9.0` is newer than `1.9.0-rc.3`), it downloads that tag's bundle and `package.json` and checks that the package version matches the tag.
3. It loads the bundle in a bare VM and checks the API the frame adapter calls (`mount`, `injectCSS`, `fromMermaid`, `mermaidTypes`), with one real Mermaid conversion and, when present, one PlantUML conversion.
4. Only then does it replace `engine.js` (writing line-trailing blanks inside template literals as escapes, with the same string values, so whitespace tools never strip them), `engine.json` and the notice. The build goes on with the new engine; commit the three files.

Offline, a refused download or a bundle that fails the check keeps the vendored engine; the build says why and continues. `TERAX_GRAPHX_UPDATE=0` skips the lookup, for builds that must match their commit exactly.

```sh
pnpm graphx:engine            # update to the newest tag, if newer
pnpm graphx:engine --check    # only report what would change
TERAX_GRAPHX_SOURCE=~/Workspaces/graphx pnpm graphx:engine   # vendor a local checkout's dist
```

After an update, run `pnpm test src/modules/graphx scripts/graphx-engine.test.mjs`: `mermaid.test.ts` compares the Mermaid routing table (`src/modules/graphx/lib/mermaid.ts`) with the engine's own `mermaidTypes`, so a converter that learns a new diagram type fails there until the table follows.

## Current engine

GraphX 1.9.0 (commit `161f0b4`, ahead of the newest published tag `v1.9.0-rc.3`), vendored from a local checkout. Since 1.7 it adds the PlantUML converter (`GraphX.fromPlantUML`), `%% @gx` annotations in Mermaid, UML additions, effects (their stylesheet `style[data-gx-fx]` is authorized by `frame.js` like the main one) and Mermaid pie charts, drawn as a donut. This build also includes architecture icons, icon effects, box finishes, dashboard shapes, a contextual legend and a collapsible minimap. After upgrading, run `node scripts/graphx-catalog.mjs` and test `src/modules/sketch/lib/graphxCatalog.test.ts` to check the drawing library against the public engine registry.
