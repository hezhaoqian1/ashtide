const RAW_TEXT_SKIP_TAGS = new Set([
  'style',
  'textarea',
  'title',
  'iframe',
  'noembed',
  'noframes',
  'xmp',
  'noscript',
]);
const FOREIGN_ROOT_TAGS = new Set(['svg', 'math']);
const SVG_HTML_INTEGRATION_TAGS = new Set(['foreignobject', 'desc', 'title']);
const MATH_TEXT_INTEGRATION_TAGS = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
const MATH_FOREIGN_CHILD_TAGS = new Set(['mglyph', 'malignmark']);
const HTML_VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'image', 'img', 'input', 'keygen', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const HTML_IGNORED_IN_BODY_TAGS = new Set([
  'basefont', 'bgsound', 'body', 'frame', 'frameset', 'head', 'html',
]);
const HTML_IMPLIED_END_TAGS = new Set([
  'dd', 'dt', 'li', 'optgroup', 'option', 'p', 'rb', 'rp', 'rt', 'rtc',
]);
const HTML_TABLE_INTERNAL_TAGS = new Set([
  'caption', 'colgroup', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
]);
const HTML_TABLE_SECTION_TAGS = new Set(['tbody', 'tfoot', 'thead']);
const HTML_TABLE_CELL_TAGS = new Set(['td', 'th']);
const HTML_TABLE_NO_AFE_TEXT_CONTAINERS = new Set([
  'table', 'tbody', 'thead', 'tfoot', 'tr', 'colgroup', 'select', 'option', 'optgroup',
]);
const HTML_SELECT_ALLOWED_START_TAGS = new Set([
  'html', 'option', 'optgroup', 'hr', 'select', 'input', 'keygen', 'textarea', 'script', 'template',
]);
const HTML_SELECT_IN_TABLE_BREAKOUT_TAGS = new Set([
  'caption', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'td', 'th',
]);
const HTML_VOID_AFE_RECONSTRUCT_TAGS = new Set([
  'area', 'br', 'embed', 'image', 'img', 'input', 'keygen', 'wbr',
]);
const HTML_AFE_MARKER_TAGS = new Set([
  'applet', 'caption', 'marquee', 'object', 'td', 'template', 'th',
]);
const HTML_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HTML_FORMATTING_TAGS = new Set([
  'a', 'b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike',
  'strong', 'tt', 'u',
]);
const HTML_P_CLOSING_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'center', 'dd', 'details', 'dialog',
  'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'listing',
  'main', 'menu', 'nav', 'ol', 'p', 'pre', 'search', 'section', 'summary', 'table',
  'ul', 'xmp',
]);
const HTML_SCOPE_BARRIERS = new Set([
  'applet', 'caption', 'html', 'marquee', 'object', 'table', 'td', 'template', 'th',
]);
const HTML_TABLE_SCOPE_BARRIERS = new Set(['html', 'table', 'template']);
const HTML_TABLE_SCOPE_END_TAGS = new Set([
  'caption', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
]);
const HTML_SPECIAL_TAGS = new Set([
  'address', 'applet', 'area', 'article', 'aside', 'base', 'basefont', 'bgsound',
  'blockquote', 'body', 'br', 'button', 'caption', 'center', 'col', 'colgroup',
  'dd', 'details', 'dir', 'div', 'dl', 'dt', 'embed', 'fieldset', 'figcaption',
  'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'iframe', 'img', 'input',
  'keygen', 'li', 'link', 'listing', 'main', 'marquee', 'menu', 'meta', 'nav',
  'noembed', 'noframes', 'noscript', 'object', 'ol', 'p', 'param', 'plaintext',
  'pre', 'script', 'search', 'section', 'select', 'source', 'style', 'summary',
  'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'title',
  'tr', 'track', 'ul', 'wbr', 'xmp',
]);
const FOREIGN_BREAKOUT_TAGS = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt',
  'em', 'embed', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li',
  'listing', 'menu', 'meta', 'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span',
  'strong', 'strike', 'sub', 'sup', 'table', 'tt', 'u', 'ul', 'var',
]);

interface ForeignTextCapture {
  readonly kind: 'script' | 'style';
  readonly openTag: ParsedHtmlOpenTag;
  readonly parts: string[];
}

interface HtmlRunCounter {
  count: number;
}

interface OpenElement {
  readonly ns: 'html' | 'svg' | 'math';
  readonly tag: string;
  readonly key: string;
  readonly isIntegrationPoint: boolean;
  readonly isSpecial: boolean;
  readonly isDefaultScopeBarrier: boolean;
  readonly isButtonScopeBarrier: boolean;
  readonly isListItemScopeBarrier: boolean;
  readonly isTableScopeBarrier: boolean;
  readonly isListAutoCloseBarrier: boolean;
  readonly isNonTemplateForm: boolean;
  readonly capture?: ForeignTextCapture;
  live: boolean;
  prev: OpenElement | null;
  next: OpenElement | null;
  htmlRun: HtmlRunCounter | null;
  foreignSeg: Map<string, number> | null;
  defaultScopeSeg: Map<string, number>;
  buttonScopeSeg: Map<string, number>;
  listItemScopeSeg: Map<string, number>;
  tableScopeSeg: Map<string, number>;
  specialSeg: Map<string, number>;
  specialSegIdx: number;
  listAutoCloseSeg: Map<string, number>;
}

export interface ParsedHtmlOpenTag {
  readonly tagName: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly endPos: number;
  readonly selfClosing: boolean;
}

export interface HtmlScanVisitor {
  onOpenTag?(
    openTag: ParsedHtmlOpenTag,
    inForeignContent: boolean,
    contextDepth: number,
    inTemplate?: boolean,
  ): void;
  onHtmlRawText?(
    openTag: ParsedHtmlOpenTag,
    bodyStart: number,
    bodyEnd: number,
    closeEnd: number,
    hasCloseTag: boolean,
    contextDepth: number,
    inTemplate?: boolean,
  ): void;
  onHtmlScript?(
    openTag: ParsedHtmlOpenTag,
    bodyStart: number,
    bodyEnd: number,
    closeEnd: number,
    hasCloseTag: boolean,
    contextDepth: number,
    inTemplate?: boolean,
  ): void;
  onForeignScript?(openTag: ParsedHtmlOpenTag, decodedBody: string): void;
  onForeignStyle?(openTag: ParsedHtmlOpenTag, decodedBody: string): void;
}

function decodeNumericCodePoint(digits: string, radix: 10 | 16): string {
  const trimmed = digits.replace(/^0+/, '') || '0';
  // Max valid Unicode code point is 0x10FFFF (6 hex digits / 7 decimal digits)
  if (trimmed.length > (radix === 16 ? 6 : 7)) {
    return '\uFFFD';
  }
  const codePoint = Number.parseInt(trimmed, radix);
  if (
    !Number.isFinite(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return '\uFFFD';
  }
  return String.fromCodePoint(codePoint);
}

// Exhaustive WHATWG HTML5 named character references that decode to ASCII characters (U+0009..U+007E)
const HTML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  Tab: '\t',
  NewLine: '\n',
  excl: '!',
  quot: '"',
  QUOT: '"',
  num: '#',
  dollar: '$',
  percnt: '%',
  amp: '&',
  AMP: '&',
  apos: "'",
  lpar: '(',
  rpar: ')',
  ast: '*',
  midast: '*',
  plus: '+',
  comma: ',',
  period: '.',
  sol: '/',
  colon: ':',
  semi: ';',
  lt: '<',
  LT: '<',
  equals: '=',
  gt: '>',
  GT: '>',
  quest: '?',
  commat: '@',
  lsqb: '[',
  lbrack: '[',
  bsol: '\\',
  rsqb: ']',
  rbrack: ']',
  Hat: '^',
  lowbar: '_',
  UnderBar: '_',
  grave: '`',
  DiacriticalGrave: '`',
  lcub: '{',
  lbrace: '{',
  verbar: '|',
  vert: '|',
  VerticalLine: '|',
  rcub: '}',
  rbrace: '}',
  // Exhaustive non-ASCII WHATWG HTML5 §13.5 named character references sharing legacy no-semicolon
  // prefixes ('lt', 'gt'; none exist for 'LT', 'GT', 'amp', 'AMP', 'quot', 'QUOT') so text-mode
  // decoding never corrupts valid entities like &ltimes; into '<imes;'.
  ltcc: '\u2AA6',
  ltcir: '\u2A79',
  ltdot: '\u22D6',
  lthree: '\u22CB',
  ltimes: '\u22C9',
  ltlarr: '\u2976',
  ltquest: '\u2A7B',
  ltrPar: '\u2996',
  ltri: '\u25C3',
  ltrie: '\u22B4',
  ltrif: '\u25C2',
  gtcc: '\u2AA7',
  gtcir: '\u2A7A',
  gtdot: '\u22D7',
  gtlPar: '\u2995',
  gtquest: '\u2A7C',
  gtrapprox: '\u2A86',
  gtrarr: '\u2978',
  gtrdot: '\u22D7',
  gtreqless: '\u22DB',
  gtreqqless: '\u2A8C',
  gtrless: '\u2277',
  gtrsim: '\u2273',
};

