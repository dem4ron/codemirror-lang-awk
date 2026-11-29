import { Completion, CompletionContext, CompletionResult, snippet } from '@codemirror/autocomplete';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState, Text } from '@codemirror/state';
import {
  GAWK_PATTERNS,
  GAWK_KEYWORDS,
  GAWK_DIRECTIVES,
  GAWK_BUILTIN_VARS,
  GAWK_BUILTIN_FUNCTIONS
} from './tokens';

/**
 * Built-in completions list
 */
const directiveCompletions: Completion[] = Array.from(GAWK_DIRECTIVES).map((dir) => ({
  label: dir,
  type: 'keyword',
  detail: 'GNU AWK Directive',
  boost: 10
}));

const patternCompletions: Completion[] = Array.from(GAWK_PATTERNS).map((pat) => ({
  label: pat,
  type: 'type',
  detail: 'Pattern Block',
  boost: 8
}));

const keywordCompletions: Completion[] = Array.from(GAWK_KEYWORDS).map((kw) => ({
  label: kw,
  type: 'keyword',
  detail: 'Control Keyword'
}));

const varCompletions: Completion[] = Array.from(GAWK_BUILTIN_VARS).map((v) => ({
  label: v,
  type: 'variable',
  detail: 'GNU AWK Built-in Variable',
  boost: 2
}));

const funcCompletions: Completion[] = Object.values(GAWK_BUILTIN_FUNCTIONS).map((fn) => ({
  label: fn.name,
  type: 'function',
  detail: fn.signature,
  info: `${fn.detail}\n\n${fn.doc}`,
  boost: 3
}));

const snippetCompletions: Completion[] = [
  {
    label: 'BEGIN',
    type: 'snippet',
    detail: 'BEGIN pattern block',
    apply: snippet('BEGIN {\n\t${1}\n}'),
    boost: 9
  },
  {
    label: 'END',
    type: 'snippet',
    detail: 'END pattern block',
    apply: snippet('END {\n\t${1}\n}'),
    boost: 9
  },
  {
    label: 'function',
    type: 'snippet',
    detail: 'User-defined function definition',
    apply: snippet('function ${1:name}(${2:args}) {\n\t${3}\n}'),
    boost: 9
  },
  {
    label: 'for (in)',
    type: 'snippet',
    detail: 'Array iteration loop',
    apply: snippet('for (${1:key} in ${2:array}) {\n\t${3}\n}'),
    boost: 8
  },
  {
    label: 'for (i=1..n)',
    type: 'snippet',
    detail: 'Numeric count loop',
    apply: snippet('for (${1:i} = 1; ${1:i} <= ${2:n}; ${1:i}++) {\n\t${3}\n}'),
    boost: 8
  },
  {
    label: 'while',
    type: 'snippet',
    detail: 'While loop',
    apply: snippet('while (${1:condition}) {\n\t${2}\n}'),
    boost: 8
  },
  {
    label: 'do-while',
    type: 'snippet',
    detail: 'Do-while loop',
    apply: snippet('do {\n\t${1}\n} while (${2:condition})'),
    boost: 8
  },
  {
    label: 'switch',
    type: 'snippet',
    detail: 'GNU AWK switch statement',
    apply: snippet('switch (${1:value}) {\ncase ${2:pattern}:\n\t${3}\n\tbreak\ndefault:\n\t${4}\n}'),
    boost: 8
  },
  {
    label: 'if',
    type: 'snippet',
    detail: 'Conditional statement',
    apply: snippet('if (${1:condition}) {\n\t${2}\n}'),
    boost: 8
  },
  {
    label: 'if-else',
    type: 'snippet',
    detail: 'If-else statement',
    apply: snippet('if (${1:condition}) {\n\t${2}\n} else {\n\t${3}\n}'),
    boost: 8
  },
  {
    label: '@include',
    type: 'snippet',
    detail: 'Include AWK source file',
    apply: snippet('@include "${1:filename.awk}"'),
    boost: 10
  },
  {
    label: '@namespace',
    type: 'snippet',
    detail: 'GNU AWK Namespace definition',
    apply: snippet('@namespace "${1:name}"'),
    boost: 10
  },
  {
    label: '@load',
    type: 'snippet',
    detail: 'Load shared extension library',
    apply: snippet('@load "${1:extension}"'),
    boost: 10
  }
];

type Tree = ReturnType<typeof syntaxTree>;

interface FunctionScope {
  params: Set<string>;
  from: number;
  to: number;
}

interface DocumentNames {
  functions: Set<string>;
  globals: Set<string>;
  scopes: FunctionScope[];
  counts: Map<string, number>;
}

const documentNamesCache = new WeakMap<Tree, DocumentNames>();

/**
 * Collects the names declared in the document from the syntax tree, so that
 * words inside strings, regexes and comments are left out.
 *
 * AWK variables are global, apart from a function's parameters, which are
 * local to its body. In `function f(a,   tmp) { ... }`, `a` and `tmp` are
 * offered only inside f's braces.
 */
