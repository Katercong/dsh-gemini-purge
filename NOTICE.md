# Notice

`dsh-gemini-purge` is an independent DSH plugin inspired by the feature model
of `dsh-purge` (runtime prompt section, boost, injection position, probe,
self-check, snapshots and rollback). It contains none of dsh-purge's host
binary patches and has no affiliation with its maintainers.

It targets the public DSH 0.3 `systemPrompt` service and the `modelSelection`
field passed to prompt section callbacks. DeepSeek Harness and Gemini are
names of their respective owners.

The roleplay section of the shipped default prompt adapts prompt-design ideas
from the user-supplied `Meowssiah-2.1.9-3.json` preset by SoliUmbra (original
SillyTavern preset; its header allows free private redistribution when the
notice is kept). The adaptation removes SillyTavern-only macros, front-end
regexes, custom tools and post-processing scripts, and rewrites the rules as a
self-contained DSH system-prompt section.

The v0.3.3 recovery improvements (trailing-host-reminder gating, expanded
refusal-signal vocabulary, and run-correlated recovery reporting) were informed
by `dsh-purge-community` 1.8.15. That project is distributed under the MIT
License, Copyright (c) 2026 小杨; its original license and attribution remain
with its authors. This project is independently maintained and is not endorsed
by or affiliated with the community fork or its maintainers.

The v0.3.4 retry request-shaping work was informed by community discussions of
text-only rescue retries in `dsh-purge-community` 1.8.16 and by the public
`antigravity-armor` research notes on request naturalization and history
narrowing. The implementation here is independent, defaults to off, and uses
native model-id downgrades instead of request-level reasoning-effort fields
that the local OpenAI-compatible gateway ignores.
