import * as fs from 'fs';
import * as path from 'path';
import { EditorState } from '@codemirror/state';
import { HighlightStyle, StringStream, ensureSyntaxTree, foldable, getIndentation } from '@codemirror/language';
import { CompletionContext } from '@codemirror/autocomplete';
import { highlightTree } from '@lezer/highlight';
import { fileTests } from '@lezer/generator/dist/test';
import {
  awkCompletionSource,
  awkHighlightStyle,
  awkLanguage,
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

// The name of the innermost node that covers the first `text` in `code`.
function nodeAt(code: string, text: string): string {
  const pos = code.indexOf(text);
  return awkLanguage.parser.parse(code).resolveInner(pos, 1).name;
}

// The highlight classes given to the first `text` in `code`.
const highlighter = HighlightStyle.define(awkHighlightStyle);
function classAt(code: string, text: string): string {
  const pos = code.indexOf(text);
  let found = '';
  highlightTree(awkLanguage.parser.parse(code), highlighter, (from, to, classes) => {
    if (from <= pos && pos < to) found = classes;
  });
  return found;
}

// Test 1b: Statements parse as keywords, not variables
console.log('1b. Verifying print/printf/getline parse as keywords...');
assert(GAWK_KEYWORDS.has('print'), 'Keywords should contain print');
assert(GAWK_KEYWORDS.has('printf'), 'Keywords should contain printf');
assert(GAWK_KEYWORDS.has('getline'), 'Keywords should contain getline');
assert(nodeAt('{ print "hello" }', 'print') === 'print', "'print' should parse as a keyword");
assert(nodeAt('{ printf "%d\\n", n }', 'printf') === 'printf', "'printf' should parse as a keyword");
assert(nodeAt('{ getline line < file }', 'getline') === 'getline', "'getline' should parse as a keyword");
assert(nodeAt('{ printout = 1 }', 'printout') === 'VariableName', "'printout' should still be a variable");
console.log('✅ Statements parse as keywords!');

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
  assert(nodeAt(pattern + ' { print }', pattern) === 'SpecialPattern', `'${pattern}' should parse as a SpecialPattern`);
  assert(classAt(pattern + ' { print }', pattern) === 'cm-awk-pattern', `'${pattern}' should be highlighted as a pattern`);
}
assert(
  nodeAt('{ switch (x) { case 1: print x; default: print "?" } }', 'switch') === 'switch',
  "'switch' should parse as a keyword"
);
console.log('✅ All gawk manual keywords covered!');

// Test 1d: Highlighting
console.log('1d. Verifying highlighting...');
{
  const code = 'function max(a, b) { return a > b ? a : b }\n{ n = length($0); print max(NR, $1) "x" > "/dev/stderr" } # done';
  assert(classAt(code, 'max') === 'cm-awk-func-def', 'a function definition should be highlighted');
  assert(classAt(code, 'max(NR') === 'cm-awk-func-call', 'a function call should be highlighted');
  assert(classAt(code, 'length') === 'cm-awk-builtin-func', 'a built-in function should be highlighted');
  assert(classAt(code, 'NR') === 'cm-awk-builtin-var', 'a built-in variable should be highlighted');
  assert(classAt(code, '$0') === 'cm-awk-field', "a field's '$' should be highlighted");
  assert(classAt(code, '"x"') === 'cm-awk-string', 'a string should be highlighted');
  assert(classAt(code, 'return') === 'cm-awk-keyword', 'a keyword should be highlighted');
  assert(classAt(code, '# done') === 'cm-awk-comment', 'a comment should be highlighted');
  assert(classAt('/^#/ { next }', '/^#/') === 'cm-awk-regex', 'a regex should be highlighted');
  assert(classAt('@include "a.awk"', '@include') === 'cm-awk-directive', 'a directive should be highlighted');
}
console.log('✅ Highlighting verified!');

// Test 2: Language Instantiation
console.log('2. Verifying EditorState initialization...');
const state = EditorState.create({
  doc: '@include "test.awk"\nBEGIN { print "hello" }',
  extensions: [awkLanguage]
});

assert(state.doc.toString().includes('BEGIN'), 'Doc should contain BEGIN');
console.log('✅ EditorState initialized successfully!');