const HTML_LEGACY_NOSEMI_PREFIXES: readonly (readonly [string, string])[] = [
  ['quot', '"'],
  ['QUOT', '"'],
  ['amp', '&'],
  ['AMP', '&'],
  ['lt', '<'],
  ['LT', '<'],
  ['gt', '>'],
  ['GT', '>'],
];

const HTML_ENTITY_REGEX =
  /&(?:#([0-9]+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z]+);|(quot|QUOT|amp|AMP|lt|LT|gt|GT))/g;

export function decodeBasicHtmlEntities(value: string, inAttribute: boolean = false): string {
  return value.replace(
    HTML_ENTITY_REGEX,
    (
      match,
      decDigits: string | undefined,
      hexDigits: string | undefined,
      namedSemi: string | undefined,
      legacyNoSemi: string | undefined,
      offset: number,
    ) => {
      if (decDigits !== undefined) {
        return decodeNumericCodePoint(decDigits, 10);
      }
      if (hexDigits !== undefined) {
        return decodeNumericCodePoint(hexDigits, 16);
      }
      if (namedSemi !== undefined) {
        if (Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, namedSemi)) {
          return HTML_NAMED_ENTITIES[namedSemi]!;
        }
        if (!inAttribute) {
          for (let k = 0; k < HTML_LEGACY_NOSEMI_PREFIXES.length; k += 1) {
            const [prefix, decoded] = HTML_LEGACY_NOSEMI_PREFIXES[k]!;
            if (namedSemi.startsWith(prefix)) {
              return decoded + namedSemi.slice(prefix.length) + ';';
            }
          }
        }
        return match;
      }
      if (legacyNoSemi !== undefined) {
        if (inAttribute) {
          const nextCh = value[offset + match.length];
          if (nextCh !== undefined && /[A-Za-z0-9=]/.test(nextCh)) {
            return match;
          }
        }
        return HTML_NAMED_ENTITIES[legacyNoSemi] ?? match;
      }
      return match;
    },
  );
}

function isForeignBreakoutStartTag(openTag: ParsedHtmlOpenTag): boolean {
  if (FOREIGN_BREAKOUT_TAGS.has(openTag.tagName)) {
    return true;
  }
  if (openTag.tagName === 'font') {
    return (
      openTag.attrs.has('color') ||
      openTag.attrs.has('face') ||
      openTag.attrs.has('size')
    );
  }
  return false;
}

export function isAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

export function stripAsciiWhitespace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isAsciiWhitespace(value[start]!)) {
    start += 1;
  }
  while (end > start && isAsciiWhitespace(value[end - 1]!)) {
    end -= 1;
  }
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

function isAsciiAlpha(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagDelimiter(ch: string): boolean {
  return isAsciiWhitespace(ch) || ch === '/' || ch === '>';
}

function matchesAsciiCiAt(str: string, index: number, lowerAsciiLiteral: string): boolean {
  const litLen = lowerAsciiLiteral.length;
  if (index + litLen > str.length) {
    return false;
  }
  for (let k = 0; k < litLen; k += 1) {
    const c = str.charCodeAt(index + k);
    const lowerC = c >= 65 && c <= 90 ? c + 32 : c;
    if (lowerC !== lowerAsciiLiteral.charCodeAt(k)) {
      return false;
    }
  }
  return true;
}

function isForeignHtmlIntegrationTag(
  parentForeignNamespace: 'svg' | 'math',
  openTag: ParsedHtmlOpenTag,
): boolean {
  if (parentForeignNamespace === 'svg') {
    return SVG_HTML_INTEGRATION_TAGS.has(openTag.tagName);
  }
  if (MATH_TEXT_INTEGRATION_TAGS.has(openTag.tagName)) {
    return true;
  }
  if (openTag.tagName === 'annotation-xml') {
    // WHATWG HTML5 §13.2.6.3: entity-decoded exact ASCII case-insensitive match (no trimming)
    const rawEnc = openTag.attrs.get('encoding');
    if (rawEnc === undefined) {
      return false;
    }
    const lowerEnc = decodeBasicHtmlEntities(rawEnc, true).toLowerCase();
    return lowerEnc === 'text/html' || lowerEnc === 'application/xhtml+xml';
  }
  return false;
}

function isForeignScopeBarrierNode(ns: 'svg' | 'math', tagName: string): boolean {
  if (ns === 'svg') {
    return SVG_HTML_INTEGRATION_TAGS.has(tagName);
  }
  return MATH_TEXT_INTEGRATION_TAGS.has(tagName) || tagName === 'annotation-xml';
}

export function findHtmlCommentEnd(html: string, commentStart: number): number {
  const len = html.length;
  // WHATWG HTML5 §13.2.5.42–49: abrupt closing of empty comment <!--> and <!--->
  if (html.startsWith('<!-->', commentStart)) {
    return commentStart + 5;
  }
  if (html.startsWith('<!--->', commentStart)) {
    return commentStart + 6;
  }
  let idx = commentStart + 4;
  while (idx < len) {
    const dashes = html.indexOf('--', idx);
    if (dashes < 0) {
      return len;
    }
    const next = html[dashes + 2];
    if (next === '>') {
      return dashes + 3;
    }
    if (next === '!' && html[dashes + 3] === '>') {
      return dashes + 4;
    }
    idx = dashes + 1;
  }
  return len;
}

/**
 * Implements WHATWG HTML5 §13.2.5.32–40 attribute scanning for both start and end tags:
 * only enters quoted-value mode immediately after `=` (with optional ASCII whitespace),
 * treats leading `=` / `"` / `'` in before-attribute-name state as attribute-name characters,
 * and returns `null` if EOF is reached before the closing `>`.
 */
function scanTagAttributes(
  html: string,
  startIndex: number,
  attrs: Map<string, string> | null,
): { readonly endPos: number; readonly selfClosing: boolean } | null {
  const len = html.length;
  let i = startIndex;

  while (i < len) {
    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }
    if (i >= len) {
      return null;
    }
    if (html[i] === '>') {
      return { endPos: i + 1, selfClosing: false };
    }
    if (html[i] === '/' && html[i + 1] === '>') {
      return { endPos: i + 2, selfClosing: true };
    }
    if (html[i] === '/') {
      i += 1;
      continue;
    }

    const attrStart = i;
    i += 1;
    while (
      i < len &&
      !isAsciiWhitespace(html[i]!) &&
      html[i] !== '=' &&
      html[i] !== '>' &&
      html[i] !== '/'
    ) {
      i += 1;
    }
    const attrName = attrs !== null ? html.slice(attrStart, i).toLowerCase() : '';

    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }

    let value = '';
    if (i < len && html[i] === '=') {
      i += 1;
      while (i < len && isAsciiWhitespace(html[i]!)) {
        i += 1;
      }
      if (i >= len) {
        return null;
      }
      if (html[i] === '"' || html[i] === "'") {
        const quote = html[i]!;
        i += 1;
        const valStart = i;
        while (i < len && html[i] !== quote) {
          i += 1;
        }
        if (i >= len) {
          return null;
        }
        if (attrs !== null) {
          value = html.slice(valStart, i);
        }
        i += 1;
      } else if (html[i] === '>') {
        if (attrs !== null && !attrs.has(attrName)) {
          attrs.set(attrName, '');
        }
        return { endPos: i + 1, selfClosing: false };
      } else {
        const valStart = i;
        while (i < len && !isAsciiWhitespace(html[i]!) && html[i] !== '>') {
          i += 1;
        }
        if (attrs !== null) {
          value = html.slice(valStart, i);
        }
      }
    }

    if (attrs !== null && !attrs.has(attrName)) {
      attrs.set(attrName, value);
    }
  }

  return null;
}

