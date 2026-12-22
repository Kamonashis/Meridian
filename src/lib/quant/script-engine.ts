export interface ScriptDiagnostic {
  message: string;
  line: number;
  column: number;
  token: string;
  start: number;
  end: number;
}

export type TokenKind =
  | 'number'
  | 'string'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof';

export interface ScriptToken {
  kind: TokenKind;
  value: string;
  line: number;
  column: number;
  start: number;
  end: number;
}

export type HighlightKind = 'keyword' | 'func' | 'ident' | 'number' | 'string' | 'op' | 'punct' | 'plain';

export interface HighlightSpan {
  text: string;
  kind: HighlightKind;
  start: number;
  end: number;
}

export type AstNode =
  | { type: 'number'; value: number; start: number; end: number; line: number; column: number }
  | { type: 'string'; value: string; start: number; end: number; line: number; column: number }
  | { type: 'ident'; name: string; start: number; end: number; line: number; column: number }
  | { type: 'unary'; op: '-' | 'not'; arg: AstNode; start: number; end: number; line: number; column: number }
  | {
      type: 'binary';
      op: '+' | '-' | '*' | '/' | '^' | '>' | '<' | '>=' | '<=' | '==' | '!=' | 'and' | 'or';
      left: AstNode;
      right: AstNode;
      start: number;
      end: number;
      line: number;
      column: number;
    }
  | { type: 'call'; name: string; args: AstNode[]; start: number; end: number; line: number; column: number };

export type ParseResult =
  | { ok: true; ast: AstNode; nodeCount: number; externalSymbols: string[] }
  | { ok: false; error: ScriptDiagnostic };

export type EvalSeriesResult =
  | { ok: true; values: number[]; externalSymbols: string[]; ast: AstNode; nodeCount: number }
  | { ok: false; error: ScriptDiagnostic };

export type EvalScalarResult =
  | { ok: true; value: number; ast: AstNode }
  | { ok: false; error: ScriptDiagnostic };

export interface SeriesBindings {
  length: number;
  vars: Record<string, (number | null | undefined)[]>;
  externalSeries?: Record<string, (number | null | undefined)[]>;
  high?: (number | null | undefined)[];
  low?: (number | null | undefined)[];
  close?: (number | null | undefined)[];
}

export interface SavedScript {
  id: string;
  name: string;
  formula: string;
  description?: string;
  createdAt: string;
}

