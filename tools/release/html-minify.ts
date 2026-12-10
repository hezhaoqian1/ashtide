/// <reference path="./node-env.d.ts" />
import { minifySync } from 'vite';

const CLASSIC_JS_MIME_REGEX = /^(?:text|application)\/(?:javascript|ecmascript|x-javascript)$/i;
const UNSAFE_HTML_SCRIPT_BODY_REGEX = /<\/script|<!--/i;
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

function isAsciiWhitespace(ch: string): boolean {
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

function findHtmlCommentEnd(html: string, commentStart: number): number {
  // HTML5 abrupt comment closers: <!--> and <!--->
  if (html.startsWith('<!-->', commentStart)) {
    return commentStart + 5;
  }
  if (html.startsWith('<!--->', commentStart)) {
    return commentStart + 6;
  }
  const len = html.length;
  let i = commentStart + 4;
  while (i < len) {
    if (html.startsWith('-->', i)) {
      return i + 3;
    }
    if (html.startsWith('--!>', i)) {
      return i + 4;
    }
    i += 1;
  }
  return len;
}

function skipTagRemainderToGt(html: string, startIndex: number): number {
  const len = html.length;
  let i = startIndex;
  while (i < len) {
    const ch = html[i]!;
    if (ch === '>') {
      return i + 1;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < len && html[i] !== quote) {
        i += 1;
      }
      if (i < len) {
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return -1;
}

interface ParsedOpenTag {
  readonly tagName: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly endPos: number;
  readonly selfClosing: boolean;
}

function parseOpenTagForMinify(html: string, start: number): ParsedOpenTag | null {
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
  let selfClosing = false;

  while (i < len) {
    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }
    if (i >= len) {
      return null;
    }
    if (html[i] === '>') {
      return { tagName, attrs, endPos: i + 1, selfClosing };
    }
    if (html[i] === '/' && html[i + 1] === '>') {
      selfClosing = true;
      return { tagName, attrs, endPos: i + 2, selfClosing };
    }
    if (html[i] === '/') {
      i += 1;
      continue;
    }

    const attrStart = i;
    while (
      i < len &&
      !isAsciiWhitespace(html[i]!) &&
      html[i] !== '=' &&
      html[i] !== '>' &&
      html[i] !== '/'
    ) {
      i += 1;
    }
    const attrName = html.slice(attrStart, i).toLowerCase();
    if (attrName.length === 0) {
      i += 1;
      continue;
    }

    while (i < len && isAsciiWhitespace(html[i]!)) {
      i += 1;
    }

    let value = '';
    if (i < len && html[i] === '=') {
      i += 1;
      while (i < len && isAsciiWhitespace(html[i]!)) {
        i += 1;
      }
      if (i < len && (html[i] === '"' || html[i] === "'")) {
        const quote = html[i]!;
        i += 1;
        const valStart = i;
        while (i < len && html[i] !== quote) {
          i += 1;
        }
        value = html.slice(valStart, i);
        if (i < len && html[i] === quote) {
          i += 1;
        }
      } else {
        const valStart = i;
        while (i < len && !isAsciiWhitespace(html[i]!) && html[i] !== '>') {
          i += 1;
        }
        value = html.slice(valStart, i);
      }
    }

    if (!attrs.has(attrName)) {
      attrs.set(attrName, value);
    }
  }

  return null;
}

function parseCloseTagForMinify(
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

function isClassicInlineJsScript(
  attrs: ReadonlyMap<string, string>,
  inForeignContent: boolean,
): boolean {
  if (attrs.has('src')) {
    return false;
  }
  if (inForeignContent && (attrs.has('href') || attrs.has('xlink:href'))) {
    return false;
  }
  const rawType = attrs.get('type');
  if (rawType === undefined) {
    return true;
  }
  const trimmedRaw = rawType.trim();
  if (trimmedRaw.length === 0) {
    return true;
  }
  const essence = trimmedRaw.split(';', 1)[0]?.trim() ?? '';
  if (essence.length === 0) {
    return false;
  }
  return CLASSIC_JS_MIME_REGEX.test(essence);
}

/**
 * Minifies classic inline `<script>` blocks in built HTML using Vite's built-in
 * OXC minifier while honoring HTML5 tag/comment/RAWTEXT/script-data/foreign-content rules.
 *
 * Guarantees HTML5 parser safety by keeping the original body untouched if constant folding
 * were ever to introduce `</script` or `<!--`, or if the minified code is not strictly smaller.
 */
export function minifyInlineClassicScriptsInHtml(html: string): string {
  const len = html.length;
  let out = '';
  let cursor = 0;
  let i = 0;
  const foreignStack: string[] = [];

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      break;
    }

    if (html.startsWith('<!--', lt)) {
      i = findHtmlCommentEnd(html, lt);
      continue;
    }

    if (foreignStack.length > 0 && html.startsWith('<![CDATA[', lt)) {
      const cdataEnd = html.indexOf(']]>', lt + 9);
      i = cdataEnd >= 0 ? cdataEnd + 3 : len;
      continue;
    }

    if (html[lt + 1] === '/') {
      const closeTag = parseCloseTagForMinify(html, lt);
      if (closeTag !== null) {
        if (
          foreignStack.length > 0 &&
          foreignStack[foreignStack.length - 1] === closeTag.tagName
        ) {
          foreignStack.pop();
        }
        i = closeTag.endPos;
      } else {
        i = lt + 1;
      }
      continue;
    }

    const openTag = parseOpenTagForMinify(html, lt);
    if (openTag === null) {
      i = lt + 1;
      continue;
    }

    if (FOREIGN_ROOT_TAGS.has(openTag.tagName)) {
      if (!openTag.selfClosing) {
        foreignStack.push(openTag.tagName);
      }
      i = openTag.endPos;
      continue;
    }

    const inForeignContent = foreignStack.length > 0;
    if (inForeignContent && openTag.selfClosing) {
      i = openTag.endPos;
      continue;
    }

    if (RAW_TEXT_SKIP_TAGS.has(openTag.tagName)) {
      const closed = findRawTextCloseTag(html, openTag.tagName, openTag.endPos);
      i = closed !== null ? closed.closeEnd : len;
      continue;
    }

    if (openTag.tagName !== 'script') {
      i = openTag.endPos;
      continue;
    }

    const closed = findScriptCloseTag(html, openTag.endPos);
    if (closed === null) {
      i = len;
      continue;
    }

    if (isClassicInlineJsScript(openTag.attrs, inForeignContent)) {
      const rawBody = html.slice(openTag.endPos, closed.bodyEnd);
      if (rawBody.trim().length > 0) {
        const result = minifySync('inline-script.js', rawBody, {
          compress: true,
          mangle: true,
        });
        if (result.errors.length > 0) {
          const detail = result.errors.map((e) => e.message).join('; ');
          throw new Error(`Failed to minify inline <script> in index.html: ${detail}`);
        }
        const minified = result.code.trim();
        if (
          minified.length > 0 &&
          minified.length < rawBody.length &&
          !UNSAFE_HTML_SCRIPT_BODY_REGEX.test(minified)
        ) {
          out += html.slice(cursor, openTag.endPos);
          out += minified;
          cursor = closed.bodyEnd;
        }
      }
    }

    i = closed.closeEnd;
  }

  if (cursor === 0) {
    return html;
  }
  out += html.slice(cursor);
  return out;
}