function skipTagRemainderToGt(html: string, startIndex: number): number {
  const scanned = scanTagAttributes(html, startIndex, null);
  return scanned !== null ? scanned.endPos : -1;
}

function parseHtmlOpenTag(html: string, start: number): ParsedHtmlOpenTag | null {
  const len = html.length;
  let i = start + 1;
  // HTML5 §13.2.5.6 Tag open state requires ASCII alpha [A-Za-z]
  if (i >= len || !isAsciiAlpha(html[i]!)) {
    return null;
  }
  const nameStart = i;
  // HTML5 §13.2.5.8 Tag name state scans until ASCII whitespace, '/', or '>'
  while (i < len && !isTagDelimiter(html[i]!)) {
    i += 1;
  }
  const tagName = html.slice(nameStart, i).toLowerCase();
  const attrs = new Map<string, string>();
  const scanned = scanTagAttributes(html, i, attrs);
  if (scanned === null) {
    return null;
  }
  return { tagName, attrs, endPos: scanned.endPos, selfClosing: scanned.selfClosing };
}

function parseHtmlCloseTag(
  html: string,
  start: number,
): { readonly tagName: string; readonly endPos: number } | null {
  const len = html.length;
  let i = start + 2;
  if (i >= len || !isAsciiAlpha(html[i]!)) {
    return null;
  }
  const nameStart = i;
  while (i < len && !isTagDelimiter(html[i]!)) {
    i += 1;
  }
  const tagName = html.slice(nameStart, i).toLowerCase();
  const endPos = skipTagRemainderToGt(html, i);
  if (endPos < 0) {
    return null;
  }
  return { tagName, endPos };
}

function findRawTextCloseTag(
  html: string,
  tagName: string,
  bodyStart: number,
): { readonly bodyEnd: number; readonly closeEnd: number } | null {
  const len = html.length;
  const closePrefix = `</${tagName}`;
  const prefixLen = closePrefix.length;
  let i = bodyStart;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      return null;
    }
    if (
      matchesAsciiCiAt(html, lt, closePrefix) &&
      lt + prefixLen < len &&
      isTagDelimiter(html[lt + prefixLen]!)
    ) {
      const closeEnd = skipTagRemainderToGt(html, lt + prefixLen);
      if (closeEnd >= 0) {
        return { bodyEnd: lt, closeEnd };
      }
      return null;
    }
    i = lt + 1;
  }
  return null;
}

/**
 * Implements WHATWG HTML5 §13.2.5.4 / §13.2.5.15–31 script data state machine
 * (`data`, `escaped`, `double-escaped` with dash tracking) so `<!-- <script> ... </script> -->`
 * never splits a script body prematurely.
 */
function findScriptCloseTag(
  html: string,
  bodyStart: number,
): { readonly bodyEnd: number; readonly closeEnd: number } | null {
  const len = html.length;
  let state: 'data' | 'escaped' | 'double-escaped' = 'data';
  let dashCount = 0;
  let i = bodyStart;

  while (i < len) {
    if (state === 'data') {
      if (html.startsWith('<!--', i)) {
        state = 'escaped';
        dashCount = 2;
        i += 4;
        continue;
      }
      if (
        matchesAsciiCiAt(html, i, '</script') &&
        i + 8 < len &&
        isTagDelimiter(html[i + 8]!)
      ) {
        const closeEnd = skipTagRemainderToGt(html, i + 8);
        if (closeEnd >= 0) {
          return { bodyEnd: i, closeEnd };
        }
        return null;
      }
      i += 1;
      continue;
    }

    const ch = html[i]!;
    if (ch === '-') {
      dashCount = dashCount < 2 ? dashCount + 1 : 2;
      i += 1;
      continue;
    }
    if (ch === '>' && dashCount === 2) {
      state = 'data';
      dashCount = 0;
      i += 1;
      continue;
    }
    dashCount = 0;

    if (state === 'escaped') {
      if (
        matchesAsciiCiAt(html, i, '</script') &&
        i + 8 < len &&
        isTagDelimiter(html[i + 8]!)
      ) {
        const closeEnd = skipTagRemainderToGt(html, i + 8);
        if (closeEnd >= 0) {
          return { bodyEnd: i, closeEnd };
        }
        return null;
      }
      if (
        matchesAsciiCiAt(html, i, '<script') &&
        i + 7 < len &&
        isTagDelimiter(html[i + 7]!)
      ) {
        state = 'double-escaped';
        i += 8;
        continue;
      }
      i += 1;
      continue;
    }

    // state === 'double-escaped'
    if (
      matchesAsciiCiAt(html, i, '</script') &&
      i + 8 < len &&
      isTagDelimiter(html[i + 8]!)
    ) {
      state = 'escaped';
      i += 9;
      continue;
    }
    i += 1;
  }

  return null;
}

/**
 * Single-source-of-truth WHATWG HTML5 scanner shared by build-time inline-script
 * minification (`html-minify.ts`) and release HTML portability / identity auditing (`repro.ts`).
 *
 * Honors comments (`<!-->`, `<!--->`, `--!>`), bogus comments (`<?`, `<!`, non-alpha `</`,
 * non-foreign `<![CDATA[`), foreign content (`<svg>`/`<math>` CDATA, self-closing tags,
 * HTML/MathML integration points, `<mglyph>`/`<malignmark>`), `<plaintext>`, RAWTEXT/RCDATA
 * elements, and full HTML5 script-data (`data`/`escaped`/`double-escaped`) closing rules.
 */
