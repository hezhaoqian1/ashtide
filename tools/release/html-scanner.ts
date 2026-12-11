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

interface HtmlContextFrame {
  readonly tagName: string;
  readonly kind: 'foreign' | 'html-integration';
  readonly foreignNamespace: 'svg' | 'math';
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
  ): void;
  onHtmlRawText?(
    openTag: ParsedHtmlOpenTag,
    bodyStart: number,
    bodyEnd: number,
    closeEnd: number,
    hasCloseTag: boolean,
    contextDepth: number,
  ): void;
  onHtmlScript?(
    openTag: ParsedHtmlOpenTag,
    bodyStart: number,
    bodyEnd: number,
    closeEnd: number,
    hasCloseTag: boolean,
    contextDepth: number,
  ): void;
}

export function isAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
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
    // WHATWG HTML5 §13.2.6.3: exact ASCII case-insensitive match (no trimming)
    const rawEnc = openTag.attrs.get('encoding');
    if (rawEnc === undefined) {
      return false;
    }
    const lowerEnc = rawEnc.toLowerCase();
    return lowerEnc === 'text/html' || lowerEnc === 'application/xhtml+xml';
  }
  return false;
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
  const contextStack: HtmlContextFrame[] = [];

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      break;
    }

    if (html.startsWith('<!--', lt)) {
      i = findHtmlCommentEnd(html, lt);
      continue;
    }

    const topFrame = contextStack.length > 0 ? contextStack[contextStack.length - 1] : undefined;
    const inForeignContent = topFrame?.kind === 'foreign';

    if (inForeignContent && html.startsWith('<![CDATA[', lt)) {
      const cdataEnd = html.indexOf(']]>', lt + 9);
      i = cdataEnd >= 0 ? cdataEnd + 3 : len;
      continue;
    }

    const nextCh = html[lt + 1];
    // WHATWG HTML5 §13.2.5.6, §13.2.5.41–42: '<?...' and '<!...' (other than '<!--' or
    // foreign-content '<![CDATA[') enter bogus comment / DOCTYPE state up to the first '>'.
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
        for (let s = contextStack.length - 1; s >= 0; s -= 1) {
          const frame = contextStack[s]!;
          if (frame.tagName === closeTag.tagName) {
            contextStack.length = s;
            break;
          }
          // WHATWG HTML5 §13.2.4.2 & §13.2.6.4.7: HTML/MathML integration points
          // are special elements; an unmatched end tag (e.g. stray </svg> inside
          // <foreignObject><div>) MUST NOT unwind past them to close an outer root.
          if (frame.kind === 'html-integration') {
            break;
          }
        }
        i = closeTag.endPos;
      } else {
        // WHATWG HTML5 §13.2.5.7: '</>' or '</' + non-ASCII-alpha enters bogus comment state.
        const gt = html.indexOf('>', lt + 2);
        i = gt >= 0 ? gt + 1 : len;
      }
      continue;
    }

    if (nextCh === undefined || !isAsciiAlpha(nextCh)) {
      i = lt + 1;
      continue;
    }

    const openTag = parseHtmlOpenTag(html, lt);
    if (openTag === null) {
      break;
    }

    visitor.onOpenTag?.(openTag, inForeignContent, contextStack.length);

    if (inForeignContent) {
      if (!openTag.selfClosing && topFrame !== undefined) {
        const ns = topFrame.foreignNamespace;
        if (openTag.tagName === topFrame.tagName) {
          // Nested same-namespace foreign root (<svg> in <svg>, <math> in <math>);
          // never cross-switch <svg> <-> <math> directly inside foreign content.
          contextStack.push({ tagName: openTag.tagName, kind: 'foreign', foreignNamespace: ns });
        } else if (isForeignHtmlIntegrationTag(ns, openTag)) {
          contextStack.push({
            tagName: openTag.tagName,
            kind: 'html-integration',
            foreignNamespace: ns,
          });
        }
      }
      i = openTag.endPos;
      continue;
    }

    // WHATWG HTML5 §13.2.6.1: inside a MathML text integration point (mi/mo/mn/ms/mtext),
    // <mglyph> and <malignmark> remain in MathML foreign content rather than HTML.
    if (
      topFrame?.kind === 'html-integration' &&
      topFrame.foreignNamespace === 'math' &&
      MATH_TEXT_INTEGRATION_TAGS.has(topFrame.tagName) &&
      MATH_FOREIGN_CHILD_TAGS.has(openTag.tagName)
    ) {
      if (!openTag.selfClosing) {
        contextStack.push({
          tagName: openTag.tagName,
          kind: 'foreign',
          foreignNamespace: 'math',
        });
      }
      i = openTag.endPos;
      continue;
    }

    if (FOREIGN_ROOT_TAGS.has(openTag.tagName)) {
      if (!openTag.selfClosing) {
        const ns = openTag.tagName === 'svg' ? 'svg' : 'math';
        contextStack.push({ tagName: openTag.tagName, kind: 'foreign', foreignNamespace: ns });
      }
      i = openTag.endPos;
      continue;
    }

    // WHATWG HTML5 §13.2.6.4.7: <plaintext> switches permanently to PLAINTEXT state until EOF.
    if (openTag.tagName === 'plaintext') {
      break;
    }

    if (RAW_TEXT_SKIP_TAGS.has(openTag.tagName)) {
      const closed = findRawTextCloseTag(html, openTag.tagName, openTag.endPos);
      const bodyEnd = closed !== null ? closed.bodyEnd : len;
      const closeEnd = closed !== null ? closed.closeEnd : len;
      visitor.onHtmlRawText?.(
        openTag,
        openTag.endPos,
        bodyEnd,
        closeEnd,
        closed !== null,
        contextStack.length,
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
        contextStack.length,
      );
      i = closeEnd;
      continue;
    }

    i = openTag.endPos;
  }
}
