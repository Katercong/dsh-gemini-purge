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