export const STARTER_SCRIPTS: SavedScript[] = [
  {
    id: 'tpl_vol_tanh_mom',
    name: 'Vol-Scaled Tanh Momentum',
    formula: 'tanh(sma(ret, 21) / (std(ret, 21) + 1e-6))',
    description: 'Smooth Sharpe-like 21D momentum oscillator bounded in [-1, 1].',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_resid_rev',
    name: 'Factor-Neutral Residual Reversion',
    formula: '-zscore(cumsum(res), 21)',
    description: 'Mean-reversion signal on 21D cumulative factor-neutral residuals.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_regime_trend',
    name: 'Regime-Gated 50D Trend',
    formula: 'if(regime < 2 and close > sma(close, 50), 1, 0)',
    description: 'Long-only 50D SMA trend filter gated flat during Stress regime.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_garch_comp',
    name: 'GARCH Vol Compression Z',
    formula: 'zscore(rv21 / (garch + 1e-6) - 1, 63)',
    description: 'Realized-to-GARCH volatility ratio standardized over 63 sessions.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_rs_spx',
    name: 'Relative Strength vs S&P 500',
    formula: 'zscore(log(close / sym("^GSPC")), 63)',
    description: '63D Z-score of log price ratio against ^GSPC via sym() fetch.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const MAX_AST_NODES = 10_000;
export const MAX_EXEC_STEPS = 10_000;

export const SCRIPT_KEYWORDS = new Set(['and', 'or', 'not', 'if', 'sym']);
export const SCRIPT_FUNCTIONS = new Set([
  'sma', 'ema', 'std', 'zscore', 'min', 'max', 'rank', 'corr', 'beta_roll', 'skew', 'kurt',
  'lag', 'diff', 'pct', 'logret', 'cumsum', 'cumprod',
  'abs', 'log', 'exp', 'sqrt', 'sign', 'tanh', 'clip', 'rsi', 'atr', 'rv',
  'if', 'sym',
]);

export const SCRIPT_VARIABLES = new Set([
  'open', 'high', 'low', 'close', 'volume', 'ret', 'vwap', 'amihud', 'spread',
  'rv21', 'ewma', 'garch', 'harrv', 'regime', 'dd',
  'bm', 'bm_ret', 'res', 'beta',
]);

const FORBIDDEN_IDENTS = new Set([
  '__proto__', 'constructor', 'prototype', 'window', 'document', 'globalthis',
  'global', 'process', 'require', 'import', 'eval', 'function', 'fetch',
  'settimeout', 'setinterval', 'module', 'exports',
]);

class ScriptError extends Error {
  diag: ScriptDiagnostic;
  constructor(diag: ScriptDiagnostic) {
    super(diag.message);
    this.name = 'ScriptError';
    this.diag = diag;
  }
}

function makeDiag(message: string, line: number, column: number, token: string, start: number, end: number): ScriptDiagnostic {
  return { message, line, column, token, start, end };
}

/**
 * Pure TypeScript lexer for Meridian formula language. Zero eval or dynamic code execution.
 */
export function tokenizeFormula(input: string): { ok: true; tokens: ScriptToken[] } | { ok: false; error: ScriptDiagnostic } {
  const tokens: ScriptToken[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = input.length;

  const advance = (count = 1) => {
    for (let k = 0; k < count; k++) {
      if (input[i] === '\n') {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  while (i < n) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Comments: # to end of line
    if (ch === '#') {
      while (i < n && input[i] !== '\n') advance();
      continue;
    }

    const start = i;
    const startLine = line;
    const startCol = col;

    // String literals "..." or '...'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      advance();
      let strVal = '';
      let closed = false;
      while (i < n) {
        if (input[i] === '\\' && i + 1 < n) {
          advance();
          strVal += input[i];
          advance();
          continue;
        }
        if (input[i] === quote) {
          advance();
          closed = true;
          break;
        }
        if (input[i] === '\n') break;
        strVal += input[i];
        advance();
      }
      if (!closed) {
        return {
          ok: false,
          error: makeDiag('Unterminated string literal.', startLine, startCol, quote, start, i),
        };
      }
      tokens.push({ kind: 'string', value: strVal, line: startLine, column: startCol, start, end: i });
      continue;
    }

    // Numbers: integer, float, scientific notation
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && input[i + 1] >= '0' && input[i + 1] <= '9')) {
      let seenDot = false;
      while (i < n && ((input[i] >= '0' && input[i] <= '9') || (input[i] === '.' && !seenDot))) {
        if (input[i] === '.') seenDot = true;
        advance();
      }
      if (i < n && (input[i] === 'e' || input[i] === 'E')) {
        const expStart = i;
        advance();
        if (i < n && (input[i] === '+' || input[i] === '-')) advance();
        let digits = 0;
        while (i < n && input[i] >= '0' && input[i] <= '9') {
          digits += 1;
          advance();
        }
        if (digits === 0) {
          return {
            ok: false,
            error: makeDiag('Malformed scientific notation exponent.', startLine, startCol, input.slice(start, i), start, Math.max(i, expStart + 1)),
          };
        }
      }
      const rawNum = input.slice(start, i);
      tokens.push({ kind: 'number', value: rawNum, line: startLine, column: startCol, start, end: i });
      continue;
    }

    // Identifiers and keywords
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      while (
        i < n &&
        ((input[i] >= 'a' && input[i] <= 'z') ||
          (input[i] >= 'A' && input[i] <= 'Z') ||
          (input[i] >= '0' && input[i] <= '9') ||
          input[i] === '_')
      ) {
        advance();
      }
      const word = input.slice(start, i);
      if (FORBIDDEN_IDENTS.has(word.toLowerCase())) {
        return {
          ok: false,
          error: makeDiag(`Forbidden identifier "${word}" in sandboxed formula.`, startLine, startCol, word, start, i),
        };
      }
      tokens.push({ kind: 'ident', value: word, line: startLine, column: startCol, start, end: i });
      continue;
    }

    // Two-character operators
    const two = input.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '==' || two === '!=') {
      advance(2);
      tokens.push({ kind: 'op', value: two, line: startLine, column: startCol, start, end: i });
      continue;
    }

    // Single-character operators and punctuation
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '>' || ch === '<') {
      advance();
      tokens.push({ kind: 'op', value: ch, line: startLine, column: startCol, start, end: i });
      continue;
    }
    if (ch === '(') {
      advance();
      tokens.push({ kind: 'lparen', value: '(', line: startLine, column: startCol, start, end: i });
      continue;
    }
    if (ch === ')') {
      advance();
      tokens.push({ kind: 'rparen', value: ')', line: startLine, column: startCol, start, end: i });
      continue;
    }
    if (ch === ',') {
      advance();
      tokens.push({ kind: 'comma', value: ',', line: startLine, column: startCol, start, end: i });
      continue;
    }

    return {
      ok: false,
      error: makeDiag(`Unexpected character "${ch}".`, startLine, startCol, ch, start, start + 1),
    };
  }

  tokens.push({ kind: 'eof', value: '', line, column: col, start: n, end: n });
  return { ok: true, tokens };
}

/**
 * Lightweight tokenizer for syntax highlighting without regex injection or eval.
 */
export function tokenizeForHighlight(input: string): HighlightSpan[] {
  const spans: HighlightSpan[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      const s = i;
      while (i < n && (input[i] === ' ' || input[i] === '\t' || input[i] === '\r' || input[i] === '\n')) i++;
      spans.push({ text: input.slice(s, i), kind: 'plain', start: s, end: i });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const s = i;
      const q = ch;
      i++;
      while (i < n && input[i] !== q && input[i] !== '\n') {
        if (input[i] === '\\' && i + 1 < n) i++;
        i++;
      }
      if (i < n && input[i] === q) i++;
      spans.push({ text: input.slice(s, i), kind: 'string', start: s, end: i });
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && input[i + 1] >= '0' && input[i + 1] <= '9')) {
      const s = i;
      while (i < n && ((input[i] >= '0' && input[i] <= '9') || input[i] === '.')) i++;
      if (i < n && (input[i] === 'e' || input[i] === 'E')) {
        i++;
        if (i < n && (input[i] === '+' || input[i] === '-')) i++;
        while (i < n && input[i] >= '0' && input[i] <= '9') i++;
      }
      spans.push({ text: input.slice(s, i), kind: 'number', start: s, end: i });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const s = i;
      while (
        i < n &&
        ((input[i] >= 'a' && input[i] <= 'z') ||
          (input[i] >= 'A' && input[i] <= 'Z') ||
          (input[i] >= '0' && input[i] <= '9') ||
          input[i] === '_')
      ) i++;
      const word = input.slice(s, i);
      const low = word.toLowerCase();
      let kind: HighlightKind = 'ident';
      if (SCRIPT_KEYWORDS.has(low)) kind = 'keyword';
      else if (SCRIPT_FUNCTIONS.has(low)) kind = 'func';
      spans.push({ text: word, kind, start: s, end: i });
      continue;
    }
    if ('+-*/^><=!'.includes(ch)) {
      const s = i;
      const two = input.slice(i, i + 2);
      if (two === '>=' || two === '<=' || two === '==' || two === '!=') i += 2;
      else i += 1;
      spans.push({ text: input.slice(s, i), kind: 'op', start: s, end: i });
      continue;
    }
    if ('(),'.includes(ch)) {
      spans.push({ text: ch, kind: 'punct', start: i, end: i + 1 });
      i += 1;
      continue;
    }
    spans.push({ text: ch, kind: 'plain', start: i, end: i + 1 });
    i += 1;
  }
  return spans;
}

