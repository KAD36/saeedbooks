const UNSAFE_HTML_TAG_RE =
  /<\s*(?:script|iframe|frame|object|embed|base|meta\b[^>]*http-equiv)\b/i;
const UNSAFE_ATTR_RE =
  /<[^>]*?(?:[\s/"']on[a-z]{2,}\s*=|\bsrcdoc\s*=|\s(?:href|src|action|formaction|poster|xlink:href)\s*=\s*["']?\s*(?:javascript|vbscript|data\s*:\s*text\/html)\b)/i;

let cachedPolicy = null;

function getHtmlPolicy() {
  if (cachedPolicy) return cachedPolicy;
  if (typeof window !== 'undefined' && window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function') {
    try {
      cachedPolicy = window.trustedTypes.createPolicy('fc-ui', {
        createHTML(markup) {
          const str = String(markup ?? '');
          if (UNSAFE_HTML_TAG_RE.test(str) || UNSAFE_ATTR_RE.test(str)) {
            throw new TypeError('Blocked unsafe HTML sink by Trusted Types policy (fc-ui).');
          }
          return str;
        },
      });
    } catch {
      cachedPolicy = null;
    }
  }
  return cachedPolicy;
}

export function toTrustedHtml(markup) {
  const str = String(markup ?? '');
  const policy = getHtmlPolicy();
  return policy ? policy.createHTML(str) : str;
}

export function setTrustedHtml(element, markup) {
  if (!element) return;
  const str = String(markup ?? '');
  if (!str) {
    element.replaceChildren();
    return;
  }
  element.innerHTML = toTrustedHtml(str);
}
