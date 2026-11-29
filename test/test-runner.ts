import { EditorState } from '@codemirror/state';
import { StringStream, ensureSyntaxTree } from '@codemirror/language';
import { CompletionContext } from '@codemirror/autocomplete';
import {
  awkCompletionSource,
  awkLanguage,
  awkLinter,
  awkStreamParser,
  findCommentStart,
  GAWK_BUILTIN_FUNCTIONS,
  GAWK_DIRECTIVES,
  GAWK_KEYWORDS
} from '../src/index';

console.log('--- Testing GNU AWK CodeMirror 6 Plugin ---');

let failures = 0;

// Like console.assert, but counted and reported so the process can exit non-zero.
function assert(condition: unknown, message: string): void {
  if (!condition) {
    failures++;
    console.error(`❌ Assertion failed: ${message}`);
  }
}

// Test 1: Tokens verification
console.log('1. Verifying Built-in Directives & Functions...');
assert(GAWK_DIRECTIVES.has('@include'), 'Directives should contain @include');
assert(GAWK_DIRECTIVES.has('@namespace'), 'Directives should contain @namespace');
assert(GAWK_DIRECTIVES.has('@load'), 'Directives should contain @load');
assert(GAWK_BUILTIN_FUNCTIONS['gensub'], 'Built-ins should contain gensub');
assert(GAWK_BUILTIN_FUNCTIONS['patsplit'], 'Built-ins should contain patsplit');
assert(GAWK_BUILTIN_FUNCTIONS['strftime'], 'Built-ins should contain strftime');
console.log('✅ Tokens & Built-ins verified!');

// Test 1b: Statements tokenize as keywords, not variables
console.log('1b. Verifying print/printf/getline tokenize as keywords...');
assert(GAWK_KEYWORDS.has('print'), 'Keywords should contain print');
assert(GAWK_KEYWORDS.has('printf'), 'Keywords should contain printf');
assert(GAWK_KEYWORDS.has('getline'), 'Keywords should contain getline');

function firstToken(code: string): string | null {
  const state = awkStreamParser.startState();
  const stream = new StringStream(code, 4, 4);
  return awkStreamParser.token(stream, state);
}

assert(firstToken('print "hello"') === 'keyword', "'print' should tokenize as keyword");
assert(firstToken('printf "%d\\n", n') === 'keyword', "'printf' should tokenize as keyword");
assert(firstToken('getline line < file') === 'keyword', "'getline' should tokenize as keyword");
assert(firstToken('printout = 1') === 'variableName', "'printout' should still be a variable");
console.log('✅ Statements tokenize as keywords!');

// Test 1c: All keywords from the gawk manual are recognized
console.log('1c. Verifying all gawk manual keywords are covered...');
const GAWK_MANUAL_KEYWORDS = [
  'break', 'case', 'continue', 'default', 'delete', 'do', 'else',
  'exit', 'for', 'function', 'func', 'if', 'in', 'next', 'nextfile',
  'switch', 'while'
];
for (const kw of GAWK_MANUAL_KEYWORDS) {
  assert(GAWK_KEYWORDS.has(kw), `Keywords should contain ${kw}`);
}
for (const pattern of ['BEGIN', 'BEGINFILE', 'END', 'ENDFILE']) {
  assert(
    firstToken(pattern + ' { print }') === 'special(keyword)',
    `'${pattern}' should tokenize as special(keyword)`
  );
}
assert(
  firstToken('switch (x) { case 1: print x; default: print "?" }') === 'keyword',
  "'switch' should tokenize as keyword"
);
console.log('✅ All gawk manual keywords covered!');

// Test 2: Language Instantiation
console.log('2. Verifying EditorState initialization...');
const state = EditorState.create({
  doc: '@include "test.awk"\nBEGIN { print "hello" }',
  extensions: [awkLanguage]
});

assert(state.doc.toString().includes('BEGIN'), 'Doc should contain BEGIN');
console.log('✅ EditorState initialized successfully!');

// Test 3: Function parameters tokenize as variables, not function definitions
console.log('3. Verifying function parameters are not mislabeled as definitions...');

