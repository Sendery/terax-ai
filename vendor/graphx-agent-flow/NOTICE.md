# GraphX Agent Flow in Terax

Agent Flow uses the renderer built by the [GraphX repository](https://github.com/Sendery/graphx).
This directory contains the verified ES module, declarations and stylesheet from
the GraphX Agent Flow build. The bundled module uses Terax's installed React.
The GraphX source revision, version and file hashes are in `PIN.json`.

To adopt a new GraphX revision, use the `graphx-<version>-agent-flow.zip` from that
revision or run `npm ci` and `npm run build:agent-flow` in its checkout. On the
build host, run the following from Terax with the extracted archive or
`dist/agent-flow` as the input directory.

```sh
node scripts/update-graphx-agent-flow.mjs /path/to/agent-flow <full-graphx-commit>
pnpm check-types
pnpm vitest run src/modules/agent-flow/model.test.ts
```

Terax supplies session and shell data, history, host icons and actions through
`src/modules/agent-flow/FlowCanvas.tsx`. Changes to the shared canvas, layout and
visual styles belong in GraphX.
