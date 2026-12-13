---
title: FAQ and safety notes
---

# FAQ and safety notes

**Do scheduled scripts run in a sandbox?** Yes. They run through the harness shell tool under your session's active sandbox policy. Still read a script before you confirm it.

**Where do scratch folders go?** Into `.agents/scratch/<session-id>` in the working directory. The plugin does not clean them up.

**Do these plugins change what the model sees?** Mostly no. Each [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages) has a "Model Experience" section that lists any text or tool a plugin adds and its token and cache cost.

**Something is confusing or broken.** [Open an issue](https://github.com/lukstei/dsh-plugins/issues). Breaking changes are listed in the [release notes](https://github.com/lukstei/dsh-plugins/releases).
