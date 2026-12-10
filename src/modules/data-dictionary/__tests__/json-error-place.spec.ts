import { findJsonErrorPlace } from '../import/json-error-place';

describe('findJsonErrorPlace', () => {
  it.each([
    ['{\n  "name": "x",\n  "resources": [\n}', 4, 1],
    ['{"a": 1,}', 1, 9],
    ['{"a": 1 "b": 2}', 1, 9],
    ['{\r\n  "a": tru\r\n}', 2, 11],
    ['{"a": "line\nbreak"}', 1, 12],
    ['{"a": "\\x"}', 1, 9],
    ['{"a": "\\u12G4"}', 1, 12],
    ['{"a": 01}', 1, 8],
    ['[1, 2] 3', 1, 8],
    ['', 1, 1],
    ['{"a": [1, 2', 1, 12],
  ])('finds the first error in %j at line %i, column %i', (source, line, column) => {
    expect(findJsonErrorPlace(source)).toEqual({ line, column });
  });

  it('points after the end of a valid document (never called for one)', () => {
    const source = '{"a": [true, false, null, -1.5e3, "\\u00e4"]}';
    expect(findJsonErrorPlace(source)).toEqual({ line: 1, column: source.length + 1 });
  });
});
