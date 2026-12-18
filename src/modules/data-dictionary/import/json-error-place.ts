/**
 * Where the first JSON syntax error is, as line and column (both from 1). `JSON.parse` names the position only for
 * some errors, so a file that does not parse is read once more by this small scanner, which follows RFC 8259.
 */
export const findJsonErrorPlace = (source: string): { line: number; column: number } => {
  let index = 0;

  const fail = (): never => {
    throw index;
  };
  const skipSpace = () => {
    while (index < source.length && ' \t\n\r'.includes(source[index])) {
      index++;
    }
  };
  const expect = (char: string) => {
    if (source[index] !== char) {
      fail();
    }
    index++;
  };
  const literal = (word: string) => {
    for (const char of word) {
      expect(char);
    }
  };
  const string = () => {
    expect('"');
    while (index < source.length && source[index] !== '"') {
      const char = source[index];
      if (char < ' ') {
        fail();
      }
      if (char === '\\') {
        index++;
        if (source[index] === 'u') {
          index++;
          for (let digit = 0; digit < 4; digit++, index++) {
            if (!/[0-9a-fA-F]/.test(source[index] ?? '')) {
              fail();
            }
          }
          continue;
        }
        if (!'"\\/bfnrt'.includes(source[index] ?? 'x')) {
          fail();
        }
      }
      index++;
    }
    expect('"');
  };
  const number = () => {
    const match = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(source.slice(index));
    if (!match) {
      fail();
    }
    index += match[0].length;
  };
  const value = () => {
    skipSpace();
    const char = source[index];
    if (char === '{') {
      index++;
      skipSpace();
      if (source[index] === '}') {
        index++;
        return;
      }
      for (;;) {
        skipSpace();
        string();
        skipSpace();
        expect(':');
        value();
        skipSpace();
        if (source[index] === ',') {
          index++;
          continue;
        }
        expect('}');
        return;
      }
    }
    if (char === '[') {
      index++;
      skipSpace();
      if (source[index] === ']') {
        index++;
        return;
      }
      for (;;) {
        value();
        skipSpace();
        if (source[index] === ',') {
          index++;
          continue;
        }
        expect(']');
        return;
      }
    }
    if (char === '"') {
      return string();
    }
    if (char === 't') {
      return literal('true');
    }
    if (char === 'f') {
      return literal('false');
    }
    if (char === 'n') {
      return literal('null');
    }
    return number();
  };

  let offset = source.length;
  try {
    value();
    skipSpace();
    if (index < source.length) {
      fail();
    }
  } catch (position) {
    offset = typeof position === 'number' ? position : index;
  }
  const before = source.slice(0, Math.min(offset, source.length)).split('\n');
  return { line: before.length, column: before[before.length - 1].replace(/\r$/, '').length + 1 };
};
