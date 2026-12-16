import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanXml, decodeEntities, escapeText } from '../src/xmlscan.js';

const els = (node) => node.children.filter((c) => c.type === 'el');

test('element offsets cut back to the exact source text', () => {
  const src = '<?xml version="1.0"?><!-- c --><a x="1" y=\'2\'><b/>t&amp;<![CDATA[<z>]]></a>';
  const root = scanXml(src);
  const [a] = els(root);
  assert.equal(a.name, 'a');
  assert.deepEqual(a.attrs, { x: '1', y: '2' });
  assert.equal(src.slice(a.start, a.end), '<a x="1" y=\'2\'><b/>t&amp;<![CDATA[<z>]]></a>');
  assert.equal(src.slice(a.start, a.openEnd), '<a x="1" y=\'2\'>');
  assert.equal(src.slice(a.closeStart, a.end), '</a>');
  const [b] = els(a);
  assert.equal(b.selfClosing, true);
  assert.equal(b.openEnd, b.end);
  assert.equal(b.closeStart, b.end);
  assert.equal(b.parent, a);
  const text = a.children.find((c) => c.type === 'text');
  assert.equal(text.raw, 't&amp;');
  assert.equal(src.slice(text.start, text.end), 't&amp;');
});

test('mismatched closing tag throws', () => {
  assert.throws(() => scanXml('<a><b></a>'));
});

test('decodeEntities handles named and numeric references', () => {
  assert.equal(decodeEntities('t&amp;&lt;&gt;&quot;&apos;&#xAC00;&#44032;'), 't&<>"\'가가');
});

test('escapeText escapes markup characters', () => {
  assert.equal(escapeText('a<&>'), 'a&lt;&amp;&gt;');
});