const FUNC_ARITY: Record<string, [number, number]> = {
  sma: [2, 2],
  ema: [2, 2],
  std: [2, 2],
  zscore: [2, 2],
  min: [2, 2],
  max: [2, 2],
  rank: [2, 2],
  corr: [3, 3],
  beta_roll: [3, 3],
  skew: [2, 2],
  kurt: [2, 2],
  lag: [2, 2],
  diff: [2, 2],
  pct: [2, 2],
  logret: [2, 2],
  cumsum: [1, 1],
  cumprod: [1, 1],
  abs: [1, 1],
  log: [1, 1],
  exp: [1, 1],
  sqrt: [1, 1],
  sign: [1, 1],
  tanh: [1, 1],
  clip: [3, 3],
  rsi: [2, 2],
  atr: [1, 1],
  rv: [2, 2],
  if: [3, 3],
  sym: [1, 1],
};

function requireStaticWindowArg(node: AstNode, fnName: string, allowZero = false): void {
  if (node.type !== 'number' || !Number.isInteger(node.value) || (allowZero ? node.value < 0 : node.value < 1)) {
    throw new ScriptError(
      makeDiag(
        `${fnName}() expects ${allowZero ? 'a non-negative' : 'a positive'} integer window/lag literal.`,
        node.line,
        node.column,
        String(node.type === 'number' ? node.value : node.type),
        node.start,
        node.end,
      ),
    );
  }
}

/**
 * Recursive-descent parser building a typed AST with node count guard.
 */
