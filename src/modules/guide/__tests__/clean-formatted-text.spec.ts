import { cleanFormattedText, cleanPlainText, visibleTextOf } from '../formatted-text/clean-formatted-text';

describe('cleanFormattedText (FDPG-6)', () => {
  it('keeps the formatting of the text editor', () => {
    const html =
      '<h2>Before you start</h2><p>Have your <strong>ethics vote</strong>, <em>in German</em> and <u>signed</u>.</p>' +
      '<ol><li data-list="bullet">One</li><li data-list="ordered">Two</li></ol><ul><li>Three</li></ul><p>a<br />b</p>';
    expect(cleanFormattedText(html)).toBe(html);
    expect(cleanFormattedText('<p>a<br>b</p>')).toBe('<p>a<br />b</p>');
  });

  it('removes scripts, styles, event handlers and unknown tags but keeps their visible text', () => {
    const html =
      '<p onclick="alert(1)" style="color:red" class="x">Hi<script>alert(1)</script><style>p{}</style>' +
      '<img src=x onerror=alert(1)><span class="ql-ui" contenteditable="false"></span><span>there</span></p>' +
      '<iframe src="https://evil.example"></iframe><table><tr><td>cell</td></tr></table>';
    expect(cleanFormattedText(html)).toBe('<p>Hithere</p>cell');
  });

  it('keeps http, https and mailto links, opens them in a new tab and drops other schemes', () => {
    expect(cleanFormattedText('<a href="https://fdpg.example/terms" target="_self" onclick="x()">Terms</a>')).toBe(
      '<a href="https://fdpg.example/terms" target="_blank" rel="noopener noreferrer">Terms</a>',
    );
    expect(cleanFormattedText('<a href="mailto:office@fdpg.example">Mail</a>')).toBe(
      '<a href="mailto:office@fdpg.example" target="_blank" rel="noopener noreferrer">Mail</a>',
    );
    expect(cleanFormattedText('<a href="javascript:alert(1)">x</a>')).toBe(
      '<a target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(cleanFormattedText('<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>')).toBe(
      '<a target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(cleanFormattedText('<a href="//evil.example">x</a>')).toBe(
      '<a target="_blank" rel="noopener noreferrer">x</a>',
    );
  });

  // FDPG-6 and FDPG-28: pictures are blocks or a list of their own, with an id and alternative text; formatted text
  // never carries one, so no address, data URI or event handler can reach a page through it.
  it.each([
    '<p>a<img src="data:image/png;base64,iVBORw0KGgo=" alt="x"></p>',
    '<p>a<img src="https://example.org/tracker.png" alt="x"></p>',
    '<p>a<img src="/api/v1/guide/images/3f0a1c2e-1111-4222-8333-444455556666" alt="x"></p>',
    '<p>a<img src="x" onerror="alert(1)"></p>',
    '<p>a<svg><script>alert(1)</script></svg></p>',
  ])('drops every picture from formatted text: %s', (html) => {
    expect(cleanFormattedText(html)).toBe('<p>a</p>');
  });

  it('keeps only the two list kinds of the editor', () => {
    expect(cleanFormattedText('<ol><li data-list="checked" data-x="1">a</li></ol>')).toBe('<ol><li>a</li></ol>');
  });

  it('turns b and i into strong and em', () => {
    expect(cleanFormattedText('<p><b>bold</b> <i>it</i></p>')).toBe('<p><strong>bold</strong> <em>it</em></p>');
  });

  it('treats text without visible content as empty', () => {
    expect(cleanFormattedText('<p><br></p>')).toBeUndefined();
    expect(cleanFormattedText('<p>   </p><script>x</script>')).toBeUndefined();
    expect(cleanFormattedText('')).toBeUndefined();
    expect(cleanFormattedText(undefined)).toBeUndefined();
    expect(cleanFormattedText(null)).toBeUndefined();
  });

  it('escapes text that only looks like markup', () => {
    expect(cleanFormattedText('<p>a &lt; b &amp;&amp; c</p>')).toBe('<p>a &lt; b &amp;&amp; c</p>');
    expect(cleanFormattedText('1 < 2')).toBe('1 &lt; 2');
  });
});

describe('visibleTextOf', () => {
  it('returns the text a reader sees', () => {
    expect(visibleTextOf('<p>Hello&nbsp;<strong>you</strong></p><p>a &lt; b</p>')).toBe('Hello youa < b');
    expect(visibleTextOf(undefined)).toBe('');
  });
});

describe('cleanPlainText', () => {
  it('trims and keeps the text as it is', () => {
    expect(cleanPlainText('  a <b> c  ')).toBe('a <b> c');
    expect(cleanPlainText('   ')).toBeUndefined();
    expect(cleanPlainText(undefined)).toBeUndefined();
  });
});
