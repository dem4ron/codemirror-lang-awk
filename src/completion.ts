import { Completion, CompletionContext, CompletionResult, snippet } from '@codemirror/autocomplete';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState, Text } from '@codemirror/state';
import { NodeWeakMap, SyntaxNode } from '@lezer/common';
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

interface Occurrence {
  name: string;
  // The offset of the name from the start of its top-level item, so that
  // cached names stay right when an edit earlier in the file moves the item.
  offset: number;
}

interface ItemNames {
  functions: Occurrence[];
  globals: Occurrence[];
}

const itemNamesCache = new NodeWeakMap<ItemNames>();

/**
 * Collects the names declared in one top-level item (a rule, a function or a
 * directive). AWK variables are global, apart from a function's parameters,
 * which are local to its body. In `function f(a,   tmp) { ... }`, `a` and
 * `tmp` are left out here, and `functionScope` offers them inside f's body.
 */
function itemNames(item: SyntaxNode, doc: Text): ItemNames {
  const cached = itemNamesCache.get(item);
  if (cached) return cached;

  const functions: Occurrence[] = [];
  const globals: Occurrence[] = [];
  const params = item.name === 'FunctionDefinition' ? parameterNames(item, doc) : new Set<string>();

  item.cursor().iterate((node) => {
    if (node.name === 'FunctionName' && node.node.parent?.name === 'FunctionDefinition') {
      functions.push({ name: doc.sliceString(node.from, node.to), offset: node.from - item.from });
    } else if (node.name === 'VariableName') {
      const name = doc.sliceString(node.from, node.to);
      if (!params.has(name)) globals.push({ name, offset: node.from - item.from });
    }
  });

  const names = { functions, globals };
  itemNamesCache.set(item, names);
  return names;
}

function parameterNames(fn: SyntaxNode, doc: Text): Set<string> {
  const params = new Set<string>();
  for (const param of fn.getChild('ParamList')?.getChildren('VariableDefinition') ?? []) {
    params.add(doc.sliceString(param.from, param.to));
  }
  return params;
}

/**
 * The parameters of the function with `pos` inside its body, with every
 * place each one is written.
 */
function functionScope(node: SyntaxNode, pos: number, doc: Text): { name: string; from: number }[] {
  let fn: SyntaxNode | null = node;
  while (fn && fn.name !== 'FunctionDefinition') fn = fn.parent;
  const body = fn?.getChild('Block');
  if (!fn || !body || pos <= body.from || (pos >= body.to && doc.sliceString(body.to - 1, body.to) === '}')) {
    return [];
  }

  const params = parameterNames(fn, doc);
  const occurrences: { name: string; from: number }[] = [];
  fn.cursor().iterate((n) => {
    if (n.name !== 'VariableDefinition' && n.name !== 'VariableName') return;
    const name = doc.sliceString(n.from, n.to);
    if (params.has(name)) occurrences.push({ name, from: n.from });
  });
  return occurrences;
}

/**
 * The user functions, global variables and parameters in scope at `pos`.
 * The word being typed, from `wordFrom` to `pos`, isn't offered unless the
 * same name is written somewhere else too.
 */
function getDocumentSymbols(state: EditorState, pos: number, wordFrom: number): Completion[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  const doc = state.doc;
  const isElsewhere = (from: number) => from !== wordFrom;

  const functions = new Set<string>();
  const globals = new Set<string>();
  for (let item = tree.topNode.firstChild; item; item = item.nextSibling) {
    const names = itemNames(item, doc);
    for (const f of names.functions) if (isElsewhere(item.from + f.offset)) functions.add(f.name);
    for (const g of names.globals) if (isElsewhere(item.from + g.offset)) globals.add(g.name);
  }
  const params = new Set<string>();
  for (const p of functionScope(tree.resolveInner(pos, -1), pos, doc)) {
    if (isElsewhere(p.from)) params.add(p.name);
  }

  const symbolMap = new Map<string, Completion>();
  for (const name of functions) {
    if (GAWK_BUILTIN_FUNCTIONS[name]) continue;
    symbolMap.set(name, { label: name, type: 'function', detail: 'User Function', boost: 5 });
  }
  for (const name of params) {
    if (symbolMap.has(name)) continue;
    symbolMap.set(name, { label: name, type: 'variable', detail: 'Function Parameter', boost: 4 });
  }
  for (const name of globals) {
    if (symbolMap.has(name)) continue;
    symbolMap.set(name, { label: name, type: 'variable', detail: 'Document Variable' });
  }

  return Array.from(symbolMap.values());
}

/**
 * Whether `pos` is inside a string, regex or comment, where nothing is completed.
 */
function isInLiteral(state: EditorState, pos: number): boolean {
  const node = syntaxTree(state).resolveInner(pos, -1);
  if (node.name === 'Comment') return true;
  if (node.name !== 'String' && node.name !== 'Regex') return false;
  if (pos < node.to) return true;
  // At the end of the token, we are inside it only if it isn't closed yet.
  const text = state.doc.sliceString(node.from, node.to).replace(/^@/, '');
  const quote = node.name === 'String' ? '"' : '/';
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
