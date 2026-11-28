---
title: FAQ and safety notes
---

# FAQ and safety notes

**Is trusted-proxy login safe?** Only if a reverse proxy you control sets the header and strips it from outside requests. Anyone who can spoof that header or reach DSH from a trusted CIDR gets in. See [`dsh-client-pwa`](/guide/dsh-client-pwa).

**Do scheduled scripts run in a sandbox?** No. They run with your user permissions. Read a script before you confirm it.

**Where do scratch folders go?** Into `.agents/scratch/<session-id>` in the working directory. The plugin does not clean them up.

**Do these plugins change what the model sees?** Mostly no. Each [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages) has a "Model Experience" section that lists any text or tool a plugin adds and its token and cache cost.

**Something is confusing or broken.** [Open an issue](https://github.com/lukstei/dsh-plugins/issues). Breaking changes are listed in the [release notes](https://github.com/lukstei/dsh-plugins/releases).