function collectDocumentNames(tree: Tree, doc: Text): DocumentNames {
  const cached = documentNamesCache.get(tree);
  if (cached) return cached;

  const tokens: { name: string; text: string; from: number; to: number }[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.name === 'Document') return;
      tokens.push({ name: node.name, text: doc.sliceString(node.from, node.to), from: node.from, to: node.to });
    }
  });

  const functions = new Set<string>();
  const scopes: FunctionScope[] = [];
  const paramPositions = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].name !== 'function(definition)') continue;
    functions.add(tokens[i].text);

    // Read the parameter list up to ')'
    const params = new Set<string>();
    let j = i + 1;
    if (tokens[j]?.text !== '(') continue;
    for (j++; j < tokens.length && tokens[j].text !== ')'; j++) {
      if (tokens[j].name === 'variableName') {
        params.add(tokens[j].text);
        paramPositions.add(tokens[j].from);
      }
    }

    // Find the body, from its '{' to the matching '}'
    for (j++; j < tokens.length && tokens[j].name === 'comment'; j++);
    if (tokens[j]?.text !== '{') continue;
    const from = tokens[j].from;
    let to = doc.length;
    let depth = 0;
    for (; j < tokens.length; j++) {
      if (tokens[j].name !== 'punctuation') continue;
      if (tokens[j].text === '{') depth++;
      else if (tokens[j].text === '}' && --depth === 0) {
        to = tokens[j].to;
        break;
      }
    }
    scopes.push({ params, from, to });
  }

  const globals = new Set<string>();
  const counts = new Map<string, number>();
  for (const token of tokens) {
    if (token.name === 'variableName' || token.name.startsWith('function(')) {
      counts.set(token.text, (counts.get(token.text) ?? 0) + 1);
    }
    if (token.name !== 'variableName' || paramPositions.has(token.from)) continue;
    const scope = scopes.find((s) => token.from > s.from && token.from < s.to);
    if (scope && scope.params.has(token.text)) continue;
    globals.add(token.text);
  }

  const names = { functions, globals, scopes, counts };
  documentNamesCache.set(tree, names);
  return names;
}

/**
 * The user functions, global variables and parameters in scope at `pos`.
 * The word being typed at `wordFrom` is left out, unless it is used elsewhere too.
 */
function getDocumentSymbols(state: EditorState, pos: number, wordFrom: number): Completion[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  const { functions, globals, scopes, counts } = collectDocumentNames(tree, state.doc);
  const typed = state.doc.sliceString(wordFrom, pos);
  const isUsedElsewhere = (name: string) => name !== typed || (counts.get(name) ?? 0) > 1;

  const symbolMap = new Map<string, Completion>();
  for (const name of functions) {
    if (GAWK_BUILTIN_FUNCTIONS[name] || !isUsedElsewhere(name)) continue;
    symbolMap.set(name, { label: name, type: 'function', detail: 'User Function', boost: 5 });
  }
  for (const scope of scopes) {
    if (pos <= scope.from || pos >= scope.to) continue;
    for (const name of scope.params) {
      if (symbolMap.has(name) || !isUsedElsewhere(name)) continue;
      symbolMap.set(name, { label: name, type: 'variable', detail: 'Function Parameter', boost: 4 });
    }
  }
  for (const name of globals) {
    if (symbolMap.has(name) || !isUsedElsewhere(name)) continue;
    symbolMap.set(name, { label: name, type: 'variable', detail: 'Document Variable' });
  }

  return Array.from(symbolMap.values());
}

/**
 * Whether `pos` is inside a string, regex or comment, where nothing is completed.
 */
function isInLiteral(state: EditorState, pos: number): boolean {
  const node = syntaxTree(state).resolveInner(pos, -1);
  if (node.name === 'comment') return true;
  if (node.name !== 'string' && node.name !== 'regexp') return false;
  if (pos < node.to) return true;
  // At the end of the token, we are inside it only if it isn't closed yet.
  const text = state.doc.sliceString(node.from, node.to);
  const quote = node.name === 'string' ? '"' : '/';
  return text.length < 2 || !text.endsWith(quote) || text.endsWith('\\' + quote);
}

/**
 * CodeMirror 6 Completion Source for GNU AWK
 */
export function awkCompletionSource(context: CompletionContext): CompletionResult | null {
  if (isInLiteral(context.state, context.pos)) {
    return null;
  }

  // Check if completion is triggered right after @
  const match = context.matchBefore(/@[\w_]*|[A-Za-z_][A-Za-z0-9_]*/);

  // With Ctrl-Space, complete even when no word has been typed yet.
  const word = match ?? (context.explicit ? { from: context.pos, to: context.pos, text: '' } : null);
  if (!word) {
    return null;
  }

  const isDirectiveTrigger = word.text.startsWith('@');

  if (isDirectiveTrigger) {
    return {
      from: word.from,
      options: [...directiveCompletions, ...snippetCompletions.filter((s) => s.label.startsWith('@'))],
      validFor: /^@[\w_]*$/
    };
  }

  const documentSymbols = getDocumentSymbols(context.state, context.pos, word.from);

  return {
    from: word.from,
    options: [
      ...snippetCompletions,
      ...patternCompletions,
      ...directiveCompletions,
      ...keywordCompletions,
      ...funcCompletions,
      ...varCompletions,
      ...documentSymbols
    ],
    validFor: /^[A-Za-z_][A-Za-z0-9_]*$/
  };
}
