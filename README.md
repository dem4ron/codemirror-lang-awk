# CodeMirror 6 GNU AWK (gawk) Support

`@exercism/codemirror-lang-awk` is a CodeMirror 6 language plugin providing full syntax highlighting, autocompletion, diagnostic linting, and custom themes for both standard **POSIX AWK** and **GNU AWK (gawk)**.

---

> **Note for Exercism Integration:** To ensure compatibility with the Exercism website platform, the following dependency version constraints are maintained:
> ```json
> "@codemirror/language": "^6.10.1",
> "@lezer/highlight": "^1.2.0",
> "@lezer/lr": "^1.4.0"
> ```


## 🚀 How to Run the Demo

### Prerequisites
* [Node.js](https://nodejs.org/) (v16+ recommended)
* `npm`

### Running the Demo Locally
1. **Install Dependencies**:
   ```bash
   npm install
   ```

2. **Start Development Server**:
   ```bash
   npm run dev
   ```
   Open your browser to `http://localhost:3000/` (or the URL printed in the terminal) to launch the interactive live editor demo.

3. **Build Library for Production**:
   ```bash
   npm run build
   ```

4. **Preview Production Build**:
   ```bash
   npm run preview
   ```

5. **Run the Tests**:
   ```bash
   npm run test:runner
   ```
   The tests include the grammar test cases in `test/cases/`. Each case gives some AWK code and the syntax tree it should parse to. `npm run grammar` builds the parser from `src/syntax.grammar`, and the other scripts run it first.

---

## ✨ CodeMirror 6 Features Implemented

* **Lezer Grammar (`awkLanguage` / `awkParser`)**:
  A Lezer grammar in `src/syntax.grammar` parses standard AWK and the GNU AWK extensions into a syntax tree. It covers rules with patterns and actions, `BEGIN`/`END`/`BEGINFILE`/`ENDFILE`, functions, every statement, operator precedence, implicit concatenation, the `getline` forms, output redirection, directives, typed regexes and indirect calls. A newline ends a statement, except after tokens such as `{`, `&&`, `||`, `,`, `do` and `else`. The hand-written tokenizers in `src/external-tokens.ts` tell a regex from a division, and a redirection from a comparison, from where they appear. The tree gives highlighting, indentation and folding. The older line tokenizer is still exported as `awkStreamParser`, but `awkLanguage` doesn't use it.

* **Syntax Highlighting & Bundled Themes (`awkHighlighting`, `awkDarkTheme`, `awkLightTheme`)**:
  Token tags mapped to `@lezer/highlight` with custom dark and light editor themes tailored for AWK development.

* **Context-Aware Autocompletion (`awkCompletionSource`)**:
  * **GNU Directives**: `@include`, `@load`, `@namespace`.
  * **Built-in Functions**: Comprehensive completion list with function signatures, types, and detailed documentation tooltips (e.g., `gensub`, `patsplit`, `strftime`, `typeof`, `asort`).
  * **Built-in Variables**: Standard and GNU-specific special variables (`FS`, `OFS`, `NR`, `NF`, `ARGIND`, `FPAT`, `ERRNO`, `SYMTAB`, etc.).
  * **Snippets**: Quick insertions for `BEGIN`, `END`, `function`, `for (in)`, `for (i=1..n)`, `while`, `do-while`, `switch`, `if`, `if-else`, `@include`, `@namespace`, and `@load`.
  * **Document Symbols**: Collects user-defined functions and global variables from the syntax tree, including variables set by `getline var` and `for (key in array)`. A function's parameters are offered only inside its body. Nothing is offered inside strings, regexes, or comments.

* **Live Diagnostic Linter (`awkLinter`)**:
  Real-time syntax checking highlighting code issues directly in the editor:
  * Unterminated string literals (`"text...`)
  * Unclosed regular expression literals (`/pattern...`)
  * Unmatched braces (`{}`) and parentheses (`()`)
  * Unknown `@` directives or missing directive file/namespace strings

---

## 🛠️ AWK and GNU AWK (gawk) Features Implemented

### 1. Standard POSIX AWK Core
* **Pattern Blocks**: `BEGIN`, `END`
* **Control Keywords**: `if`, `else`, `while`, `do`, `for`, `in`, `break`, `continue`, `next`, `exit`, `return`, `delete`, `function`, `func`
* **Built-in Variables**: `ARGC`, `ARGV`, `CONVFMT`, `ENVIRON`, `FILENAME`, `FNR`, `FS`, `NF`, `NR`, `OFMT`, `OFS`, `ORS`, `RLENGTH`, `RS`, `RSTART`, `SUBSEP`
* **Built-in Functions**:
  * *Math*: `atan2`, `cos`, `exp`, `int`, `log`, `rand`, `sin`, `sqrt`, `srand`
  * *String*: `sub`, `gsub`, `index`, `length`, `match`, `split`, `sprintf`, `substr`, `tolower`, `toupper`
  * *I/O*: `print`, `printf`, `getline`, `close`, `fflush`, `system`
* **Field References**: `$0`, `$1`, `$2`, ..., `$NF`
* **Regular Expressions**: `/pattern/` literals and binary regex match operators (`~`, `!~`)

### 2. GNU AWK (gawk) Specific Extensions
* **Directives**:
  * `@include "filename.awk"` — modular code inclusion
  * `@load "extension"` — dynamic C extension module loading
  * `@namespace "name"` — symbol scoping and namespace isolation
* **Pattern Blocks**:
  * `BEGINFILE` — executed before reading each new input file
  * `ENDFILE` — executed after completing each input file
* **Built-in Variables**:
  * `ARGIND` — index of current file in `ARGV`
  * `ERRNO` — detailed system error string for failed I/O operations
  * `FPAT` — regular expression defining field matching patterns (useful for CSV parsing)
  * `FIELDWIDTHS` — space-separated column widths for fixed-width data
  * `RT` — actual input text matching the record separator `RS`
  * `SYMTAB` — global symbol table array mapping variable names to values
  * `FUNCTAB` — array of all defined functions
  * `PROCINFO` — process information and platform metadata array
  * `BINMODE`, `LINT`, `PREC`, `ROUNDMODE`, `STRTAB`, `TEXTDOMAIN`
* **Built-in Functions**:
  * *String & Array Extensions*: `gensub`, `patsplit`, `asort`, `asorti`, `strtonum`
  * *Bitwise Operations*: `and`, `or`, `xor`, `compl`, `lshift`, `rshift`
  * *Time Functions*: `systime`, `strftime`, `mktime`
  * *Type Checking*: `typeof`, `isarray`
  * *Internationalization (i18n)*: `bindtextdomain`, `dcgettext`, `dcngettext`
* **Numeric Formats**: Hexadecimal (`0x1F`) and octal (`0755`) numeric constants.

---

## 📦 Usage & Code Example

```typescript
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { awk, awkDarkTheme } from '@exercism/codemirror-lang-awk';

const editor = new EditorView({
  doc: `@include "helpers.awk"
@namespace "analytics"

BEGIN {
    FS = ","
    print "Processing environment:", ENVIRON["USER"]
}

BEGINFILE {
    print "Starting file #" ARGIND ":", FILENAME
}

$1 ~ /"GET|"POST/ {
    # Extract match with GNU AWK gensub
    clean_url = gensub(/"(GET|POST)\s+([^ ]+).*/, "\\2", "g", $0)
    patsplit(clean_url, tokens, /[a-zA-Z0-9_]+/)
    requests[$1]++
}

END {
    print "Analysis complete."
}`,
  extensions: [
    basicSetup,
    awk({ lint: true, autocomplete: true }),
    awkDarkTheme
  ],
  parent: document.getElementById('editor')!
});
```

---

## 📜 License

[MIT](LICENSE)

