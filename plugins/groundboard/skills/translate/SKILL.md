---
name: translate
description: Translate the screen atlas of the current repository (.groundboard/*.board.json) into another language for its readers, writing one translation file per board beside it (.groundboard/<slug>.<lang>.json) only through `groundboard translate`, with one glossary for the whole atlas that the user approves before anything is translated in bulk; and bring the translations up to date after the boards changed, translating only the texts that changed. Never changes a board's text, never translates names from the code. Use when someone wants the atlas or some boards in Japanese, English, Vietnamese or another language, or wants out-of-date translations refreshed, e.g. "translate the atlas to Japanese", "dịch atlas sang tiếng Nhật", "update the translations", "/groundboard:translate ja".
license: MIT
compatibility: Claude Code with the groundboard CLI (Node 24 or later, network on first start for npx).
metadata:
  version: 0.1.0-rc.2
  homepage: https://github.com/lamngockhuong/groundboard
argument-hint: "<lang> [board...]"
allowed-tools: Read Grep Glob Write Bash(npx groundboard translate:*) Bash(npx groundboard atlas check:*) mcp__plugin_groundboard_groundboard__check_atlas Agent
---

# groundboard translate: the atlas in the reader's language

A board is written in one language, its `lang`. A translation is a separate file beside it,
`.groundboard/<slug>.<lang>.json`, holding each translated text with a hash of the text it was
made from. The viewer draws a translation in the source's layout and lets the reader switch
between the two; `groundboard export` carries the translations along. When a board's text
changes, the translations of that text go out of date and the viewer shows the source again,
marked "out of date", until the text is translated again.

The text as written stays what counts. A translation is for reading; nothing reads it as the
truth about the code.

You write translations only through `npx groundboard translate`: it computes the hashes, checks
each text and writes the files. Never write or edit a `<slug>.<lang>.json` by hand, never compute
a hash yourself, and never change a board file except through `translate set-lang`.

## Procedure

`<lang>` is a language code: `ja`, `en`, `vi`, `zh-CN`. Board names after it limit the run to
those boards (slugs, as in `.groundboard/<slug>.board.json`); without them the whole atlas is in
scope. Add `--root` or `--atlas-dir` to every command when the atlas is not `.groundboard/` of
the current directory.

### 1. See what is left

```sh
npx groundboard translate status --lang <lang> --no-overflow
```

It lists, per board, its language and how many texts of the translation are current, out of
date and missing. Boards whose own language is `<lang>` need nothing. When everything in scope is
current, say so and stop.

### 2. Every board says its language

A board without `lang` cannot be translated: there is no way to tell the reader what the source
is. If `status` shows any, read a few of their titles and labels, propose the language they are
written in, and ask the user once to confirm it. Then:

```sh
npx groundboard translate set-lang <source-lang> [slug...]
```

It adds one line, `"lang": "<source-lang>"`, to each board that has none and changes nothing
else. Boards written in different languages take one `set-lang` each, naming their slugs.

### 3. The glossary, approved before translating in bulk

One glossary per target language keeps the whole atlas in the same words:
`.groundboard/glossary.<lang>.md`. Read it if it exists. Otherwise build it:

1. Run `pending` (step 4) on the three to five largest boards in scope, and on one of each kind
   (screen, API, database, flow, sequence) that has one.
2. Collect the business terms that recur: the names of things and roles (order, cart, insured
   person, pension plan), statuses, actions, screen names. Leave out what is never translated
   (step 5).
3. Write the glossary as a table, one row per term: the term as written, its translation, and a
   short note when the choice needs one (a word the client uses, a term kept in English). Add a
   short section for the register: for Japanese, which style the sentences take (です/ます or
   である) and that labels are short nouns.

**Stop here** when the glossary is new or this run added terms to it. Show the user the
glossary (the file path and the table) and ask them to review and edit it. Translate in bulk only
after they say it is right. A correction they make later costs a pass over every board.

When the run needs only a few texts (a handful out of date) and every term they use is already in
the glossary, there is nothing to approve: go on.

### 4. Translate each board

For each board in scope with texts left:

```sh
npx groundboard translate pending <slug> --lang <lang>
```

It prints, as JSON, the texts with no current translation, in board order: `key`, `from` (the
hash to send back), `source` (the text), `max` (the longest the translation may be), `kind`
(what the text is: a title, a node label, a detail, an operand's condition...), `context` (words
around it that help, such as the node it belongs to) and, for a text that changed since it was
translated, `previous` (its old translation, to keep the wording where the meaning stayed).
`remaining` counts what `--limit` left out; run `pending` again after merging until it is zero.

Translate every `source` by the rules in step 5. Write the result as

```json
{ "slug": "<slug>", "entries": [{ "key": "<key>", "from": "<from>", "text": "<translation>" }] }
```

to `.groundboard/.cache/translate/<slug>.<lang>.json` (the cache is not committed), then:

```sh
npx groundboard translate merge --lang <lang> .groundboard/.cache/translate/<slug>.<lang>.json
```

Copy each `from` exactly as `pending` gave it. `merge` writes the entries it accepts and lists
the ones it refuses, exiting 3 when any was refused: a key the board no longer has, a `from` that
is no longer the hash of the board's text (the board changed: run `pending` again), an empty
text, a text longer than `max`, or text that looks like real data (an email, a phone or card
number, a local path, a secret). Fix those entries and merge them again; do not drop them
silently.

**A large atlas** (dozens of boards): split the boards between subagents, each with its own boards,
the approved glossary and these rules; each board is merged by one subagent only. Before
reporting, read a sample of each subagent's translations against the glossary.

### 5. Translation rules

- Never translate, and keep character for character: HTTP methods, paths, refs, function, guard,
  table, column and variable names, error codes, configuration values, text in backticks, and
  product or service names (Cognito, NestJS, Stripe).
- A source that mixes the board's language with English names: translate the board's language,
  keep the English names.
- A text that needs no translation (a proper name, a code): write `text` equal to `source`. That
  marks it as looked at; leaving it out keeps it "missing".
- Do not add, drop or soften what the source says, and do not explain it. A question stays a
  question; an operand's condition still states the condition the code checks; an open question
  keeps the person it names.
- Follow the glossary for every term it has; a term it lacks and that recurs goes into the
  glossary (and back to step 3's stop).
- Write for the reader of the target language: the register the glossary sets, labels as short
  nouns or verb phrases, the length near the source's, since the translation is drawn in the
  source's box.

### 6. Report

```sh
npx groundboard translate status --lang <lang>
```

This run also lays out each board and lists, under `too long:`, the keys of translated texts that
run past their box. Write a shorter wording for each and merge it again (same `from`); report the
ones no natural shorter wording fits. Report the current, out-of-date and missing counts, the
texts still too long, and any entry `merge` refused that is still unresolved. Then run
`npx groundboard atlas check` (or the `check_atlas` tool): it warns about a translation into the
board's own language, out-of-date or orphaned keys, and text that looks sensitive.

## Updating after the boards changed

Run the same procedure. `pending` lists only the texts that changed or are new, each changed one
with its `previous` translation; nothing current is translated again. `merge` drops the keys of
text the boards no longer have.
