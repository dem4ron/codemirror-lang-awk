import { ExternalTokenizer, InputStream, Stack } from '@lezer/lr';
import {
  stmtEnd,
  Regex,
  divide,
  divideAssign,
  incdec,
  incdecPrefix,
  plusMinus,
  unaryPlusMinus,
  redirGt,
  getlineLt,
  redirPipe,
  pipeGetline,
  callParen,
  BuiltinVariable,
  BuiltinFunction
} from './parser.terms';
import { GAWK_BUILTIN_FUNCTIONS, GAWK_BUILTIN_VARS } from './tokens';

const newline = 10,
  space = 32,
  tab = 9,
  ampersand = 38,
  parenL = 40,
  plus = 43,
  minus = 45,
  slash = 47,
  colon = 58,
  lt = 60,
  equals = 61,
  gt = 62,
  at = 64,
  bracketL = 91,
  backslash = 92,
  bracketR = 93,
  caret = 94,
  braceR = 125,
  pipe = 124;

function isIdentifierChar(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch === 95;
}

/**
 * A newline ends a statement wherever the parser can end one there. After
 * `{`, `&&`, `,`, `do`, `else` and the like it can't, so the newline is
 * skipped like a space. A `}` or the end of the file also ends a statement,
 * as in `{ print $1 }`. The token is empty, so a statement ends before the
 * newline.
 */
export const statementEnd = new ExternalTokenizer(
  (input, stack) => {
    const next = input.next;
    if ((next === newline || next === braceR || next === -1) && stack.canShift(stmtEnd)) {
      input.acceptToken(stmtEnd);
    }
  },
  { contextual: true }
);

// Reads a regex from its opening '/' to its closing '/'. A '/' inside a
// bracket expression, as in /[/]/, doesn't end it. An unclosed regex ends
// at the end of the line.
function readRegex(input: InputStream): void {
  input.advance();
  for (;;) {
    const ch = input.next;
    if (ch === -1 || ch === newline) return;
    input.advance();
    if (ch === slash) return;
    if (ch === backslash) {
      if (input.next !== newline && input.next !== -1) input.advance();
    } else if (ch === bracketL) {
      if (input.next === caret) input.advance();
      if (input.next === bracketR) input.advance();
      for (;;) {
        const c = input.next;
        if (c === -1 || c === newline) return;
        input.advance();
        if (c === bracketR) break;
        if (c === backslash && input.next !== newline && input.next !== -1) input.advance();
        else if (c === bracketL && input.peek(0) === colon) {
          // A character class such as [:alpha:]
          input.advance();
          for (;;) {
            const d = input.next;
            if (d === colon && input.peek(1) === bracketR) break;
            if (d === -1 || d === newline) return;
            input.advance();
          }
          input.advance();
          input.advance();
        }
      }
    }
  }
}

/**
 * A '/' after a value divides, as in `total / n`. Anywhere else it starts a
 * regex, as in `/^#/ { next }` or `sub(/x/, "y")`. A regex can also follow
 * a value, because AWK joins values written side by side, but a lexer for
 * AWK reads '/' after a value as division, and so does this one.
 */
export const slashTokens = new ExternalTokenizer(
  (input, stack) => {
    const next = input.next;
    if (next === at && input.peek(1) === slash) {
      // A gawk typed regex constant, as in @/[0-9]+/
      if (stack.canShift(Regex)) {
        input.advance();
        readRegex(input);
        input.acceptToken(Regex);
      }
      return;
    }
    if (next !== slash) return;
    if (stack.canShift(divide)) {
      if (input.peek(1) === equals && stack.canShift(divideAssign)) {
        input.acceptToken(divideAssign, 2);
      } else {
        input.acceptToken(divide, 1);
      }
    } else if (stack.canShift(Regex)) {
      readRegex(input);
      input.acceptToken(Regex);
    }
  },
  { contextual: true }
);

// Whether the name of a built-in function comes before the spaces in
// front of the current position. A space is allowed there, as in
// `length ($0)`, but not after the name of a user's function.
function builtinFunctionBefore(input: InputStream): boolean {
  let offset = -1;
  while (input.peek(offset) === space || input.peek(offset) === tab) offset--;
  if (offset === -1) return false;
  let name = '';
  while (isIdentifierChar(input.peek(offset))) name = String.fromCharCode(input.peek(offset--)) + name;
  return input.peek(offset) !== colon && builtinName(name) === BuiltinFunction;
}

// Whether `getline` follows at `offset`, after any spaces.
function getlineFollows(input: InputStream, offset: number): boolean {
  while (input.peek(offset) === space || input.peek(offset) === tab) offset++;
  for (const ch of 'getline') {
    if (input.peek(offset++) !== ch.charCodeAt(0)) return false;
  }
  return !isIdentifierChar(input.peek(offset));
}

/**
 * Operators that mean different things in different places:
 *
 * - `++` and `--` after a variable are postfix, as in `i++`, and otherwise
 *   prefix, as in `++count[$1]`.
 * - `+` and `-` after a value are binary, as in `n - 1`, and otherwise
 *   unary, as in `x = -1`.
 * - In a `print` statement, `>` and `|` redirect the output, as in
 *   `print > "/dev/stderr"`. Inside parentheses they compare.
 * - After `getline`, `<` reads from a file, as in `getline line < file`.
 * - `|` before `getline` reads from a command, as in `cmd | getline`.
 * - A `(` straight after a name starts a function call's arguments, as in
 *   `max(a, b)`. With a space before it, it groups, as in `x (y)`, unless
 *   the name is a built-in function, as in `length ($0)`.
 */
export const operatorTokens = new ExternalTokenizer(
  (input, stack) => {
    const next = input.next;
    const after = input.peek(1);

    if (next === plus || next === minus) {
      if (after === next) {
        if (stack.canShift(incdec)) input.acceptToken(incdec, 2);
        else if (stack.canShift(incdecPrefix)) input.acceptToken(incdecPrefix, 2);
      } else if (after !== equals) {
        if (stack.canShift(plusMinus)) input.acceptToken(plusMinus, 1);
        else if (stack.canShift(unaryPlusMinus)) input.acceptToken(unaryPlusMinus, 1);
      }
    } else if (next === gt) {
      if (after !== gt && after !== equals && stack.canShift(redirGt)) input.acceptToken(redirGt, 1);
    } else if (next === lt) {
      if (after !== equals && stack.canShift(getlineLt)) input.acceptToken(getlineLt, 1);
    } else if (next === pipe) {
      if (after === pipe) return;
      const length = after === ampersand ? 2 : 1;
      if (getlineFollows(input, length) && stack.canShift(pipeGetline)) input.acceptToken(pipeGetline, length);
      else if (stack.canShift(redirPipe)) input.acceptToken(redirPipe, length);
    } else if (next === parenL) {
      if (stack.canShift(callParen) && (isIdentifierChar(input.peek(-1)) || builtinFunctionBefore(input))) {
        input.acceptToken(callParen, 1);
      }
    }
  },
  { contextual: true }
);

/**
 * Reads the names of gawk's built-in variables, such as `NR`, and built-in
 * functions, such as `length`, as their own tokens.
 */
export function builtinName(name: string, _stack?: Stack): number {
  if (GAWK_BUILTIN_VARS.has(name)) return BuiltinVariable;
  if (Object.prototype.hasOwnProperty.call(GAWK_BUILTIN_FUNCTIONS, name)) return BuiltinFunction;
  return -1;
}