function tokenizeLines(lines: string[]): Map<string, string | null> {
  const parserState = awkStreamParser.startState();
  const tokens = new Map<string, string | null>();
  for (const line of lines) {
    const stream = new StringStream(line, 4, 4);
    while (!stream.eol()) {
      const pos = stream.pos;
      const style = awkStreamParser.token(stream, parserState);
      if (stream.pos === pos) stream.next(); // safety: always advance
      if (style) tokens.set(stream.current(), style);
      stream.start = stream.pos; // normally done by the editor between tokens
    }
  }
  return tokens;
}

const funcTokens = tokenizeLines([
  'function nextPrime(prime,    candidate) {',
  '    candidate = prime + 2'
]);
assert(
  funcTokens.get('nextPrime') === 'function(definition)',
  "'nextPrime' should tokenize as function(definition)"
);
assert(
  funcTokens.get('prime') === 'variableName',
  "parameter 'prime' should tokenize as variableName"
);
assert(
  funcTokens.get('candidate') === 'variableName',
  "parameter 'candidate' should tokenize as variableName"
);
console.log('✅ Function parameters tokenize as variables!');

// Test 3b: A '/' at the start of a line starts a regex, and a '/' after ']' divides
console.log('3b. Verifying regex patterns on later lines and division after brackets...');
{
  const patternLines = tokenizeLines(['/[0-9]+/ { scores[ind++] = $0 }', '/list/ { print scores[1] }']);
  assert(patternLines.get('list/') === 'regexp', "'/list/' on the second line should tokenize as regexp");
  assert(!patternLines.has('list'), "'list' inside the regex should not be a variable");
  const divTokens = tokenizeLines(['x = digits[i] / 2']);
  assert(divTokens.get('/') === 'operator', "'/' after ']' should tokenize as operator");
}
console.log('✅ Regex patterns and division verified!');

// Test 4: A string literal tokenizes as a single token (not quote + rest)
console.log('4. Verifying string literals are single tokens...');
const includeTokens: { text: string; style: string | null }[] = [];
{
  const parserState = awkStreamParser.startState();
  const stream = new StringStream('@include "log_utils.awk"', 4, 4);
  while (!stream.eol()) {
    const pos = stream.pos;
    const style = awkStreamParser.token(stream, parserState);
    if (stream.pos === pos) stream.next(); // safety: always advance
    if (style) includeTokens.push({ text: stream.current(), style });
    stream.start = stream.pos; // normally done by the editor between tokens
  }
}
assert(includeTokens.length === 2, '@include line should produce exactly 2 tokens');
assert(
  includeTokens[0]?.text === '@include' && includeTokens[0]?.style === 'processingInstruction',
  "'@include' should tokenize as processingInstruction"
);
assert(
  includeTokens[1]?.text === '"log_utils.awk"' && includeTokens[1]?.style === 'string',
  'the quoted filename should be a single string token'
);
console.log('✅ String literals tokenize as single tokens!');

