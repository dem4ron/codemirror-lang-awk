import {
  LRLanguage,
  LanguageSupport,
  syntaxHighlighting,
  HighlightStyle,
  indentNodeProp,
  foldNodeProp,
  foldInside,
  delimitedIndent
} from '@codemirror/language';
import { styleTags, tags as t } from '@lezer/highlight';
import { autocompletion } from '@codemirror/autocomplete';
import { Extension } from '@codemirror/state';
import { parser } from './parser';
import { awkHighlightStyle } from './highlight';
import { awkCompletionSource } from './completion';
import { awkLinter } from './linter';
import { awkDarkTheme, awkLightTheme } from './theme';

export * from './tokens';
export * from './highlight';
export * from './completion';
export { awkLinter, findCommentStart } from './linter';
export * from './theme';

/**
 * Highlighting Style extension for GNU AWK
 */
export const awkHighlighting = syntaxHighlighting(HighlightStyle.define(awkHighlightStyle));

/**
 * The Lezer parser for GNU AWK, with highlighting, indentation and folding.
 */
export const awkParser = parser.configure({
  props: [
    styleTags({
      SpecialPattern: t.special(t.keyword),
      'if else while do for in break continue next nextfile exit switch case default return delete function func print printf getline':
        t.keyword,
      DirectiveKeyword: t.processingInstruction,
      BuiltinVariable: t.standard(t.variableName),
      BuiltinFunction: t.standard(t.name),
      'FieldExpression/"$" FieldExpression/Number': t.special(t.variableName),
      'FunctionDefinition/FunctionName': t.definition(t.function(t.variableName)),
      'CallExpression/FunctionName IndirectCall/VariableName': t.function(t.variableName),
      VariableName: t.variableName,
      VariableDefinition: t.definition(t.variableName),
      String: t.string,
      Regex: t.regexp,
      Number: t.number,
      Comment: t.lineComment,
      'ArithOp CompareOp LogicOp MatchOp RedirectOp': t.operator,
      'UpdateOp "="': t.definitionOperator,
      '"(" ")"': t.paren,
      '"[" "]"': t.squareBracket,
      '"{" "}"': t.brace,
      '"," ";"': t.separator,
      '"@"': t.operator
    }),
    indentNodeProp.add({
      'Block SwitchBody': delimitedIndent({ closing: '}' })
    }),
    foldNodeProp.add({
      'Block SwitchBody': foldInside
    })
  ]
});

/**
 * CodeMirror 6 language definition for GNU AWK, built on a Lezer grammar.
 */
export const awkLanguage = LRLanguage.define({
  name: 'awk',
  parser: awkParser,
  languageData: {
    commentTokens: { line: '#' },
    closeBrackets: { brackets: ['(', '[', '{', '"'] },
    indentOnInput: /^\s*\}$/
  }
});

export interface AwkLanguageOptions {
  /**
   * Enable diagnostic linting for syntax errors. Default: true.
   */
  lint?: boolean;
  /**
   * Enable autocompletion source. Default: true.
   */
  autocomplete?: boolean;
}

/**
 * Main CodeMirror 6 plugin extension function for GNU AWK (awk).
 *
 * @param options Configuration options for linting and autocompletion
 * @returns LanguageSupport instance for CodeMirror 6
 *
 * @example
 * ```ts
 * import { EditorView } from '@codemirror/view';
 * import { basicSetup } from 'codemirror';
 * import { awk } from '@exercism/codemirror-lang-awk';
 *
 * new EditorView({
 *   doc: 'BEGIN { print "Hello, GNU AWK!" }',
 *   extensions: [basicSetup, awk()]
 * });
 * ```
 */
export function awk(options: AwkLanguageOptions = {}): LanguageSupport {
  const extensions: Extension[] = [awkHighlighting];

  if (options.autocomplete !== false) {
    extensions.push(
      autocompletion({
        override: [awkCompletionSource]
      })
    );
  }

  if (options.lint !== false) {
    extensions.push(awkLinter());
  }

  return new LanguageSupport(awkLanguage, extensions);
}
