/// <reference path="./node-env.d.ts" />
import { minifySync } from 'vite';
import {
  decodeBasicHtmlEntities,
  scanHtmlDocument,
  stripAsciiWhitespace,
} from './html-scanner.ts';

// WHATWG HTML5 §4.12.1.1 / MIME Sniffing §4.6 JavaScript MIME type essence match (no parameters allowed)
const CLASSIC_JS_MIME_REGEX =
  /^(?:(?:text|application)\/(?:javascript|ecmascript|x-javascript|x-ecmascript)|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;
const UNSAFE_HTML_SCRIPT_BODY_REGEX = /<\/script|<!--/i;

function isClassicInlineJsScript(attrs: ReadonlyMap<string, string>): boolean {
  if (attrs.has('src')) {
    return false;
  }
  const rawType = attrs.get('type');
  if (rawType === undefined) {
    return true;
  }
  const decodedRaw = decodeBasicHtmlEntities(rawType, true);
  if (decodedRaw.length === 0) {
    return true;
  }
  const decodedType = stripAsciiWhitespace(decodedRaw);
  if (decodedType.length === 0) {
    return false;
  }
  return CLASSIC_JS_MIME_REGEX.test(decodedType);
}

/**
 * Minifies top-level classic inline `<script>` blocks in built HTML using Vite's built-in
 * OXC minifier while honoring WHATWG HTML5 comment/bogus-comment/RAWTEXT/plaintext/script-data
 * and `<svg>`/`<math>` foreign-content rules via the shared `html-scanner.ts`.
 *
 * Guarantees HTML5 parser safety by keeping foreign-content (`<svg>`/`<math>`) subtrees untouched,
 * pinning OXC to classic script (`module: false`) and `es2022`, and keeping the original body
 * untouched if constant folding were ever to introduce `</script` or `<!--` or if the minified
 * code is not strictly smaller.
 */
export function minifyInlineClassicScriptsInHtml(html: string): string {
  let out = '';
  let cursor = 0;

  scanHtmlDocument(html, {
    onHtmlScript(openTag, bodyStart, bodyEnd, _closeEnd, hasCloseTag, contextDepth, inTemplate) {
      // Fail-safe: only minify closed top-level HTML classic <script> blocks (never inside <svg>/<math>/<template>).
      if (!hasCloseTag || contextDepth !== 0 || inTemplate || !isClassicInlineJsScript(openTag.attrs)) {
        return;
      }
      const rawBody = html.slice(bodyStart, bodyEnd);
      if (rawBody.trim().length === 0) {
        return;
      }
      const result = minifySync('inline-script.js', rawBody, {
        module: false,
        compress: {
          target: 'es2022',
        },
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
        out += html.slice(cursor, bodyStart);
        out += minified;
        cursor = bodyEnd;
      }
    },
  });

  if (cursor === 0) {
    return html;
  }
  out += html.slice(cursor);
  return out;
}
