import { Diagnostic, linter } from '@codemirror/lint';
import { EditorState, Extension, Text } from '@codemirror/state';
import { ensureSyntaxTree, language, syntaxTree } from '@codemirror/language';
import { Tree } from '@lezer/common';
import { parser } from './parser';
import { GAWK_DIRECTIVES } from './tokens';

/**
 * Find the index of the first '#' that starts a comment, i.e. one that is not
 * inside a string or regexp literal. Returns -1 if the line has no comment.
 * The linter reads comments from the syntax tree, so it doesn't use this.
 */
export function findCommentStart(text: string): number {
  let inStr = false;
  let inRegex = false;
  let inCharClass = false;

  for (let c = 0; c < text.length; c++) {
    const char = text[c];
    const prevChar = c > 0 ? text[c - 1] : '';

    if (inStr) {
      if (char === '"' && prevChar !== '\\') {
        inStr = false;
      }
    } else if (inRegex) {
      if (char === '[' && prevChar !== '\\') {
        inCharClass = true;
      } else if (char === ']' && prevChar !== '\\') {
        inCharClass = false;
      } else if (char === '/' && prevChar !== '\\' && !inCharClass) {
        inRegex = false;
      }
    } else if (char === '#') {
      return c;
    } else if (char === '"') {
      inStr = true;
    } else if (char === '/') {
      // Heuristic: a '/' starts a regexp when it follows an operator, an
      // opening delimiter, or a keyword that expects an expression.
      const before = text.slice(0, c).trim();
      if (
        before === '' ||
        /[=~,\(\!\?\:\{\;\+\-\*\%\&\|]$/.test(before) ||
        /\b(print|printf|return|match|sub|gsub|gensub|patsplit|split|if|while)\s*$/i.test(before)
      ) {
        inRegex = true;
      }
    }
  }
  return -1;
}

// How long the linter may block to finish parsing, in milliseconds.
const PARSE_TIMEOUT = 100;

// An unterminated string or regex runs on to the end of its line, so it takes
// in a space added after it.
function isUnterminated(literal: string): boolean {
  return parser.parse(literal + ' ').resolveInner(1).to > literal.length;
}

// The code from `pos` to the end of its line, with any lines that it continues
// onto after a backslash. Each backslash and newline become two spaces.
function codeFrom(doc: Text, pos: number): string {
  let line = doc.lineAt(pos);
  let code = line.text.slice(pos - line.from);
  while (code.endsWith('\\') && line.number < doc.lines) {
    line = doc.line(line.number + 1);
    code = code.slice(0, -1) + '  ' + line.text;
  }
  return code;
}

// The AWK syntax tree for a document. When the editor's language is AWK, this
// is the editor's own tree, which is null while it is still only partly parsed.
// When awkLinter() is used without awkLanguage, the document is parsed here.
function awkTree(state: EditorState): Tree | null {
  if (state.facet(language)?.name === 'awk') {
    return ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT);
  }
  return parser.parse(state.doc.toString());
}

/**
 * The syntax errors in a document. There are none while the document is only
 * partly parsed.
 */
export function awkDiagnostics(state: EditorState): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const doc = state.doc;
  const tree = awkTree(state);
  if (!tree) return diagnostics;

  const openBraces: number[] = [];
  let openParens: { pos: number; line: number }[] = [];

  const report = (from: number, to: number, severity: Diagnostic['severity'], message: string) => {
    diagnostics.push({ from, to, severity, message });
  };

  // 1. Check GNU Directives syntax
  const checkDirective = (from: number) => {
    const code = codeFrom(doc, from);
    const name = code.match(/^@\w+/)?.[0];
    if (!name) return;
    const after = code.slice(name.length);
    const to = from + name.length;

    if (!GAWK_DIRECTIVES.has(name)) {
      // An indirect call, as in @fun(x) or @ns::fun(x)
      if (/^(?:::\w+)?\(/.test(after)) return;
      report(
        from,
        to,
        'error',
        `Unknown GNU AWK directive '${name}'. Valid directives: @include, @load, @namespace.`
      );
    } else if (name === '@include' && !/^\s*["<]/.test(after)) {
      report(from, to, 'warning', '@include directive expects a quoted filename e.g. @include "filename.awk"');
    } else if (name === '@namespace' && !/^\s*["<]/.test(after)) {
      report(from, to, 'warning', '@namespace directive expects a quoted string e.g. @namespace "my_module"');
    }
  };

  // Check function keyword syntax
  const checkFunction = (from: number, to: number) => {
    const code = codeFrom(doc, from);
    const afterFunc = code.slice(to - from);
    if (/^\s*(?:$|[#{(])/.test(afterFunc)) {
      report(from, to, 'error', 'Function definition missing function name.');
    } else {
      const decl = afterFunc.match(/^\s+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)?)/);
      if (decl && !/^\s*\(/.test(afterFunc.slice(decl[0].length))) {
        report(
          from,
          to + decl[0].length,
          'error',
          `Function definition '${decl[1]}' missing parameter parentheses '()'.`
        );
      }
    }
  };

  // 2. Check string literals & regexes & braces
  const checkTree = (tree: Tree, offset: number) => {
    const errors: number[] = [];

    tree.iterate({
      enter: (node) => {
        const from = offset + node.from;
        const to = offset + node.to;
        const line = doc.lineAt(from);
        if (node.type.isError) errors.push(from);

        switch (node.name) {
          case '@':
          case 'DirectiveKeyword':
            checkDirective(from);
            break;
          case 'function':
          case 'func':
            checkFunction(from, to);
            break;
          case 'String':
            if (isUnterminated(doc.sliceString(from, to))) {
              report(from, to, 'error', 'Unterminated string literal.');
            }
            break;
          case 'Regex': {
            const text = doc.sliceString(from, to);
            if (!isUnterminated(text)) break;
            const before = line.text.slice(0, from - line.from);
            const afterError = errors.some((pos) => pos >= line.from && pos < from);
            // After an error, a '/' straight after other code closes a regex
            // that the parser couldn't read, so what follows it is code. Its
            // opening '/' is either missing, as in gsub([a-z]+/, ""), or was
            // read as a division, as in gsub/[a-z]+/, "").
            const closing = afterError && /[^\s~!(,{;=&|]$/.test(before);
            if (closing) checkTree(parser.parse(text.slice(1)), from + 1);
            if (!text.endsWith('\\') && !(closing && before.includes('/'))) {
              report(from, to, 'error', 'Unterminated regular expression.');
            }
            break;
          }
          case '{':
            for (const paren of openParens) {
              if (paren.line === line.number) {
                report(paren.pos, paren.pos + 1, 'error', 'Unclosed parenthesis "(" in condition before brace.');
              }
            }
            openParens = openParens.filter((p) => p.line !== line.number);
            openBraces.push(from);
            break;
          case '}':
            if (openBraces.length > 0) {
              openBraces.pop();
            } else {
              report(from, to, 'error', 'Unmatched closing brace "}".');
            }
            break;
          case '(':
            openParens.push({ pos: from, line: line.number });
            break;
          case ')':
            if (openParens.length > 0) {
              openParens.pop();
            } else {
              report(from, to, 'error', 'Unmatched closing parenthesis ")".');
            }
            break;
        }
      }
    });
  };
  checkTree(tree, 0);

  // Report unclosed braces
  for (const pos of openBraces) {
    report(pos, pos + 1, 'error', 'Unclosed brace "{"');
  }

  // Report unclosed parentheses
  for (const paren of openParens) {
    report(paren.pos, paren.pos + 1, 'error', 'Unclosed parenthesis "("');
  }

  return diagnostics;
}

/**
 * Diagnostic Linter for GNU AWK syntax checks. It reads the editor's syntax
 * tree when the editor's language is awkLanguage, and parses the document
 * itself otherwise.
 */
export function awkLinter(): Extension {
  return linter((view) => awkDiagnostics(view.state), {
    // Check again when a long document finishes parsing.
    needsRefresh: (update) => syntaxTree(update.startState) !== syntaxTree(update.state)
  });
}