// Test 2b: Indentation and folding of blocks
console.log('2b. Verifying indentation and folding...');
{
  const doc = 'BEGIN {\n  if (x) {\n    print\n  }\n}';
  const s = EditorState.create({ doc, extensions: [awkLanguage] });
  const lineStart = (n: number) => s.doc.line(n).from;
  assert(getIndentation(s, lineStart(2)) === 2, 'a line inside a block should be indented one unit');
  assert(getIndentation(s, lineStart(3)) === 4, 'a line inside a nested block should be indented two units');
  assert(getIndentation(s, lineStart(5)) === 0, "a closing '}' should not be indented");
  assert(foldable(s, 0, s.doc.line(1).to) !== null, 'a block should be foldable');
}
console.log('✅ Indentation and folding verified!');

// Test 3: Function parameters parse as variable definitions, not function definitions
console.log('3. Verifying function parameters are not mislabeled as definitions...');
{
  const code = 'function nextPrime(prime,    candidate) {\n    candidate = prime + 2\n}';
  assert(nodeAt(code, 'nextPrime') === 'FunctionName', "'nextPrime' should parse as a FunctionName");
  assert(nodeAt(code, 'prime,') === 'VariableDefinition', "parameter 'prime' should parse as a VariableDefinition");
  assert(nodeAt(code, 'candidate)') === 'VariableDefinition', "parameter 'candidate' should parse as a VariableDefinition");
  assert(nodeAt(code, 'candidate =') === 'VariableName', "a use of 'candidate' should parse as a VariableName");
}
console.log('✅ Function parameters parse as variable definitions!');

// Test 3b: A '/' at the start of a line starts a regex, and a '/' after ']' divides
console.log('3b. Verifying regex patterns on later lines and division after brackets...');
{
  const lines = '/[0-9]+/ { scores[ind++] = $0 }\n/list/ { print scores[1] }';
  assert(nodeAt(lines, '/list/') === 'Regex', "'/list/' on the second line should parse as a Regex");
  assert(nodeAt('{ x = digits[i] / 2 }', '/') === 'ArithOp', "'/' after ']' should parse as an operator");
}
console.log('✅ Regex patterns and division verified!');

// Test 4: A directive's argument is a single string
console.log('4. Verifying directives...');
{
  const tree = awkLanguage.parser.parse('@include "log_utils.awk"');
  assert(tree.toString() === 'Program(Directive(DirectiveKeyword,String))', '@include should parse as a Directive');
}
console.log('✅ Directives verified!');

// Test 4b: The older stream mode is still exported
console.log('4b. Verifying the stream mode export...');
{
  const parserState = awkStreamParser.startState();
  const stream = new StringStream('print "hello"', 4, 4);
  assert(awkStreamParser.token(stream, parserState) === 'keyword', "the stream mode should read 'print' as a keyword");
}
console.log('✅ Stream mode export verified!');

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

// Completes at the last '|' in `code`, and returns the labels offered.
function completeAt(code: string, explicit = false): string[] | null {
  const pos = code.lastIndexOf('|');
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

const io = completeAt('{ while ((getline line < file) > 0) n++ }\n{ "date" | getline today }\n{ for (key in counts) t| }');
assert(io?.includes('line'), "a 'getline var' variable should be offered");
assert(io?.includes('today'), "a 'cmd | getline var' variable should be offered");
assert(io?.includes('key'), "a 'for (k in arr)' key should be offered");
assert(io?.includes('counts'), "a 'for (k in arr)' array should be offered");

const twoFunctions = [
  'function a(x,   tmp) { return x }',
  'function b(y) { y = y + 1; | }'
].join('\n');
const inB = completeAt(twoFunctions, true);
assert(inB?.includes('y'), "a function's parameter should be offered in its own body");
assert(!inB?.includes('x') && !inB?.includes('tmp'), "another function's parameters should not be offered");
assert(inB?.includes('a') && inB?.includes('b'), 'both user functions should be offered');
console.log('✅ Completion of declared names verified!');

// Test 8: Grammar test cases in test/cases
console.log('8. Running the grammar test cases...');
const caseDir = path.join(process.cwd(), 'test', 'cases');
for (const file of fs.readdirSync(caseDir)) {
  if (!/\.txt$/.test(file)) continue;
  for (const { name, run } of fileTests(fs.readFileSync(path.join(caseDir, file), 'utf8'), file)) {
    try {
      run(awkLanguage.parser);
    } catch (e) {
      failures++;
      console.error(`❌ ${file}: ${name}\n${(e as Error).message}`);
    }
  }
}
console.log('✅ Grammar test cases run!');

if (failures > 0) {
  console.error(`--- ${failures} Check(s) FAILED! ---`);
  process.exit(1);
}
console.log('--- All Plugin Checks Passed! ---');
