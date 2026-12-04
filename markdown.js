'use strict';

const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');

const allowedTags = ['p', 'br', 'strong', 'em', 'b', 'i', 'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'a'];

function renderMarkdownSafe(markdown) {
  if (markdown == null || String(markdown).trim() === '') return '';
  try {
    const normalized = String(markdown).replace(/^\s*•\s+/gm, '- ');
    const html = marked.parse(normalized, { gfm: true, breaks: false });
    return sanitizeHtml(html, {
      allowedTags,
      allowedAttributes: { a: ['href', 'title', 'target', 'rel'] },
      allowedSchemes: ['http', 'https', 'mailto'],
      transformTags: {
        a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, ...(attribs.target === '_blank' ? { target: '_blank', rel: 'noopener noreferrer' } : {}) } })
      }
    });
  } catch { return ''; }
}

module.exports = { renderMarkdownSafe };