export function scanHtmlDocument(html: string, visitor: HtmlScanVisitor): void {
  const len = html.length;
  let i = 0;

  // Unified doubly-linked stack of open elements across BOTH top-level HTML and <svg>/<math>
  // subtrees so top-level HTML end tags (e.g. <div><svg></div>) accurately unwind unclosed
  // foreign elements per WHATWG HTML5 §13.2.6.5, while `foreignDepth` tracks active foreign nesting.
  const openStack: { tail: OpenElement | null } = { tail: null };
  const getTail = (): OpenElement | null => openStack.tail;
  let stackSize = 0;
  let foreignDepth = 0;
  let htmlNodeCount = 0;
  let openTemplateCount = 0;
  let activeFormNode: OpenElement | null = null;

  // O(1) parallel segment stacks implementing WHATWG HTML5 §13.2.4.2 scope boundaries,
  // §13.2.4.3 Active Formatting Elements (AFE), §13.2.6.4.7 Adoption Agency Algorithm,
  // and §13.2.6.5 foreign end-tag unwinding in strictly O(N) total amortized time.
  const defaultScopeSegments: Map<string, number>[] = [new Map()];
  const buttonScopeSegments: Map<string, number>[] = [new Map()];
  const listItemScopeSegments: Map<string, number>[] = [new Map()];
  const tableScopeSegments: Map<string, number>[] = [new Map()];
  const specialSegments: Map<string, number>[] = [new Map()];
  const specialBarrierNodes: (OpenElement | null)[] = [null];
  const listAutoCloseSegments: Map<string, number>[] = [new Map()];
  const foreignSegments: Map<string, number>[] = [new Map()];
  const htmlRunStack: HtmlRunCounter[] = [];
  const afeList: (OpenElement | null)[] = [];

  const pushAfeFormatting = (node: OpenElement): void => {
    let sameTagCount = 0;
    let earliestSameIdx = -1;
    for (let idx = afeList.length - 1; idx >= 0; idx -= 1) {
      const entry = afeList[idx];
      if (entry === null || entry === undefined) {
        break;
      }
      if (entry.tag === node.tag) {
        sameTagCount += 1;
        earliestSameIdx = idx;
      }
    }
    if (sameTagCount >= 3 && earliestSameIdx >= 0) {
      afeList.splice(earliestSameIdx, 1);
    }
    afeList.push(node);
  };

  const removeFromAfe = (node: OpenElement): void => {
    for (let idx = afeList.length - 1; idx >= 0; idx -= 1) {
      const entry = afeList[idx];
      if (entry === null) {
        return;
      }
      if (entry === node) {
        afeList.splice(idx, 1);
        return;
      }
    }
  };

  const isInAfeAfterLastMarker = (node: OpenElement): boolean => {
    for (let idx = afeList.length - 1; idx >= 0; idx -= 1) {
      const entry = afeList[idx];
      if (entry === null) {
        return false;
      }
      if (entry === node) {
        return true;
      }
    }
    return false;
  };

  const findAfeFormattingByTag = (tagName: string): OpenElement | null => {
    for (let idx = afeList.length - 1; idx >= 0; idx -= 1) {
      const entry = afeList[idx];
      if (entry === null || entry === undefined) {
        return null;
      }
      if (entry.tag === tagName) {
        return entry;
      }
    }
    return null;
  };

  const clearAfeToLastMarker = (): void => {
    while (afeList.length > 0) {
      const popped = afeList.pop();
      if (popped === null) {
        break;
      }
    }
  };

  const incrementCount = (map: Map<string, number>, key: string): void => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  const decrementCount = (map: Map<string, number>, key: string): void => {
    const next = (map.get(key) ?? 0) - 1;
    if (next <= 0) {
      map.delete(key);
    } else {
      map.set(key, next);
    }
  };

  const pushElement = (
    ns: 'html' | 'svg' | 'math',
    tag: string,
    isIntegrationPoint: boolean,
    capture?: ForeignTextCapture,
    skipAfePush = false,
  ): OpenElement => {
    const key = `${ns}:${tag}`;
    const isForeignScopeBarrier = ns !== 'html' && isForeignScopeBarrierNode(ns, tag);
    const isDefaultScopeBarrier =
      (ns === 'html' && HTML_SCOPE_BARRIERS.has(tag)) || isForeignScopeBarrier;
    const isButtonScopeBarrier = isDefaultScopeBarrier || (ns === 'html' && tag === 'button');
    const isListItemScopeBarrier =
      isDefaultScopeBarrier || (ns === 'html' && (tag === 'ol' || tag === 'ul'));
    const isTableScopeBarrier = ns === 'html' && HTML_TABLE_SCOPE_BARRIERS.has(tag);
    const isSpecial = (ns === 'html' && HTML_SPECIAL_TAGS.has(tag)) || isForeignScopeBarrier;
    const isListAutoCloseBarrier =
      isSpecial && !(ns === 'html' && (tag === 'address' || tag === 'div' || tag === 'p'));

    if (isDefaultScopeBarrier) {
      defaultScopeSegments.push(new Map());
    }
    const defaultScopeSeg = defaultScopeSegments[defaultScopeSegments.length - 1]!;
    incrementCount(defaultScopeSeg, key);

    if (isButtonScopeBarrier) {
      buttonScopeSegments.push(new Map());
    }
    const buttonScopeSeg = buttonScopeSegments[buttonScopeSegments.length - 1]!;
    incrementCount(buttonScopeSeg, key);

    if (isListItemScopeBarrier) {
      listItemScopeSegments.push(new Map());
    }
    const listItemScopeSeg = listItemScopeSegments[listItemScopeSegments.length - 1]!;
    incrementCount(listItemScopeSeg, key);

    if (isTableScopeBarrier) {
      tableScopeSegments.push(new Map());
    }
    const tableScopeSeg = tableScopeSegments[tableScopeSegments.length - 1]!;
    incrementCount(tableScopeSeg, key);

    if (isSpecial) {
      specialSegments.push(new Map());
    }
    const specialSegIdx = specialSegments.length - 1;
    const specialSeg = specialSegments[specialSegIdx]!;
    incrementCount(specialSeg, key);

    if (isListAutoCloseBarrier) {
      listAutoCloseSegments.push(new Map());
    }
    const listAutoCloseSeg = listAutoCloseSegments[listAutoCloseSegments.length - 1]!;
    incrementCount(listAutoCloseSeg, key);

    let htmlRun: HtmlRunCounter | null = null;
    let foreignSeg: Map<string, number> | null = null;
    let isNonTemplateForm = false;
    if (ns === 'html') {
      htmlNodeCount += 1;
      if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.htmlRun !== null) {
        htmlRun = openStack.tail.htmlRun;
        htmlRun.count += 1;
      } else {
        htmlRun = { count: 1 };
        htmlRunStack.push(htmlRun);
        foreignSegments.push(new Map());
      }
      if (tag === 'template') {
        openTemplateCount += 1;
      } else if (tag === 'form' && openTemplateCount === 0) {
        isNonTemplateForm = true;
      }
    } else {
      foreignDepth += 1;
      foreignSeg = foreignSegments[foreignSegments.length - 1]!;
      incrementCount(foreignSeg, tag);
    }

    const node: OpenElement = {
      ns,
      tag,
      key,
      isIntegrationPoint,
      isSpecial,
      isDefaultScopeBarrier,
      isButtonScopeBarrier,
      isListItemScopeBarrier,
      isTableScopeBarrier,
      isListAutoCloseBarrier,
      isNonTemplateForm,
      capture,
      live: true,
      prev: openStack.tail,
      next: null,
      htmlRun,
      foreignSeg,
      defaultScopeSeg,
      buttonScopeSeg,
      listItemScopeSeg,
      tableScopeSeg,
      specialSeg,
      specialSegIdx,
      listAutoCloseSeg,
    };

    if (isSpecial) {
      specialBarrierNodes.push(node);
    }
    if (openStack.tail !== null) {
      openStack.tail.next = node;
    }
    openStack.tail = node;
    stackSize += 1;

    if (isNonTemplateForm) {
      activeFormNode = node;
    }
    if (!skipAfePush) {
      // WHATWG HTML5 §13.2.4.3: AFE markers are inserted ONLY for HTML_AFE_MARKER_TAGS
      // (never for foreign integration points such as <svg><foreignObject>).
      if (ns === 'html' && HTML_AFE_MARKER_TAGS.has(tag)) {
        afeList.push(null);
      } else if (ns === 'html' && HTML_FORMATTING_TAGS.has(tag)) {
        pushAfeFormatting(node);
      }
    }

    return node;
  };

  // Re-attach an existing OpenElement object onto openStack after temporary unwind, preserving
  // object identity so afeList entries and activeFormNode remain O(1) valid without scanning.
  const repushElement = (node: OpenElement): void => {
    if (node.isDefaultScopeBarrier) {
      defaultScopeSegments.push(new Map());
    }
    node.defaultScopeSeg = defaultScopeSegments[defaultScopeSegments.length - 1]!;
    incrementCount(node.defaultScopeSeg, node.key);

    if (node.isButtonScopeBarrier) {
      buttonScopeSegments.push(new Map());
    }
    node.buttonScopeSeg = buttonScopeSegments[buttonScopeSegments.length - 1]!;
    incrementCount(node.buttonScopeSeg, node.key);

    if (node.isListItemScopeBarrier) {
      listItemScopeSegments.push(new Map());
    }
    node.listItemScopeSeg = listItemScopeSegments[listItemScopeSegments.length - 1]!;
    incrementCount(node.listItemScopeSeg, node.key);

    if (node.isTableScopeBarrier) {
      tableScopeSegments.push(new Map());
    }
    node.tableScopeSeg = tableScopeSegments[tableScopeSegments.length - 1]!;
    incrementCount(node.tableScopeSeg, node.key);

    if (node.isSpecial) {
      specialSegments.push(new Map());
      specialBarrierNodes.push(node);
    }
    node.specialSegIdx = specialSegments.length - 1;
    node.specialSeg = specialSegments[node.specialSegIdx]!;
    incrementCount(node.specialSeg, node.key);

    if (node.isListAutoCloseBarrier) {
      listAutoCloseSegments.push(new Map());
    }
    node.listAutoCloseSeg = listAutoCloseSegments[listAutoCloseSegments.length - 1]!;
    incrementCount(node.listAutoCloseSeg, node.key);

    if (node.ns === 'html') {
      htmlNodeCount += 1;
      if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.htmlRun !== null) {
        node.htmlRun = openStack.tail.htmlRun;
        node.htmlRun.count += 1;
      } else {
        node.htmlRun = { count: 1 };
        htmlRunStack.push(node.htmlRun);
        foreignSegments.push(new Map());
      }
      node.foreignSeg = null;
      if (node.tag === 'template') {
        openTemplateCount += 1;
      }
    } else {
      foreignDepth += 1;
      node.htmlRun = null;
      node.foreignSeg = foreignSegments[foreignSegments.length - 1]!;
      incrementCount(node.foreignSeg, node.tag);
    }

    node.live = true;
    node.prev = openStack.tail;
    node.next = null;
    if (openStack.tail !== null) {
      openStack.tail.next = node;
    }
    openStack.tail = node;
    stackSize += 1;
  };

  const reconstructActiveFormattingElements = (): void => {
    if (afeList.length === 0) {
      return;
    }
    let idx = afeList.length - 1;
    const last = afeList[idx];
    if (last === null || last === undefined || last.live) {
      return;
    }
    while (idx > 0) {
      const prev = afeList[idx - 1];
      if (prev === null || prev === undefined || prev.live) {
        break;
      }
      idx -= 1;
    }
    for (let k = idx; k < afeList.length; k += 1) {
      const old = afeList[k]!;
      const fresh = pushElement('html', old.tag, false, undefined, true);
      afeList[k] = fresh;
    }
  };

  const popTopInternal = (flushCapture: boolean, clearAfeMarkers: boolean): OpenElement | null => {
    const node = openStack.tail;
    if (node === null) {
      return null;
    }
    openStack.tail = node.prev;
    if (openStack.tail !== null) {
      openStack.tail.next = null;
    }
    node.prev = null;
    node.next = null;
    node.live = false;
    stackSize -= 1;

    decrementCount(node.defaultScopeSeg, node.key);
    if (node.isDefaultScopeBarrier && defaultScopeSegments.length > 1) {
      defaultScopeSegments.pop();
    }
    decrementCount(node.buttonScopeSeg, node.key);
    if (node.isButtonScopeBarrier && buttonScopeSegments.length > 1) {
      buttonScopeSegments.pop();
    }
    decrementCount(node.listItemScopeSeg, node.key);
    if (node.isListItemScopeBarrier && listItemScopeSegments.length > 1) {
      listItemScopeSegments.pop();
    }
    decrementCount(node.tableScopeSeg, node.key);
    if (node.isTableScopeBarrier && tableScopeSegments.length > 1) {
      tableScopeSegments.pop();
    }
    decrementCount(node.specialSeg, node.key);
    if (node.isSpecial && specialSegments.length > 1) {
      specialSegments.pop();
      specialBarrierNodes.pop();
    }
    decrementCount(node.listAutoCloseSeg, node.key);
    if (node.isListAutoCloseBarrier && listAutoCloseSegments.length > 1) {
      listAutoCloseSegments.pop();
    }

    if (node.ns === 'html') {
      htmlNodeCount -= 1;
      if (node.htmlRun !== null) {
        node.htmlRun.count -= 1;
        if (node.htmlRun.count === 0) {
          if (htmlRunStack.length > 0 && htmlRunStack[htmlRunStack.length - 1] === node.htmlRun) {
            htmlRunStack.pop();
          }
          if (foreignSegments.length > 1) {
            foreignSegments.pop();
          }
        }
      }
      if (node.tag === 'template') {
        openTemplateCount = Math.max(0, openTemplateCount - 1);
      }
    } else {
      foreignDepth = Math.max(0, foreignDepth - 1);
      if (node.foreignSeg !== null) {
        decrementCount(node.foreignSeg, node.tag);
      }
    }

    if (clearAfeMarkers && node.ns === 'html' && HTML_AFE_MARKER_TAGS.has(node.tag)) {
      clearAfeToLastMarker();
    }

    if (flushCapture && node.capture !== undefined) {
      const body = node.capture.parts.join('');
      if (node.capture.kind === 'script') {
        visitor.onForeignScript?.(node.capture.openTag, body);
      } else {
        visitor.onForeignStyle?.(node.capture.openTag, body);
      }
    }

    return node;
  };

  const popTop = (): OpenElement | null => popTopInternal(true, true);

  // Remove a target node from anywhere in openStack without unwinding open descendants,
  // preserving exact object identity (so afeList & activeFormNode stay O(1) intact) and
  // cleanly merging adjacent foreign segments if target was the sole node in its htmlRun.
  const removeNodeByUnwind = (targetNode: OpenElement): void => {
    if (openStack.tail === targetNode) {
      popTop();
      return;
    }
    const above: OpenElement[] = [];
    while (openStack.tail !== null && openStack.tail !== targetNode) {
      const popped = popTopInternal(false, false);
      if (popped !== null) {
        above.push(popped);
      }
    }
    if (openStack.tail === targetNode) {
      popTopInternal(false, false);
    }
    for (let k = above.length - 1; k >= 0; k -= 1) {
      repushElement(above[k]!);
    }
  };

  // Unlink a non-special, non-formatting HTML node strictly between formattingElement and furthestBlock.
  const removeMiddleHtmlNode = (node: OpenElement): void => {
    node.live = false;
    stackSize -= 1;
    htmlNodeCount -= 1;
    if (node.htmlRun !== null) {
      node.htmlRun.count -= 1;
    }
    decrementCount(node.defaultScopeSeg, node.key);
    decrementCount(node.buttonScopeSeg, node.key);
    decrementCount(node.listItemScopeSeg, node.key);
    decrementCount(node.tableScopeSeg, node.key);
    decrementCount(node.specialSeg, node.key);
    decrementCount(node.listAutoCloseSeg, node.key);

    if (node.prev !== null) {
      node.prev.next = node.next;
    }
    if (node.next !== null) {
      node.next.prev = node.prev;
    } else {
      openStack.tail = node.prev;
    }
    node.prev = null;
    node.next = null;
  };

  // Relocate a formatting HTML node to immediately after `anchor` (same htmlRun & defaultScopeSeg).
  const moveFormattingNodeAfter = (node: OpenElement, anchor: OpenElement): void => {
    if (node.prev !== null) {
      node.prev.next = node.next;
    }
    if (node.next !== null) {
      node.next.prev = node.prev;
    } else {
      openStack.tail = node.prev;
    }

    const after = anchor.next;
    node.prev = anchor;
    node.next = after;
    anchor.next = node;
    if (after !== null) {
      after.prev = node;
    } else {
      openStack.tail = node;
    }

    decrementCount(node.defaultScopeSeg, node.key);
    decrementCount(node.buttonScopeSeg, node.key);
    decrementCount(node.listItemScopeSeg, node.key);
    decrementCount(node.tableScopeSeg, node.key);
    decrementCount(node.specialSeg, node.key);
    decrementCount(node.listAutoCloseSeg, node.key);

    node.defaultScopeSeg = anchor.defaultScopeSeg;
    node.buttonScopeSeg = anchor.buttonScopeSeg;
    node.listItemScopeSeg = anchor.listItemScopeSeg;
    node.tableScopeSeg = anchor.tableScopeSeg;
    node.specialSeg = anchor.specialSeg;
    node.specialSegIdx = anchor.specialSegIdx;
    node.listAutoCloseSeg = anchor.listAutoCloseSeg;

    incrementCount(node.defaultScopeSeg, node.key);
    incrementCount(node.buttonScopeSeg, node.key);
    incrementCount(node.listItemScopeSeg, node.key);
    incrementCount(node.tableScopeSeg, node.key);
    incrementCount(node.specialSeg, node.key);
    incrementCount(node.listAutoCloseSeg, node.key);
  };

  const inDefaultScope = (tag: string): boolean =>
    (defaultScopeSegments[defaultScopeSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const inButtonScope = (tag: string): boolean =>
    (buttonScopeSegments[buttonScopeSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const inListItemScope = (tag: string): boolean =>
    (listItemScopeSegments[listItemScopeSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const inTableScope = (tag: string): boolean =>
    (tableScopeSegments[tableScopeSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const inSpecialTop = (tag: string): boolean =>
    (specialSegments[specialSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const inListAutoCloseScope = (tag: string): boolean =>
    (listAutoCloseSegments[listAutoCloseSegments.length - 1]!.get(`html:${tag}`) ?? 0) > 0;

  const hasHeadingInScope = (): boolean => {
    const topSeg = defaultScopeSegments[defaultScopeSegments.length - 1]!;
    for (const h of HTML_HEADING_TAGS) {
      if ((topSeg.get(`html:${h}`) ?? 0) > 0) {
        return true;
      }
    }
    return false;
  };

  const popUntilHtmlTag = (tag: string): void => {
    while (openStack.tail !== null) {
      const popped = popTop();
      if (popped !== null && popped.ns === 'html' && popped.tag === tag) {
        break;
      }
    }
  };

  const popUntilHtmlTagInSet = (tags: ReadonlySet<string>): void => {
    while (openStack.tail !== null) {
      const popped = popTop();
      if (popped !== null && popped.ns === 'html' && tags.has(popped.tag)) {
        break;
      }
    }
  };

  // Select scope barriers are all elements except <option> and <optgroup> (O(1) bounded check)
  const findOpenSelectInSelectScope = (): OpenElement | null => {
    let cur = openStack.tail;
    while (cur !== null) {
      if (cur.ns === 'html' && cur.tag === 'select') {
        return cur;
      }
      if (cur.ns === 'html' && (cur.tag === 'option' || cur.tag === 'optgroup')) {
        cur = cur.prev;
        continue;
      }
      return null;
    }
    return null;
  };

  // WHATWG HTML5 §13.2.6.4.7 Adoption Agency Algorithm (bounded 8 outer iterations, O(1) furthestBlock)
  const runAdoptionAgency = (tagName: string): void => {
    for (let outer = 0; outer < 8; outer += 1) {
      const formattingNode = findAfeFormattingByTag(tagName);
      if (formattingNode === null) {
        if (inSpecialTop(tagName)) {
          popUntilHtmlTag(tagName);
        }
        return;
      }
      if (!formattingNode.live) {
        removeFromAfe(formattingNode);
        return;
      }
      if (!inDefaultScope(tagName)) {
        return;
      }
      // O(1) lowest Special element strictly above formattingNode
      const furthestBlock =
        formattingNode.specialSegIdx + 1 < specialBarrierNodes.length
          ? specialBarrierNodes[formattingNode.specialSegIdx + 1]!
          : null;
      if (furthestBlock === null) {
        while (openStack.tail !== null) {
          const popped = popTop();
          if (popped === formattingNode) {
            break;
          }
        }
        removeFromAfe(formattingNode);
        return;
      }
      // Per WHATWG §13.2.6.4.7 step 13: formatting elements strictly between formattingNode and
      // furthestBlock remain BEFORE furthestBlock on the open-element stack (while inner-loop > 3
      // formatting elements and non-AFE elements are removed from both AFE and the open stack).
      let innerLoopCounter = 0;
      let lastKeptFormatting: OpenElement | null = null;
      let cur = furthestBlock.prev;
      while (cur !== null && cur !== formattingNode) {
        innerLoopCounter += 1;
        const prevNode = cur.prev;
        const inAfe = cur.ns === 'html' && HTML_FORMATTING_TAGS.has(cur.tag) && isInAfeAfterLastMarker(cur);
        if (innerLoopCounter > 3 && inAfe) {
          removeFromAfe(cur);
          removeMiddleHtmlNode(cur);
        } else if (!inAfe) {
          if (cur.ns === 'html') {
            removeMiddleHtmlNode(cur);
          }
        } else if (lastKeptFormatting === null) {
          lastKeptFormatting = cur;
        }
        cur = prevNode;
      }
      // Step 13.13-13.16: relocate formattingNode to immediately AFTER furthestBlock on the stack
      // and update its position in AFE after the last kept intervening formatting node (if any).
      moveFormattingNodeAfter(formattingNode, furthestBlock);
      if (lastKeptFormatting !== null) {
        removeFromAfe(formattingNode);
        const anchorAfeIdx = afeList.lastIndexOf(lastKeptFormatting);
        if (anchorAfeIdx >= 0) {
          afeList.splice(anchorAfeIdx + 1, 0, formattingNode);
        } else {
          afeList.push(formattingNode);
        }
      }
    }
  };

  // WHATWG HTML5 §13.2.6.4.9/13/14/15: table-context clearing MUST pop foreign nodes too
  // (e.g. svg:foreignObject is NOT a table-scope barrier) until reaching HTML table/section/row/template/html.
  const clearStackBackToTableContext = (): void => {
    while (
      openStack.tail !== null &&
      !(
        openStack.tail.ns === 'html' &&
        (openStack.tail.tag === 'table' ||
          openStack.tail.tag === 'template' ||
          openStack.tail.tag === 'html')
      )
    ) {
      popTop();
    }
  };

  const clearStackBackToTableBodyContext = (): void => {
    while (
      openStack.tail !== null &&
      !(
        openStack.tail.ns === 'html' &&
        (HTML_TABLE_SECTION_TAGS.has(openStack.tail.tag) ||
          openStack.tail.tag === 'template' ||
          openStack.tail.tag === 'html')
      )
    ) {
      popTop();
    }
  };

  const clearStackBackToTableRowContext = (): void => {
    while (
      openStack.tail !== null &&
      !(
        openStack.tail.ns === 'html' &&
        (openStack.tail.tag === 'tr' ||
          openStack.tail.tag === 'template' ||
          openStack.tail.tag === 'html')
      )
    ) {
      popTop();
    }
  };

  const closeHtmlTagInBody = (tagName: string): void => {
    if (htmlNodeCount === 0) {
      return;
    }
    if (tagName === 'template') {
      // WHATWG §13.2.6.4.4/18: </template> matches any open <template> across table/scope barriers
      if (openTemplateCount > 0) {
        popUntilHtmlTag('template');
      }
      return;
    }
    // WHATWG HTML5 §13.2.6.4.16 ("in select") & §13.2.6.4.17 ("in select in table"):
    // restrict end tags while an open <select> is active in select scope.
    if (findOpenSelectInSelectScope() !== null) {
      if (tagName === 'select') {
        popUntilHtmlTag('select');
        return;
      }
      if (tagName === 'option') {
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'option') {
          popTop();
        }
        return;
      }
      if (tagName === 'optgroup') {
        if (
          openStack.tail !== null &&
          openStack.tail.ns === 'html' &&
          openStack.tail.tag === 'option' &&
          openStack.tail.prev !== null &&
          openStack.tail.prev.ns === 'html' &&
          openStack.tail.prev.tag === 'optgroup'
        ) {
          popTop();
        }
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'optgroup') {
          popTop();
        }
        return;
      }
      if (HTML_SELECT_IN_TABLE_BREAKOUT_TAGS.has(tagName) && inTableScope('table')) {
        if (!inTableScope(tagName)) {
          return;
        }
        popUntilHtmlTag('select');
        // Fall through to reprocess the table end tag after closing <select>
      } else {
        return;
      }
    }
    if (tagName === 'form') {
      if (openTemplateCount > 0) {
        if (inDefaultScope('form')) {
          popUntilHtmlTag('form');
        }
        return;
      }
      const formNode = activeFormNode;
      activeFormNode = null;
      if (formNode === null || !formNode.live || !inDefaultScope('form')) {
        return;
      }
      while (
        openStack.tail !== null &&
        openStack.tail.ns === 'html' &&
        HTML_IMPLIED_END_TAGS.has(openStack.tail.tag)
      ) {
        popTop();
      }
      if (formNode.live) {
        removeNodeByUnwind(formNode);
      }
      return;
    }
    if (tagName === 'p') {
      if (inButtonScope('p')) {
        popUntilHtmlTag('p');
      }
      return;
    }
    if (tagName === 'li') {
      if (inListItemScope('li')) {
        popUntilHtmlTag('li');
      }
      return;
    }
    if (HTML_TABLE_SCOPE_END_TAGS.has(tagName)) {
      if (inTableScope(tagName)) {
        popUntilHtmlTag(tagName);
      }
      return;
    }
    if (HTML_HEADING_TAGS.has(tagName)) {
      if (hasHeadingInScope()) {
        popUntilHtmlTagInSet(HTML_HEADING_TAGS);
      }
      return;
    }
    if (HTML_FORMATTING_TAGS.has(tagName)) {
      runAdoptionAgency(tagName);
      return;
    }
    if (HTML_SPECIAL_TAGS.has(tagName)) {
      if (inDefaultScope(tagName)) {
        popUntilHtmlTag(tagName);
      }
      return;
    }
    if (inSpecialTop(tagName)) {
      popUntilHtmlTag(tagName);
    }
  };

  const popForeignToIntegrationOrHtml = (): void => {
    while (
      openStack.tail !== null &&
      openStack.tail.ns !== 'html' &&
      !openStack.tail.isIntegrationPoint
    ) {
      popTop();
    }
  };

  const canReconstructAfeInCurrentHtmlContext = (): boolean => {
    const tail = openStack.tail;
    if (tail === null) {
      return true;
    }
    if (tail.ns !== 'html') {
      return tail.isIntegrationPoint;
    }
    return !HTML_TABLE_NO_AFE_TEXT_CONTAINERS.has(tail.tag);
  };

  while (i < len) {
    const lt = html.indexOf('<', i);
    const textEnd = lt >= 0 ? lt : len;
    if (textEnd > i) {
      if (openStack.tail?.capture !== undefined) {
        openStack.tail.capture.parts.push(decodeBasicHtmlEntities(html.slice(i, textEnd)));
      } else if (
        openStack.tail !== null &&
        openStack.tail.ns === 'html' &&
        openStack.tail.tag === 'colgroup' &&
        stripAsciiWhitespace(html.slice(i, textEnd)).length > 0
      ) {
        // WHATWG HTML5 §13.2.6.4.12 ("in column group"): non-whitespace text closes <colgroup>
        popTop();
      }
      // WHATWG HTML5 §13.2.6.4.7 ("in body"): character tokens reconstruct AFE
      if (afeList.length > 0 && canReconstructAfeInCurrentHtmlContext()) {
        reconstructActiveFormattingElements();
      }
    }
    if (lt < 0) {
      break;
    }

    if (html.startsWith('<!--', lt)) {
      i = findHtmlCommentEnd(html, lt);
      continue;
    }

    const inForeignNamespace = openStack.tail !== null && openStack.tail.ns !== 'html';
    let inForeignContent = inForeignNamespace && !openStack.tail!.isIntegrationPoint;

    // WHATWG HTML5 §13.2.5.42: CDATA section state is active whenever adjusted current node
    // is NOT in the HTML namespace (including SVG/MathML integration points like <foreignObject>).
    if (inForeignNamespace && html.startsWith('<![CDATA[', lt)) {
      const cdataEnd = html.indexOf(']]>', lt + 9);
      const innerEnd = cdataEnd >= 0 ? cdataEnd : len;
      const nextPos = cdataEnd >= 0 ? cdataEnd + 3 : len;
      if (openStack.tail?.capture !== undefined) {
        // CDATA content is literal (no HTML entity decoding)
        openStack.tail.capture.parts.push(html.slice(lt + 9, innerEnd));
      } else if (
        openStack.tail !== null &&
        openStack.tail.isIntegrationPoint &&
        innerEnd > lt + 9 &&
        afeList.length > 0
      ) {
        // WHATWG HTML5 §13.2.5.69: non-empty CDATA in HTML integration points emits text to "in body" -> reconstructs AFE
        reconstructActiveFormattingElements();
      }
      i = nextPos;
      continue;
    }

    const nextCh = html[lt + 1];
    if (nextCh === '!' || nextCh === '?') {
      const gt = html.indexOf('>', lt + 2);
      i = gt >= 0 ? gt + 1 : len;
      continue;
    }

    if (nextCh === '/') {
      if (lt + 2 < len && isAsciiAlpha(html[lt + 2]!)) {
        const closeTag = parseHtmlCloseTag(html, lt);
        if (closeTag === null) {
          break;
        }
        if (openStack.tail !== null) {
          if (openStack.tail.ns === 'html') {
            closeHtmlTagInBody(closeTag.tagName);
          } else if (closeTag.tagName === 'br' || closeTag.tagName === 'p') {
            // WHATWG HTML5 §13.2.6.5: end tags </br> and </p> pop foreign elements ONLY while the
            // current node is NOT an integration point or HTML element (stopping at integration points).
            popForeignToIntegrationOrHtml();
            const afterBreakout = getTail();
            if (closeTag.tagName === 'p' && afterBreakout !== null && afterBreakout.ns === 'html') {
              closeHtmlTagInBody('p');
            }
          } else {
            const topForeignCounts = foreignSegments[foreignSegments.length - 1]!;
            if ((topForeignCounts.get(closeTag.tagName) ?? 0) > 0) {
              while (true) {
                const currentTop = getTail();
                if (currentTop === null || currentTop.ns === 'html') {
                  break;
                }
                const popped = popTop();
                if (popped !== null && popped.tag === closeTag.tagName) {
                  break;
                }
              }
            } else if (htmlNodeCount > 0) {
              // WHATWG §13.2.6.5 "Any other end tag": reached an HTML element -> delegate to HTML mode
              closeHtmlTagInBody(closeTag.tagName);
            }
          }
        }
        i = closeTag.endPos;
      } else {
        const gt = html.indexOf('>', lt + 2);
        i = gt >= 0 ? gt + 1 : len;
      }
      continue;
    }

    if (nextCh === undefined || !isAsciiAlpha(nextCh)) {
      if (openStack.tail?.capture !== undefined) {
        openStack.tail.capture.parts.push('<');
      } else if (afeList.length > 0 && canReconstructAfeInCurrentHtmlContext()) {
        reconstructActiveFormattingElements();
      }
      i = lt + 1;
      continue;
    }

    const openTag = parseHtmlOpenTag(html, lt);
    if (openTag === null) {
      break;
    }

    // Foreign-content breakout start tags unwind enclosing foreign nodes and reprocess in HTML mode
    if (inForeignContent && isForeignBreakoutStartTag(openTag)) {
      popForeignToIntegrationOrHtml();
      inForeignContent = false;
    }

    // WHATWG HTML5 §13.2.6.4.16 ("in select") & §13.2.6.4.17 ("in select in table"):
    // filter disallowed start tags (e.g. <style>, <xmp>, <plaintext>, <svg>, <math>, <meta>)
    // BEFORE visitor dispatch or raw-text/foreign state transitions.
    if (!inForeignContent && findOpenSelectInSelectScope() !== null) {
      if (HTML_SELECT_IN_TABLE_BREAKOUT_TAGS.has(openTag.tagName) && inTableScope('table')) {
        popUntilHtmlTag('select');
      } else if (
        openTag.tagName === 'input' ||
        openTag.tagName === 'textarea' ||
        openTag.tagName === 'keygen'
      ) {
        popUntilHtmlTag('select');
      } else if (openTag.tagName === 'hr') {
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'option') {
          popTop();
        }
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'optgroup') {
          popTop();
        }
        visitor.onOpenTag?.(openTag, inForeignContent, foreignDepth, openTemplateCount > 0);
        i = openTag.endPos;
        continue;
      } else if (openTag.tagName === 'select') {
        visitor.onOpenTag?.(openTag, inForeignContent, foreignDepth, openTemplateCount > 0);
        popUntilHtmlTag('select');
        i = openTag.endPos;
        continue;
      } else if (!HTML_SELECT_ALLOWED_START_TAGS.has(openTag.tagName)) {
        i = openTag.endPos;
        continue;
      }
    }

    const inTemplateNow = openTemplateCount > 0;
    visitor.onOpenTag?.(openTag, inForeignContent, foreignDepth, inTemplateNow);

    if (inForeignContent) {
      if (!openTag.selfClosing && openStack.tail !== null && openStack.tail.ns !== 'html') {
        const ns = openStack.tail.ns;
        if (ns === 'math' && openStack.tail.tag === 'annotation-xml' && openTag.tagName === 'svg') {
          // WHATWG §13.2.6: <svg> directly inside MathML <annotation-xml> enters SVG namespace
          pushElement('svg', 'svg', false);
        } else if (isForeignHtmlIntegrationTag(ns, openTag)) {
          pushElement(ns, openTag.tagName, true);
        } else {
          const capture: ForeignTextCapture | undefined =
            ns === 'svg' && (openTag.tagName === 'script' || openTag.tagName === 'style')
              ? { kind: openTag.tagName, openTag, parts: [] }
              : undefined;
          pushElement(ns, openTag.tagName, false, capture);
        }
      }
      i = openTag.endPos;
      continue;
    }

    if (
      openStack.tail !== null &&
      openStack.tail.isIntegrationPoint &&
      openStack.tail.ns === 'math' &&
      MATH_TEXT_INTEGRATION_TAGS.has(openStack.tail.tag) &&
      MATH_FOREIGN_CHILD_TAGS.has(openTag.tagName)
    ) {
      if (!openTag.selfClosing) {
        pushElement('math', openTag.tagName, false);
      }
      i = openTag.endPos;
      continue;
    }

    // WHATWG HTML5 §13.2.6.4.12 ("in column group"): any start tag other than html/col/template
    // closes <colgroup> before being reprocessed in "in table".
    if (
      openStack.tail !== null &&
      openStack.tail.ns === 'html' &&
      openStack.tail.tag === 'colgroup' &&
      openTag.tagName !== 'html' &&
      openTag.tagName !== 'col' &&
      openTag.tagName !== 'template'
    ) {
      popTop();
    }

    if (FOREIGN_ROOT_TAGS.has(openTag.tagName)) {
      // WHATWG HTML5 §13.2.6.4.7: <svg>/<math> start tags in HTML mode reconstruct AFE before pushing
      if (afeList.length > 0 && canReconstructAfeInCurrentHtmlContext()) {
        reconstructActiveFormattingElements();
      }
      if (!openTag.selfClosing) {
        const ns = openTag.tagName === 'svg' ? 'svg' : 'math';
        pushElement(ns, openTag.tagName, false);
      }
      i = openTag.endPos;
      continue;
    }

    if (openTag.tagName === 'plaintext') {
      break;
    }

    // WHATWG HTML5 §13.2.6.4.7: nested <form> outside <template> is ignored BEFORE closing <p>
    if (openTag.tagName === 'form' && openTemplateCount === 0 && activeFormNode !== null) {
      i = openTag.endPos;
      continue;
    }

    if (HTML_P_CLOSING_TAGS.has(openTag.tagName) && inButtonScope('p')) {
      popUntilHtmlTag('p');
    }

    if (RAW_TEXT_SKIP_TAGS.has(openTag.tagName)) {
      if (openTag.tagName === 'xmp' && afeList.length > 0 && canReconstructAfeInCurrentHtmlContext()) {
        reconstructActiveFormattingElements();
      }
      const closed = findRawTextCloseTag(html, openTag.tagName, openTag.endPos);
      const bodyEnd = closed !== null ? closed.bodyEnd : len;
      const closeEnd = closed !== null ? closed.closeEnd : len;
      visitor.onHtmlRawText?.(
        openTag,
        openTag.endPos,
        bodyEnd,
        closeEnd,
        closed !== null,
        foreignDepth,
        inTemplateNow,
      );
      i = closeEnd;
      continue;
    }

    if (openTag.tagName === 'script') {
      const closed = findScriptCloseTag(html, openTag.endPos);
      const bodyEnd = closed !== null ? closed.bodyEnd : len;
      const closeEnd = closed !== null ? closed.closeEnd : len;
      visitor.onHtmlScript?.(
        openTag,
        openTag.endPos,
        bodyEnd,
        closeEnd,
        closed !== null,
        foreignDepth,
        inTemplateNow,
      );
      i = closeEnd;
      continue;
    }

    // WHATWG HTML5 §13.2.6.4.9/11/13/14/15: void <col> closes open table cells/rows/sections/caption
    // back to table context and opens an implicit <colgroup> when inside a <table>.
    if (openTag.tagName === 'col') {
      if (inTableScope('table') && !inTableScope('colgroup')) {
        clearStackBackToTableContext();
        pushElement('html', 'colgroup', false);
      }
      i = openTag.endPos;
      continue;
    }

    // WHATWG HTML5 §13.2.6.4.7: void elements area/br/embed/img/input/keygen/wbr reconstruct AFE
    if (HTML_VOID_TAGS.has(openTag.tagName)) {
      if (
        afeList.length > 0 &&
        HTML_VOID_AFE_RECONSTRUCT_TAGS.has(openTag.tagName) &&
        canReconstructAfeInCurrentHtmlContext()
      ) {
        reconstructActiveFormattingElements();
      }
      i = openTag.endPos;
      continue;
    }

    if (!HTML_IGNORED_IN_BODY_TAGS.has(openTag.tagName)) {
      const tag = openTag.tagName;
      const isTableInternal = HTML_TABLE_INTERNAL_TAGS.has(tag);
      const hasOpenTable = inTableScope('table');
      if (isTableInternal && !hasOpenTable) {
        i = openTag.endPos;
        continue;
      }

      // WHATWG HTML5 §13.2.6.4 start-tag auto-closing & implicit table structure rules
      if (tag === 'select') {
        const openSelect = findOpenSelectInSelectScope();
        if (openSelect !== null) {
          popUntilHtmlTag('select');
          i = openTag.endPos;
          continue;
        }
      } else if (tag === 'option') {
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'option') {
          popTop();
        }
      } else if (tag === 'optgroup') {
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'option') {
          popTop();
        }
        if (openStack.tail !== null && openStack.tail.ns === 'html' && openStack.tail.tag === 'optgroup') {
          popTop();
        }
      } else if (tag === 'li') {
        if (inListAutoCloseScope('li')) {
          popUntilHtmlTag('li');
        }
      } else if (tag === 'dd' || tag === 'dt') {
        if (inListAutoCloseScope('dd') || inListAutoCloseScope('dt')) {
          while (openStack.tail !== null) {
            const popped = popTop();
            if (popped !== null && popped.ns === 'html' && (popped.tag === 'dd' || popped.tag === 'dt')) {
              break;
            }
          }
        }
      } else if (tag === 'button') {
        if (inDefaultScope('button')) {
          popUntilHtmlTag('button');
        }
      } else if (tag === 'a') {
        // WHATWG HTML5 §13.2.6.4.7: check AFE (even if non-live), run AAA, and evict remaining entry before reconstructing
        const existingA = findAfeFormattingByTag('a');
        if (existingA !== null) {
          runAdoptionAgency('a');
          removeFromAfe(existingA);
          if (existingA.live) {
            if (existingA.htmlRun !== null && existingA.htmlRun.count === 1) {
              removeNodeByUnwind(existingA);
            } else {
              removeMiddleHtmlNode(existingA);
            }
          }
        }
      } else if (tag === 'nobr') {
        // WHATWG HTML5 §13.2.6.4.7: reconstruct AFE BEFORE checking inDefaultScope('nobr')
        if (canReconstructAfeInCurrentHtmlContext()) {
          reconstructActiveFormattingElements();
        }
        if (inDefaultScope('nobr')) {
          runAdoptionAgency('nobr');
        }
      } else if (HTML_HEADING_TAGS.has(tag)) {
        if (openStack.tail !== null && openStack.tail.ns === 'html' && HTML_HEADING_TAGS.has(openStack.tail.tag)) {
          popTop();
        }
      } else if (tag === 'table') {
        if (
          hasOpenTable &&
          !inTableScope('td') &&
          !inTableScope('th') &&
          !inTableScope('caption')
        ) {
          popUntilHtmlTag('table');
        }
      } else if (tag === 'caption' || tag === 'colgroup' || HTML_TABLE_SECTION_TAGS.has(tag)) {
        clearStackBackToTableContext();
      } else if (tag === 'tr') {
        if (!inTableScope('tbody') && !inTableScope('thead') && !inTableScope('tfoot')) {
          clearStackBackToTableContext();
          pushElement('html', 'tbody', false);
        } else {
          clearStackBackToTableBodyContext();
        }
      } else if (HTML_TABLE_CELL_TAGS.has(tag)) {
        if (!inTableScope('tr')) {
          if (!inTableScope('tbody') && !inTableScope('thead') && !inTableScope('tfoot')) {
            clearStackBackToTableContext();
            pushElement('html', 'tbody', false);
          } else {
            clearStackBackToTableBodyContext();
          }
          pushElement('html', 'tr', false);
        } else {
          clearStackBackToTableRowContext();
        }
      }

      if (
        !isTableInternal &&
        tag !== 'template' &&
        tag !== 'option' &&
        tag !== 'optgroup' &&
        canReconstructAfeInCurrentHtmlContext()
      ) {
        reconstructActiveFormattingElements();
      }

      // In HTML mode, self-closing syntax on non-void elements (e.g. <div/>) is ignored by browsers
      pushElement('html', tag, false);
    }

    i = openTag.endPos;
  }

  // Flush any unclosed foreign <script>/<style> captures at EOF
  while (openStack.tail !== null) {
    popTop();
  }
}
