const INLINE_CLICK = /^click\s+[A-Za-z_]\w*\s+(?:["'‘’“”#]|href\s|call\s|[A-Za-z_]\w*(?=\s*(?:["'‘’“”;]|$)))/i;

const CLOSING_DELIMITERS: Record<string, string> = {
  '[': ']',
  '(': ')',
  '{': '}',
  '|': '|',
  '"': '"',
  '“': '”',
  '‘': '’',
};

/** Separate inline click directives without splitting node or edge labels. */
export function expandMermaidClickStatements(source: string): string[] {
  const lines = source.split('\n');
  const header = lines.find((line) => line.trim() && !line.trimStart().startsWith('%%'));
  if (!header || !/^\s*(?:flowchart|graph|classDiagram)\b/i.test(header)) {
    return lines;
  }

  return lines.flatMap((line) => {
    const statements: string[] = [];
    const closings: string[] = [];
    let start = 0;
    let inClick = INLINE_CLICK.test(line.trimStart());

    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      const closing = closings[closings.length - 1];
      if (closing === '"' || closing === "'" || closing === '”' || closing === '’') {
        if (char === '\\') index += 1;
        else if (char === closing) closings.pop();
        continue;
      }
      if (char === closing) {
        closings.pop();
        continue;
      }

      const nextClosing = CLOSING_DELIMITERS[char];
      if (nextClosing) {
        closings.push(nextClosing);
      } else if (char === "'" && /[\s[(={]/.test(line[index - 1] ?? ' ')) {
        closings.push("'");
      }
      if (closings.length) continue;

      if (char === '%' && line[index + 1] === '%') break;
      if (char === ';' && inClick) {
        statements.push(line.slice(start, index).trimEnd());
        start = index + 1;
        inClick = false;
      } else if (
        index > start &&
        /^c$/i.test(char) &&
        /[\s;]/.test(line[index - 1]) &&
        line.slice(start, index).trim() &&
        INLINE_CLICK.test(line.slice(index))
      ) {
        statements.push(line.slice(start, index).trimEnd());
        start = index;
        inClick = true;
      }
    }
    statements.push(line.slice(start));
    return statements;
  });
}
