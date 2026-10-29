import { describe, expect, it } from 'vitest';
import { blocksToText, decodeEntities, escapeXml, parseStorage, storageToText } from '../src/confluence/storage-format';

describe('storage format parser', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#8805; &#x2192; &nbsp;&rsquo;&unknown;')).toBe("a & b <c> ≥ →  ’&unknown;");
  });

  it('produces headings, paragraphs, list items and tables', () => {
    const xml =
      '<h1>Title</h1><p>Hello <strong>world</strong></p><ul><li><p>one</p></li><li>two</li></ul>' +
      '<table><tbody><tr><th>ID</th><th>Rule</th></tr><tr><td><p>R1</p></td><td><p>Must <em>not</em> log</p></td></tr></tbody></table>' +
      '<h2>Next</h2><p>after</p>';
    const blocks = parseStorage(xml);
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'Title' },
      { type: 'paragraph', text: 'Hello world' },
      { type: 'listItem', text: 'one' },
      { type: 'listItem', text: 'two' },
      { type: 'table', rows: [['ID', 'Rule'], ['R1', 'Must not log']], headerRow: true },
      { type: 'heading', level: 2, text: 'Next' },
      { type: 'paragraph', text: 'after' },
    ]);
  });

  it('drops macro parameters but keeps macro bodies and CDATA', () => {
    const xml =
      '<p>Status: <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">Accepted</ac:parameter></ac:structured-macro></p>' +
      '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Keep me</p></ac:rich-text-body></ac:structured-macro>' +
      '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[log(card)]]></ac:plain-text-body></ac:structured-macro>';
    const text = storageToText(xml);
    expect(text).toContain('Status:');
    expect(text).not.toContain('Accepted');
    expect(text).toContain('Keep me');
    expect(text).toContain('log(card)');
  });

  it('handles br, comments, self-closing tags and unclosed text', () => {
    const blocks = parseStorage('<p>a<br/>b<!-- hidden --></p><ac:emoticon ac:name="smile"/>tail');
    expect(blocksToText(blocks)).toBe('a b\ntail');
  });

  it('flattens nested tables into the outer cell', () => {
    const xml = '<table><tr><td>outer <table><tr><td>inner</td></tr></table></td><td>x</td></tr></table>';
    const [t] = parseStorage(xml);
    expect(t.type).toBe('table');
    if (t.type === 'table') {
      expect(t.headerRow).toBe(false);
      expect(t.rows[0][0]).toContain('outer');
      expect(t.rows[0][1]).toBe('x');
    }
  });

  it('renders tables and lists as text', () => {
    expect(storageToText('<h3>H</h3><ul><li>i</li></ul><table><tr><td>a</td><td>b</td></tr></table>')).toBe('### H\n- i\n| a | b |');
  });

  it('tolerates empty input', () => {
    expect(parseStorage('')).toEqual([]);
  });

  it('escapes XML', () => {
    expect(escapeXml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});