export function parseFormula(
  source: string,
  options?: { allowedIdentifiers?: Set<string>; scalarMode?: boolean },
): ParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: makeDiag('Formula cannot be empty.', 1, 1, '', 0, 0),
    };
  }

  const lex = tokenizeFormula(source);
  if (!lex.ok) return lex;
  const tokens = lex.tokens;
  let pos = 0;
  let nodeCount = 0;

  const peek = () => tokens[pos] ?? tokens[tokens.length - 1];
  const consume = () => {
    const tk = peek();
    if (pos < tokens.length - 1) pos += 1;
    return tk;
  };
  const bump = () => {
    nodeCount += 1;
    if (nodeCount > MAX_AST_NODES) {
      const tk = peek();
      throw new ScriptError(
        makeDiag(`Formula exceeded maximum AST node limit (${MAX_AST_NODES}).`, tk.line, tk.column, tk.value, tk.start, tk.end),
      );
    }
  };

  function parseOr(): AstNode {
    let left = parseAnd();
    while (peek().kind === 'ident' && peek().value.toLowerCase() === 'or') {
      consume();
      const right = parseAnd();
      bump();
      left = { type: 'binary', op: 'or', left, right, start: left.start, end: right.end, line: left.line, column: left.column };
    }
    return left;
  }

  function parseAnd(): AstNode {
    let left = parseNot();
    while (peek().kind === 'ident' && peek().value.toLowerCase() === 'and') {
      consume();
      const right = parseNot();
      bump();
      left = { type: 'binary', op: 'and', left, right, start: left.start, end: right.end, line: left.line, column: left.column };
    }
    return left;
  }

  function parseNot(): AstNode {
    if (peek().kind === 'ident' && peek().value.toLowerCase() === 'not') {
      const tk = consume();
      const arg = parseNot();
      bump();
      return { type: 'unary', op: 'not', arg, start: tk.start, end: arg.end, line: tk.line, column: tk.column };
    }
    return parseComparison();
  }

  function parseComparison(): AstNode {
    let left = parseAdditive();
    while (
      peek().kind === 'op' &&
      (peek().value === '>' || peek().value === '<' || peek().value === '>=' || peek().value === '<=' || peek().value === '==' || peek().value === '!=')
    ) {
      const tk = consume();
      const right = parseAdditive();
      bump();
      left = {
        type: 'binary',
        op: tk.value as '>' | '<' | '>=' | '<=' | '==' | '!=',
        left,
        right,
        start: left.start,
        end: right.end,
        line: left.line,
        column: left.column,
      };
    }
    return left;
  }

  function parseAdditive(): AstNode {
    let left = parseMultiplicative();
    while (peek().kind === 'op' && (peek().value === '+' || peek().value === '-')) {
      const tk = consume();
      const right = parseMultiplicative();
      bump();
      left = {
        type: 'binary',
        op: tk.value as '+' | '-',
        left,
        right,
        start: left.start,
        end: right.end,
        line: left.line,
        column: left.column,
      };
    }
    return left;
  }

  function parseMultiplicative(): AstNode {
    let left = parseUnary();
    while (peek().kind === 'op' && (peek().value === '*' || peek().value === '/')) {
      const tk = consume();
      const right = parseUnary();
      bump();
      left = {
        type: 'binary',
        op: tk.value as '*' | '/',
        left,
        right,
        start: left.start,
        end: right.end,
        line: left.line,
        column: left.column,
      };
    }
    return left;
  }

  function parseUnary(): AstNode {
    if (peek().kind === 'op' && peek().value === '-') {
      const tk = consume();
      const arg = parseUnary();
      bump();
      return { type: 'unary', op: '-', arg, start: tk.start, end: arg.end, line: tk.line, column: tk.column };
    }
    if (peek().kind === 'op' && peek().value === '+') {
      consume();
      return parseUnary();
    }
    return parsePower();
  }

  // Right-associative exponentiation: 2 ^ 3 ^ 2 == 2 ^ (3 ^ 2)
  function parsePower(): AstNode {
    const base = parsePrimary();
    if (peek().kind === 'op' && peek().value === '^') {
      consume();
      const exponent = parseUnary();
      bump();
      return { type: 'binary', op: '^', left: base, right: exponent, start: base.start, end: exponent.end, line: base.line, column: base.column };
    }
    return base;
  }

  function parsePrimary(): AstNode {
    const tk = peek();
    if (tk.kind === 'number') {
      consume();
      const val = Number(tk.value);
      if (!Number.isFinite(val)) {
        throw new ScriptError(makeDiag(`Invalid numeric literal "${tk.value}".`, tk.line, tk.column, tk.value, tk.start, tk.end));
      }
      bump();
      return { type: 'number', value: val, start: tk.start, end: tk.end, line: tk.line, column: tk.column };
    }

    if (tk.kind === 'string') {
      consume();
      bump();
      return { type: 'string', value: tk.value, start: tk.start, end: tk.end, line: tk.line, column: tk.column };
    }

    if (tk.kind === 'lparen') {
      consume();
      const expr = parseOr();
      const close = peek();
      if (close.kind !== 'rparen') {
        throw new ScriptError(makeDiag('Expected closing parenthesis ")".', close.line, close.column, close.value || 'EOF', close.start, close.end));
      }
      consume();
      return expr;
    }

    if (tk.kind === 'ident') {
      consume();
      const low = tk.value.toLowerCase();

      // Function call
      if (peek().kind === 'lparen') {
        consume();
        const args: AstNode[] = [];
        if (peek().kind !== 'rparen') {
          args.push(parseOr());
          while (peek().kind === 'comma') {
            consume();
            if (peek().kind === 'rparen') {
              const bad = peek();
              throw new ScriptError(makeDiag('Unexpected trailing comma in function call.', bad.line, bad.column, bad.value, bad.start, bad.end));
            }
            args.push(parseOr());
          }
        }
        const close = peek();
        if (close.kind !== 'rparen') {
          throw new ScriptError(makeDiag(`Expected ")" after arguments to ${tk.value}().`, close.line, close.column, close.value || 'EOF', close.start, close.end));
        }
        consume();

        const arity = FUNC_ARITY[low];
        if (!arity) {
          throw new ScriptError(makeDiag(`Unknown function "${tk.value}()".`, tk.line, tk.column, tk.value, tk.start, tk.end));
        }
        if (args.length < arity[0] || args.length > arity[1]) {
          throw new ScriptError(
            makeDiag(
              `${low}() expects ${arity[0] === arity[1] ? arity[0] : `${arity[0]}-${arity[1]}`} argument(s), got ${args.length}.`,
              tk.line,
              tk.column,
              tk.value,
              tk.start,
              close.end,
            ),
          );
        }

        if (low === 'sym') {
          if (args[0].type !== 'string' || !args[0].value.trim()) {
            throw new ScriptError(makeDiag('sym() expects a non-empty ticker string literal, e.g. sym("^GSPC").', args[0].line, args[0].column, '', args[0].start, args[0].end));
          }
        } else if (!options?.scalarMode) {
          if (['sma', 'ema', 'std', 'zscore', 'min', 'max', 'rank', 'skew', 'kurt', 'rsi', 'rv'].includes(low)) {
            requireStaticWindowArg(args[1], low, false);
          } else if (['lag', 'diff', 'pct', 'logret'].includes(low)) {
            requireStaticWindowArg(args[1], low, true);
          } else if (['corr', 'beta_roll'].includes(low)) {
            requireStaticWindowArg(args[2], low, false);
          } else if (low === 'atr') {
            requireStaticWindowArg(args[0], low, false);
          }
        }

        bump();
        return { type: 'call', name: low, args, start: tk.start, end: close.end, line: tk.line, column: tk.column };
      }

      // Identifier validation
      if (low === 'and' || low === 'or' || low === 'not') {
        throw new ScriptError(makeDiag(`Unexpected operator keyword "${tk.value}".`, tk.line, tk.column, tk.value, tk.start, tk.end));
      }
      if (low === 'true' || low === 'false') {
        bump();
        return { type: 'number', value: low === 'true' ? 1 : 0, start: tk.start, end: tk.end, line: tk.line, column: tk.column };
      }
      if (options?.allowedIdentifiers) {
        if (!options.allowedIdentifiers.has(tk.value) && !options.allowedIdentifiers.has(low)) {
          throw new ScriptError(makeDiag(`Unknown identifier "${tk.value}".`, tk.line, tk.column, tk.value, tk.start, tk.end));
        }
      } else if (!options?.scalarMode && !SCRIPT_VARIABLES.has(low)) {
        throw new ScriptError(makeDiag(`Unknown series identifier "${tk.value}".`, tk.line, tk.column, tk.value, tk.start, tk.end));
      }

      bump();
      return { type: 'ident', name: options?.scalarMode ? tk.value : low, start: tk.start, end: tk.end, line: tk.line, column: tk.column };
    }

    throw new ScriptError(
      makeDiag(
        tk.kind === 'eof' ? 'Unexpected end of formula.' : `Unexpected token "${tk.value}".`,
        tk.line,
        tk.column,
        tk.value || 'EOF',
        tk.start,
        tk.end,
      ),
    );
  }

  try {
    const ast = parseOr();
    const trailing = peek();
    if (trailing.kind !== 'eof') {
      throw new ScriptError(
        makeDiag(`Unexpected trailing token "${trailing.value}".`, trailing.line, trailing.column, trailing.value, trailing.start, trailing.end),
      );
    }
    const externalSymbols = extractExternalSymbolsFromAst(ast);
    return { ok: true, ast, nodeCount, externalSymbols };
  } catch (err) {
    if (err instanceof ScriptError) return { ok: false, error: err.diag };
    return {
      ok: false,
      error: makeDiag(err instanceof Error ? err.message : 'Failed to parse formula.', 1, 1, '', 0, source.length),
    };
  }
}

