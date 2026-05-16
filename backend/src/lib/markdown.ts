import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

const window = new JSDOM('').window;
const purify = DOMPurify(window as any);

marked.setOptions({
  gfm: true,
  breaks: true
});

const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'em', 'u', 'del', 's', 'code', 'pre',
  'blockquote', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img', 'span'
];
const ALLOWED_ATTR = ['href', 'title', 'alt', 'src', 'class', 'data-mention', 'data-channel'];

export function renderMessage(markdown: string): string {
  const raw = marked.parse(markdown, { async: false }) as string;
  return purify.sanitize(raw, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: true,
    ADD_ATTR: ['target', 'rel']
  });
}

export function extractMentions(markdown: string): string[] {
  const usernames = new Set<string>();
  // @username — alphanumerics, dot, underscore, hyphen
  const re = /(?:^|\s)@([a-zA-Z0-9._-]+)/g;
  let m;
  while ((m = re.exec(markdown)) !== null) {
    usernames.add(m[1].toLowerCase());
  }
  return [...usernames];
}
