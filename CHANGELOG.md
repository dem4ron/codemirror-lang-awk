# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.0.1] - 2026-12-01

### Fixed

- The linter reads the syntax tree, so it no longer marks valid code such as
  an indirect call (`@fun(x)`), `@` or the word `function` inside a string, a
  bracket inside a typed regex (`@/[({]/`), a string that ends in an escaped
  backslash, or a string that continues on the next line.
- The linter reports an unterminated typed regex.

## [3.0.0] - 2026-11-30

### Removed

- **Breaking:** the line tokenizer, `awkStreamParser`, and its state type,
  `AwkState`, are no longer exported. Use `awkLanguage`, or `awkParser` for
  the Lezer parser itself.

## [2.1.1] - 2026-11-30

### Fixed

- The published package includes its built files, which were missing from 2.1.0.

## [2.1.0] - 2026-11-29

### Changed

- `awkLanguage` now parses AWK with a Lezer grammar, in place of the line
  tokenizer. Highlighting, indentation, folding and completion all read the
  syntax tree. The tokenizer is still exported as `awkStreamParser`.

### Added

- `awkParser`, the Lezer parser.
- Completion offers variables set by `getline var` and `for (key in array)`.
- `IGNORECASE` and `PROCINFO` are in the list of built-in variables.
- Grammar test cases in `test/cases/`.
- Completion offers user functions, global variables, and function
  parameters from the syntax tree. A function's parameters are offered only
  inside its body, and words inside strings, regexes, and comments are no
  longer offered.
- Completion offers nothing inside a string, regex, or comment.
- Ctrl-Space opens completion before any word has been typed.
- Snippets for `while`, `do-while`, and `switch`.

### Fixed

- Tokenizer: a `/` at the start of a line now starts a regex, so a pattern
  such as `/list/ { ... }` after an earlier block is no longer read as a
  division. A `/` after `]` is now a division, as in `digits[i] / 2`.

## [2.0.1] - 2026-11-22

### Fixed

- Function parameters and identifiers in function bodies were mislabeled as
  `function(definition)` tokens: the tokenizer kept `lastToken = 'function'`
  through the entire parameter list. Now only the identifier immediately
  following `function`/`func` is treated as a definition.
- Added missing gawk keywords `switch`, `case`, and `default`, completing the
  keyword list from the gawk manual.
- The I/O statements `print`, `printf`, and `getline` now tokenize as keywords
  instead of plain variables.
- Linter: `@include` and `@namespace` no longer falsely warn about a missing
  quoted argument when the argument is properly quoted. The negative lookahead
  in `/@include\s*(?!["<])/` was defeated by backtracking (`\s*` could match
  zero characters, leaving the lookahead to inspect the space); the patterns
  are now `/@include\b(?!\s*["<])/` and `/@namespace\b(?!\s*["<])/`.
- Linter: a `#` inside a string or regexp literal no longer starts a comment.
  Previously `print "Starting file #" ARGIND` was truncated at the `#` and
  reported as an "Unterminated string literal", and `@directives` inside
  genuine comments were flagged as unknown. Comment detection now uses the new
  exported `findCommentStart()` helper, which tracks string and regexp state.
- Tokenizer: a string literal is now emitted as a single `string` token
  (previously the opening quote was a separate token from the rest of the
  string).

### Added

- Add `npm run test:runner` script.

## [2.0.0] - 2026-11-21

This project was renamed from "gawk" to "awk". The public API now uses `awk` naming
throughout. This is a **breaking change**: the old `gawk*` names are no longer exported.

### Changed

- **BREAKING:** Renamed exports:
  - `gawk()` → `awk()`
  - `gawkLanguage` → `awkLanguage`
  - `gawkHighlighting` → `awkHighlighting`
  - `gawkStreamParser` → `awkStreamParser`
  - `gawkHighlightStyle` → `awkHighlightStyle`
  - `gawkCompletionSource` → `awkCompletionSource`
  - `gawkLinter` → `awkLinter`
  - `gawkDarkTheme` → `awkDarkTheme`
  - `gawkLightTheme` → `awkLightTheme`
  - `GawkState` → `AwkState`
  - `GawkLanguageOptions` → `AwkLanguageOptions`
- **BREAKING:** Renamed the highlighting CSS classes from `cm-gawk-*` to `cm-awk-*`
  (`directive`, `pattern`, `keyword`, `builtin-var`, `field`, `builtin-func`,
  `func-def`, `func-call`, `string`, `regex`, `number`, `comment`, `operator`,
  `punctuation`). Custom stylesheets targeting the old classes must be updated.
- The stream parser's language name is now `'awk'` (was `'gawk'`).
- Updated the README, demo and tests to use the new names.

### Unchanged

- The `GAWK_*` token constants (`GAWK_PATTERNS`, `GAWK_KEYWORDS`, `GAWK_DIRECTIVES`,
  `GAWK_BUILTIN_VARS`, `GAWK_BUILTIN_FUNCTIONS`) keep their names.

### Migration

```diff
- import { gawk, gawkDarkTheme } from '@exercism/codemirror-lang-awk';
+ import { awk, awkDarkTheme } from '@exercism/codemirror-lang-awk';

- extensions: [basicSetup, gawk(), gawkDarkTheme]
+ extensions: [basicSetup, awk(), awkDarkTheme]
```

## [1.0.0] - 2026-11-20

Initial release of the CodeMirror 6 language package for AWK and GNU AWK (gawk).

### Added

- Stream parser (`gawkStreamParser` / `gawkLanguage`) supporting POSIX AWK and GNU AWK:
  directives (`@include`, `@load`, `@namespace`), pattern blocks (`BEGIN`, `END`,
  `BEGINFILE`, `ENDFILE`), control keywords, regex literals, field references
  (`$0`, `$NF`), and hex/octal numbers.
- Syntax highlighting (`gawkHighlighting`) with bundled dark and light themes
  (`gawkDarkTheme`, `gawkLightTheme`).
- Context-aware autocompletion (`gawkCompletionSource`): directives, built-in functions
  with signatures and documentation, built-in variables, snippets, and a scanner for
  user-defined functions and variables in the document.
- Diagnostic linter (`gawkLinter`): unterminated strings and regexes, unmatched braces
  and parentheses, unknown directives, and malformed function definitions.
- `gawk()` extension bundling highlighting, autocompletion and linting, with `lint` and
  `autocomplete` options.
- Interactive demo (`npm run dev`).

[3.0.1]: https://github.com/exercism/codemirror-lang-awk/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/exercism/codemirror-lang-awk/compare/v2.1.1...v3.0.0
[2.1.1]: https://github.com/exercism/codemirror-lang-awk/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/exercism/codemirror-lang-awk/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/exercism/codemirror-lang-awk/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/exercism/codemirror-lang-awk/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/exercism/codemirror-lang-awk/releases/tag/v1.0.0