// Test 5: The @include/@namespace quoted-argument lint check is not a false positive
console.log('5. Verifying directive quoted-argument lint patterns...');
const includeCheck = /@include\b(?!\s*["<])/;
const namespaceCheck = /@namespace\b(?!\s*["<])/;
assert(!includeCheck.test('@include "log_utils.awk"'), 'quoted @include should NOT warn');
assert(!includeCheck.test('@include"log_utils.awk"'), 'quoted @include without space should NOT warn');
assert(includeCheck.test('@include log_utils.awk'), 'unquoted @include should warn');
assert(includeCheck.test('@include'), 'bare @include should warn');
assert(!namespaceCheck.test('@namespace "analytics"'), 'quoted @namespace should NOT warn');
assert(namespaceCheck.test('@namespace analytics'), 'unquoted @namespace should warn');
console.log('✅ Directive lint patterns verified!');

// Test 6: '#' inside a string or regexp literal does not start a comment
console.log('6. Verifying comment detection respects strings and regexes...');
assert(
  findCommentStart('    print "Starting file #" ARGIND ":", FILENAME') === -1,
  "'#' inside a string should not start a comment"
);
assert(findCommentStart('# full line comment') === 0, 'leading # should start a comment');
assert(
  findCommentStart('print "x" # trailing comment') === 10,
  'trailing # after code should start a comment'
);
assert(
  findCommentStart('sub(/#/, "-", $0) # strip hash') === 18,
  "'#' inside a regexp should not start a comment"
);
assert(
  findCommentStart('$6 ~ /"GET|"POST/ { print } # match') === 28,
  'quotes inside a regexp should not break comment detection'
);
assert(
  findCommentStart('x = a / b # not a regexp') === 10,
  "division '/' should not hide a following comment"
);
assert(
  findCommentStart('a = 0x0F  # 15') === 10,
  "'#' after an expression should start a comment"
);
assert(
  findCommentStart('print "unterminated # not a comment') === -1,
  "'#' inside an unterminated string should not start a comment"
);
console.log('✅ Comment detection verified!');

// Test 7: Completion offers names declared in the file, in scope
console.log('7. Verifying completion of names declared in the file...');

// Completes at the '|' in `code`, and returns the labels offered.
function completeAt(code: string, explicit = false): string[] | null {
  const pos = code.indexOf('|');
  const doc = code.slice(0, pos) + code.slice(pos + 1);
  let s = EditorState.create({ doc, extensions: [awkLanguage] });
  // EditorState.create only parses for a short time, so finish the parse first.
  ensureSyntaxTree(s, doc.length, 5000);
  s = s.update({}).state;
  const result = awkCompletionSource(new CompletionContext(s, pos, explicit));
  return result ? result.options.map((o) => o.label) : null;
}

// From the track's armstrong-numbers example solution
const armstrong = [
  'function is_armstrong(num,    len, sum) {',
  '    len = split(num, digits, "")',
  '    for (i=1; i <= len; i++) {',
  '        sum += digits[i] ^ len',
  '        s|',
  '    }',
  '    return sum == num',
  '}',
  '',
  'BEGIN {',
  '    print is_armstrong(num) ? "true" : "false"',
  '    x|',
  '}'
].join('\n');

const inFunction = completeAt(armstrong.replace('x|', 'x'));
assert(inFunction?.includes('sum'), 'a parameter should be offered inside its function');
assert(inFunction?.includes('len'), 'a local parameter should be offered inside its function');
assert(inFunction?.includes('digits'), 'a global variable should be offered inside a function');
assert(inFunction?.includes('is_armstrong'), 'a user function should be offered');
assert(!inFunction?.includes('s'), 'the word being typed should not be offered');

const outside = completeAt(armstrong.replace('s|', 's'));
assert(!outside?.includes('sum'), 'a parameter should not be offered outside its function');
assert(!outside?.includes('len'), 'a local parameter should not be offered outside its function');
assert(outside?.includes('num'), 'a parameter also used as a global should be offered outside');
assert(outside?.includes('digits'), 'a global variable should be offered outside a function');
assert(outside?.includes('length'), 'built-in functions should be offered');
assert(outside?.includes('NR'), 'built-in variables should be offered');
assert(outside?.includes('while'), 'keywords and snippets should be offered');

const literals = completeAt('BEGIN { msg = "say hello" }\n# a comment word\n/^total/ { t|');
assert(literals !== null && !literals.includes('hello'), 'words in strings should not be offered');
assert(literals !== null && !literals.includes('word'), 'words in comments should not be offered');
assert(literals !== null && !literals.includes('total'), 'words in regexes should not be offered');
assert(literals?.includes('msg'), 'a variable assigned in another block should be offered');

assert(completeAt('BEGIN { print "hel|" }') === null, 'nothing should be offered inside a string');
assert(completeAt('BEGIN { x = 1 } # comm|') === null, 'nothing should be offered inside a comment');
assert(completeAt('$0 ~ /ab|') === null, 'nothing should be offered inside a regex');
assert(completeAt('BEGIN { print "a" |', true) !== null, 'completion should work after a closed string');
console.log('✅ Completion of declared names verified!');

if (failures > 0) {
  console.error(`--- ${failures} Check(s) FAILED! ---`);
  process.exit(1);
}
console.log('--- All Plugin Checks Passed! ---');
