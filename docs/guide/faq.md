---
title: FAQ and safety notes
---

# FAQ and safety notes

**Do scheduled scripts run in a sandbox?** No. They run with your user permissions. Read a script before you confirm it.

**Which permission preset does the sandbox gate need?** The `sandbox-gate` preset: `sandbox: danger-full-access` (the gate wraps commands in its own sandbox) and `approval: ask` (so escalation approval requests are shown). Add it under the `permission` plugin's `presets` and set `defaultPreset: sandbox-gate`:

```yaml
- id: permission
  config:
    presets:
      sandbox-gate:
        sandbox: danger-full-access
        approval: ask
        name: Gate
        description: Default preset for dsh-sandbox-gate
    defaultPreset: sandbox-gate
```

**Where do scratch folders go?** Into `.agents/scratch/<session-id>` in the working directory. The plugin does not clean them up.

**Do these plugins change what the model sees?** Mostly no. Each [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages) has a "Model Experience" section that lists any text or tool a plugin adds and its token and cache cost.

**Something is confusing or broken.** [Open an issue](https://github.com/lukstei/dsh-plugins/issues). Breaking changes are listed in the [release notes](https://github.com/lukstei/dsh-plugins/releases).