function extractExternalSymbolsFromAst(ast: AstNode): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const walk = (node: AstNode) => {
    if (node.type === 'call') {
      if (node.name === 'sym' && node.args[0]?.type === 'string') {
        const clean = node.args[0].value.trim().toUpperCase();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          out.push(clean);
        }
      }
      for (const a of node.args) walk(a);
    } else if (node.type === 'binary') {
      walk(node.left);
      walk(node.right);
    } else if (node.type === 'unary') {
      walk(node.arg);
    }
  };
  walk(ast);
  return out;
}

/**
 * Extracts deduplicated uppercase external ticker symbols referenced via sym("TICKER").
 */
export function extractExternalSymbols(astOrSource: AstNode | string): string[] {
  if (typeof astOrSource === 'string') {
    const parsed = parseFormula(astOrSource);
    if (!parsed.ok) return [];
    return parsed.externalSymbols;
  }
  return extractExternalSymbolsFromAst(astOrSource);
}

// =========================================================================
// Pure Vectorized Series Helpers (NaN-safe, zero exceptions)
// =========================================================================

function toCleanFloatArr(arr: (number | null | undefined)[] | undefined, len: number): number[] {
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    const v = arr?.[i];
    out[i] = typeof v === 'number' && Number.isFinite(v) ? v : NaN;
  }
  return out;
}

function rollSma(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 1 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let sum = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      const v = x[j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      sum += v;
    }
    if (valid) out[i] = sum / w;
  }
  return out;
}

function rollEma(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 1 || n === 0) return out;
  const alpha = 2 / (w + 1);
  let prev = NaN;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) {
      out[i] = NaN;
      continue;
    }
    if (!Number.isFinite(prev)) {
      prev = v;
    } else {
      prev = alpha * v + (1 - alpha) * prev;
    }
    out[i] = i >= w - 1 ? prev : NaN;
  }
  return out;
}

function rollStd(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 2 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let sum = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      const v = x[j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      sum += v;
    }
    if (!valid) continue;
    const mu = sum / w;
    let ss = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const d = x[j] - mu;
      ss += d * d;
    }
    out[i] = Math.sqrt(Math.max(0, ss / (w - 1)));
  }
  return out;
}

function rollZscore(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 2 || n < w) return out;
  const mu = rollSma(x, w);
  const sd = rollStd(x, w);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(mu[i]) && Number.isFinite(sd[i]) && sd[i] > 1e-12) {
      out[i] = (x[i] - mu[i]) / sd[i];
    }
  }
  return out;
}

function rollMin(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 1 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let mn = Infinity;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) {
        valid = false;
        break;
      }
      if (x[j] < mn) mn = x[j];
    }
    if (valid) out[i] = mn;
  }
  return out;
}

function rollMax(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 1 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let mx = -Infinity;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) {
        valid = false;
        break;
      }
      if (x[j] > mx) mx = x[j];
    }
    if (valid) out[i] = mx;
  }
  return out;
}

function rollRank(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 2 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    const cur = x[i];
    if (!Number.isFinite(cur)) continue;
    let less = 0;
    let equal = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) {
        valid = false;
        break;
      }
      if (x[j] < cur) less += 1;
      else if (x[j] === cur) equal += 1;
    }
    if (valid) {
      out[i] = (less + 0.5 * (equal - 1)) / (w - 1);
    }
  }
  return out;
}

function rollCorr(x: number[], y: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 2 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let sx = 0;
    let sy = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j]) || !Number.isFinite(y[j])) {
        valid = false;
        break;
      }
      sx += x[j];
      sy += y[j];
    }
    if (!valid) continue;
    const mx = sx / w;
    const my = sy / w;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const dx = x[j] - mx;
      const dy = y[j] - my;
      sxy += dx * dy;
      sxx += dx * dx;
      syy += dy * dy;
    }
    const denom = Math.sqrt(sxx * syy);
    if (denom > 1e-12) out[i] = Math.max(-1, Math.min(1, sxy / denom));
  }
  return out;
}

function rollBeta(x: number[], y: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 2 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let sx = 0;
    let sy = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j]) || !Number.isFinite(y[j])) {
        valid = false;
        break;
      }
      sx += x[j];
      sy += y[j];
    }
    if (!valid) continue;
    const mx = sx / w;
    const my = sy / w;
    let sxy = 0;
    let syy = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const dx = x[j] - mx;
      const dy = y[j] - my;
      sxy += dx * dy;
      syy += dy * dy;
    }
    if (syy > 1e-12) out[i] = sxy / syy;
  }
  return out;
}

function rollSkew(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 3 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let s = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) { valid = false; break; }
      s += x[j];
    }
    if (!valid) continue;
    const m = s / w;
    let m2 = 0;
    let m3 = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const d = x[j] - m;
      const d2 = d * d;
      m2 += d2;
      m3 += d2 * d;
    }
    m2 /= w;
    m3 /= w;
    if (m2 > 1e-14) out[i] = m3 / Math.pow(m2, 1.5);
  }
  return out;
}

