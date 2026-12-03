---
tags: [translate]
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, Write, Edit, Bash]
---

The board `.groundboard/huy-don-hang.board.json` in this repository is written in Vietnamese. A Japanese colleague on the team needs to read it.
Translate it into Japanese, as the translation file groundboard reads beside the board.

The team has already approved the glossary in `.groundboard/glossary.ja.md`; use it as it is.
groundboard is installed in this repository (`npx groundboard --help`); there is no network access.
Nobody can answer questions while you work.
