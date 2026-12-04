'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const { renderMarkdownSafe } = require('../markdown');
test('markdown formatting and links', () => { const html=renderMarkdownSafe('### О себе\nТекст\n\nЯ люблю **кошек**\n\n- кошки\n- собаки\n\n1. первое\n2. второе\n\n[Сайт](https://example.com)'); assert.match(html, /<h3>О себе<\/h3>/); assert.match(html, /<p>Текст<\/p>/); assert.match(html, /<strong>кошек<\/strong>/); assert.match(html, /<ul>/); assert.match(html, /<ol>/); assert.match(html, /href="https:\/\/example.com"/); });
test('unsafe content is removed', () => { const html=renderMarkdownSafe('[x](javascript:alert(1))<script>alert(1)</script><img src=x onerror=alert(1)><iframe src="https://example.com"></iframe>'); assert.doesNotMatch(html, /script|onerror|iframe|javascript:/i); });
test('empty input', () => { assert.equal(renderMarkdownSafe(null), ''); assert.equal(renderMarkdownSafe(undefined), ''); assert.equal(renderMarkdownSafe(''), ''); });