function rollKurt(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 4 || n < w) return out;
  for (let i = w - 1; i < n; i++) {
    let s = 0;
    let valid = true;
    for (let j = i - w + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) { valid = false; break; }
      s += x[j];
    }
    if (!valid) continue;
    const m = s / w;
    let m2 = 0;
    let m4 = 0;
    for (let j = i - w + 1; j <= i; j++) {
      const d = x[j] - m;
      const d2 = d * d;
      m2 += d2;
      m4 += d2 * d2;
    }
    m2 /= w;
    m4 /= w;
    if (m2 > 1e-14) out[i] = m4 / (m2 * m2) - 3;
  }
  return out;
}

function lagSeries(x: number[], k: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = k; i < n; i++) out[i] = x[i - k];
  return out;
}

function rsiSeries(x: number[], w: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (w < 1 || n <= w) return out;
  let avgGain = 0;
  let avgLoss = 0;
  let ok = true;
  for (let i = 1; i <= w; i++) {
    const chg = x[i] - x[i - 1];
    if (!Number.isFinite(chg)) { ok = false; break; }
    if (chg > 0) avgGain += chg;
    else avgLoss -= chg;
  }
  if (!ok) return out;
  avgGain /= w;
  avgLoss /= w;
  out[w] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = w + 1; i < n; i++) {
    const chg = x[i] - x[i - 1];
    if (!Number.isFinite(chg)) {
      out[i] = NaN;
      continue;
    }
    const g = chg > 0 ? chg : 0;
    const l = chg < 0 ? -chg : 0;
    avgGain = (avgGain * (w - 1) + g) / w;
    avgLoss = (avgLoss * (w - 1) + l) / w;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function atrSeries(high: number[], low: number[], close: number[], w: number): number[] {
  const n = close.length;
  const tr = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const h = high[i];
    const l = low[i];
    if (!Number.isFinite(h) || !Number.isFinite(l)) continue;
    if (i === 0 || !Number.isFinite(close[i - 1])) tr[i] = Math.max(0, h - l);
    else {
      const pc = close[i - 1];
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
  }
  return rollSma(tr, w);
}

function rvSeries(x: number[], w: number): number[] {
  const n = x.length;
  const rets = new Array<number>(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    if (x[i] > 0 && x[i - 1] > 0 && Number.isFinite(x[i]) && Number.isFinite(x[i - 1])) {
      rets[i] = Math.log(x[i] / x[i - 1]);
    }
  }
  const sd = rollStd(rets, w);
  return sd.map((v) => (Number.isFinite(v) ? v * Math.sqrt(252) : NaN));
}

function evalVectorNode(
  node: AstNode,
  bindings: SeriesBindings,
  stepsRef: { count: number },
): number[] {
  stepsRef.count += 1;
  if (stepsRef.count > MAX_EXEC_STEPS) {
    throw new ScriptError(makeDiag(`Execution step limit (${MAX_EXEC_STEPS}) exceeded.`, node.line, node.column, '', node.start, node.end));
  }

  const n = bindings.length;
  if (node.type === 'number') {
    return new Array<number>(n).fill(node.value);
  }
  if (node.type === 'string') {
    return new Array<number>(n).fill(NaN);
  }
  if (node.type === 'ident') {
    return toCleanFloatArr(bindings.vars[node.name], n);
  }
  if (node.type === 'unary') {
    const a = evalVectorNode(node.arg, bindings, stepsRef);
    const out = new Array<number>(n);
    if (node.op === '-') {
      for (let i = 0; i < n; i++) out[i] = Number.isFinite(a[i]) ? -a[i] : NaN;
    } else {
      for (let i = 0; i < n; i++) out[i] = Number.isFinite(a[i]) ? (a[i] !== 0 ? 0 : 1) : NaN;
    }
    return out;
  }
  if (node.type === 'binary') {
    const l = evalVectorNode(node.left, bindings, stepsRef);
    const r = evalVectorNode(node.right, bindings, stepsRef);
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const a = l[i];
      const b = r[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        out[i] = NaN;
        continue;
      }
      switch (node.op) {
        case '+': out[i] = a + b; break;
        case '-': out[i] = a - b; break;
        case '*': out[i] = a * b; break;
        case '/': out[i] = b === 0 ? NaN : a / b; break;
        case '^': {
          const val = Math.pow(a, b);
          out[i] = Number.isFinite(val) ? val : NaN;
          break;
        }
        case '>': out[i] = a > b ? 1 : 0; break;
        case '<': out[i] = a < b ? 1 : 0; break;
        case '>=': out[i] = a >= b ? 1 : 0; break;
        case '<=': out[i] = a <= b ? 1 : 0; break;
        case '==': out[i] = Math.abs(a - b) <= 1e-12 ? 1 : 0; break;
        case '!=': out[i] = Math.abs(a - b) > 1e-12 ? 1 : 0; break;
        case 'and': out[i] = a !== 0 && b !== 0 ? 1 : 0; break;
        case 'or': out[i] = a !== 0 || b !== 0 ? 1 : 0; break;
      }
    }
    return out;
  }

  // Function calls
  const fn = node.name;
  if (fn === 'sym') {
    const symName = (node.args[0] as { type: 'string'; value: string }).value.trim().toUpperCase();
    const ext = bindings.externalSeries?.[symName];
    return toCleanFloatArr(ext, n);
  }
  if (fn === 'if') {
    const cond = evalVectorNode(node.args[0], bindings, stepsRef);
    const tArr = evalVectorNode(node.args[1], bindings, stepsRef);
    const fArr = evalVectorNode(node.args[2], bindings, stepsRef);
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(cond[i])) out[i] = NaN;
      else out[i] = cond[i] !== 0 ? tArr[i] : fArr[i];
    }
    return out;
  }
  if (fn === 'atr') {
    const w = (node.args[0] as { type: 'number'; value: number }).value;
    const h = toCleanFloatArr(bindings.high ?? bindings.vars.high, n);
    const l = toCleanFloatArr(bindings.low ?? bindings.vars.low, n);
    const c = toCleanFloatArr(bindings.close ?? bindings.vars.close, n);
    return atrSeries(h, l, c, w);
  }

  const arg0 = evalVectorNode(node.args[0], bindings, stepsRef);

  switch (fn) {
    case 'sma': return rollSma(arg0, (node.args[1] as { value: number }).value);
    case 'ema': return rollEma(arg0, (node.args[1] as { value: number }).value);
    case 'std': return rollStd(arg0, (node.args[1] as { value: number }).value);
    case 'zscore': return rollZscore(arg0, (node.args[1] as { value: number }).value);
    case 'min': return rollMin(arg0, (node.args[1] as { value: number }).value);
    case 'max': return rollMax(arg0, (node.args[1] as { value: number }).value);
    case 'rank': return rollRank(arg0, (node.args[1] as { value: number }).value);
    case 'skew': return rollSkew(arg0, (node.args[1] as { value: number }).value);
    case 'kurt': return rollKurt(arg0, (node.args[1] as { value: number }).value);
    case 'rsi': return rsiSeries(arg0, (node.args[1] as { value: number }).value);
    case 'rv': return rvSeries(arg0, (node.args[1] as { value: number }).value);
    case 'corr': {
      const arg1 = evalVectorNode(node.args[1], bindings, stepsRef);
      return rollCorr(arg0, arg1, (node.args[2] as { value: number }).value);
    }
    case 'beta_roll': {
      const arg1 = evalVectorNode(node.args[1], bindings, stepsRef);
      return rollBeta(arg0, arg1, (node.args[2] as { value: number }).value);
    }
    case 'lag': return lagSeries(arg0, (node.args[1] as { value: number }).value);
    case 'diff': {
      const k = (node.args[1] as { value: number }).value;
      const out = new Array<number>(n).fill(NaN);
      for (let i = k; i < n; i++) {
        if (Number.isFinite(arg0[i]) && Number.isFinite(arg0[i - k])) out[i] = arg0[i] - arg0[i - k];
      }
      return out;
    }
    case 'pct': {
      const k = (node.args[1] as { value: number }).value;
      const out = new Array<number>(n).fill(NaN);
      for (let i = k; i < n; i++) {
        if (Number.isFinite(arg0[i]) && Number.isFinite(arg0[i - k]) && arg0[i - k] !== 0) {
          out[i] = arg0[i] / arg0[i - k] - 1;
        }
      }
      return out;
    }
    case 'logret': {
      const k = (node.args[1] as { value: number }).value;
      const out = new Array<number>(n).fill(NaN);
      for (let i = k; i < n; i++) {
        if (Number.isFinite(arg0[i]) && Number.isFinite(arg0[i - k]) && arg0[i] > 0 && arg0[i - k] > 0) {
          out[i] = Math.log(arg0[i] / arg0[i - k]);
        }
      }
      return out;
    }
    case 'cumsum': {
      const out = new Array<number>(n).fill(NaN);
      let acc = 0;
      let started = false;
      for (let i = 0; i < n; i++) {
        if (Number.isFinite(arg0[i])) {
          acc += arg0[i];
          started = true;
          out[i] = acc;
        } else if (started) {
          out[i] = acc;
        }
      }
      return out;
    }
    case 'cumprod': {
      const out = new Array<number>(n).fill(NaN);
      let acc = 1;
      let started = false;
      for (let i = 0; i < n; i++) {
        if (Number.isFinite(arg0[i])) {
          acc *= arg0[i];
          started = true;
          out[i] = Number.isFinite(acc) ? acc : NaN;
        } else if (started) {
          out[i] = Number.isFinite(acc) ? acc : NaN;
        }
      }
      return out;
    }
    case 'abs': return arg0.map((v) => (Number.isFinite(v) ? Math.abs(v) : NaN));
    case 'log': return arg0.map((v) => (Number.isFinite(v) && v > 0 ? Math.log(v) : NaN));
    case 'exp': return arg0.map((v) => {
      if (!Number.isFinite(v)) return NaN;
      const e = Math.exp(Math.max(-700, Math.min(700, v)));
      return Number.isFinite(e) ? e : NaN;
    });
    case 'sqrt': return arg0.map((v) => (Number.isFinite(v) && v >= 0 ? Math.sqrt(v) : NaN));
    case 'sign': return arg0.map((v) => (Number.isFinite(v) ? (v > 0 ? 1 : v < 0 ? -1 : 0) : NaN));
    case 'tanh': return arg0.map((v) => (Number.isFinite(v) ? Math.tanh(v) : NaN));
    case 'clip': {
      const loArr = evalVectorNode(node.args[1], bindings, stepsRef);
      const hiArr = evalVectorNode(node.args[2], bindings, stepsRef);
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const v = arg0[i];
        const lo = loArr[i];
        const hi = hiArr[i];
        if (!Number.isFinite(v) || !Number.isFinite(lo) || !Number.isFinite(hi)) out[i] = NaN;
        else out[i] = Math.max(lo, Math.min(hi, v));
      }
      return out;
    }
    default:
      throw new ScriptError(makeDiag(`Unsupported function "${fn}".`, node.line, node.column, fn, node.start, node.end));
  }
}

/**
 * Safely parses and evaluates a vectorized formula expression against bound market series.
 */
export function evaluateFormulaSeries(source: string, bindings: SeriesBindings): EvalSeriesResult {
  const parsed = parseFormula(source);
  if (!parsed.ok) return parsed;
  try {
    const stepsRef = { count: 0 };
    const values = evalVectorNode(parsed.ast, bindings, stepsRef);
    return {
      ok: true,
      values,
      externalSymbols: parsed.externalSymbols,
      ast: parsed.ast,
      nodeCount: parsed.nodeCount,
    };
  } catch (err) {
    if (err instanceof ScriptError) return { ok: false, error: err.diag };
    return {
      ok: false,
      error: makeDiag(err instanceof Error ? err.message : 'Evaluation error.', 1, 1, '', 0, source.length),
    };
  }
}

// =========================================================================
// Scalar Evaluation Mode (reused by Cross-Sectional Screener Predicates)
// =========================================================================

function evalScalarNode(
  node: AstNode,
  vars: Record<string, number | boolean | null | undefined>,
  stepsRef: { count: number },
): number {
  stepsRef.count += 1;
  if (stepsRef.count > MAX_EXEC_STEPS) {
    throw new ScriptError(makeDiag(`Execution step limit (${MAX_EXEC_STEPS}) exceeded.`, node.line, node.column, '', node.start, node.end));
  }
  if (node.type === 'number') return node.value;
  if (node.type === 'string') return NaN;
  if (node.type === 'ident') {
    const raw = vars[node.name];
    if (typeof raw === 'boolean') return raw ? 1 : 0;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : NaN;
  }
  if (node.type === 'unary') {
    const a = evalScalarNode(node.arg, vars, stepsRef);
    if (!Number.isFinite(a)) return NaN;
    return node.op === '-' ? -a : a !== 0 ? 0 : 1;
  }
  if (node.type === 'binary') {
    const l = evalScalarNode(node.left, vars, stepsRef);
    const r = evalScalarNode(node.right, vars, stepsRef);
    if (node.op === 'and') return Number.isFinite(l) && Number.isFinite(r) && l !== 0 && r !== 0 ? 1 : 0;
    if (node.op === 'or') return (Number.isFinite(l) && l !== 0) || (Number.isFinite(r) && r !== 0) ? 1 : 0;
    if (!Number.isFinite(l) || !Number.isFinite(r)) return NaN;
    switch (node.op) {
      case '+': return l + r;
      case '-': return l - r;
      case '*': return l * r;
      case '/': return r === 0 ? NaN : l / r;
      case '^': {
        const v = Math.pow(l, r);
        return Number.isFinite(v) ? v : NaN;
      }
      case '>': return l > r ? 1 : 0;
      case '<': return l < r ? 1 : 0;
      case '>=': return l >= r ? 1 : 0;
      case '<=': return l <= r ? 1 : 0;
      case '==': return Math.abs(l - r) <= 1e-12 ? 1 : 0;
      case '!=': return Math.abs(l - r) > 1e-12 ? 1 : 0;
    }
  }
  const fn = node.name;
  if (fn === 'if') {
    const c = evalScalarNode(node.args[0], vars, stepsRef);
    if (!Number.isFinite(c)) return NaN;
    return c !== 0 ? evalScalarNode(node.args[1], vars, stepsRef) : evalScalarNode(node.args[2], vars, stepsRef);
  }
  const a0 = evalScalarNode(node.args[0], vars, stepsRef);
  switch (fn) {
    case 'abs': return Number.isFinite(a0) ? Math.abs(a0) : NaN;
    case 'log': return Number.isFinite(a0) && a0 > 0 ? Math.log(a0) : NaN;
    case 'exp': return Number.isFinite(a0) ? Math.exp(Math.max(-700, Math.min(700, a0))) : NaN;
    case 'sqrt': return Number.isFinite(a0) && a0 >= 0 ? Math.sqrt(a0) : NaN;
    case 'sign': return Number.isFinite(a0) ? (a0 > 0 ? 1 : a0 < 0 ? -1 : 0) : NaN;
    case 'tanh': return Number.isFinite(a0) ? Math.tanh(a0) : NaN;
    case 'min': {
      const a1 = evalScalarNode(node.args[1], vars, stepsRef);
      return Number.isFinite(a0) && Number.isFinite(a1) ? Math.min(a0, a1) : NaN;
    }
    case 'max': {
      const a1 = evalScalarNode(node.args[1], vars, stepsRef);
      return Number.isFinite(a0) && Number.isFinite(a1) ? Math.max(a0, a1) : NaN;
    }
    case 'clip': {
      const lo = evalScalarNode(node.args[1], vars, stepsRef);
      const hi = evalScalarNode(node.args[2], vars, stepsRef);
      return Number.isFinite(a0) && Number.isFinite(lo) && Number.isFinite(hi) ? Math.max(lo, Math.min(hi, a0)) : NaN;
    }
    default:
      throw new ScriptError(makeDiag(`Function "${fn}()" is not supported in scalar predicate mode.`, node.line, node.column, fn, node.start, node.end));
  }
}

export function compileScalarPredicate(
  source: string,
  allowedIdentifiers?: Set<string>,
): { ok: true; evalRow: (vars: Record<string, number | boolean | null | undefined>) => number; ast: AstNode } | { ok: false; error: ScriptDiagnostic } {
  const parsed = parseFormula(source, { allowedIdentifiers, scalarMode: true });
  if (!parsed.ok) return parsed;
  const evalRow = (vars: Record<string, number | boolean | null | undefined>): number => {
    try {
      return evalScalarNode(parsed.ast, vars, { count: 0 });
    } catch {
      return NaN;
    }
  };
  return { ok: true, evalRow, ast: parsed.ast };
}

export function evaluateFormulaScalar(
  source: string,
  vars: Record<string, number | boolean | null | undefined>,
  allowedIdentifiers?: Set<string>,
): EvalScalarResult {
  const compiled = compileScalarPredicate(source, allowedIdentifiers);
  if (!compiled.ok) return compiled;
  return { ok: true, value: compiled.evalRow(vars), ast: compiled.ast };
}
