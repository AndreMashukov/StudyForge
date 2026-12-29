import type { DocumentContentFormat } from './index';

export function extractBodyHtml(fullHtml: string): string {
  const bodyMatch = fullHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch?.[1]) {
    return bodyMatch[1].trim();
  }
  return fullHtml.trim();
}

export function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function htmlToReadableText(html: string): string {
  const body = extractBodyHtml(html);
  const withCodeBlocks = body.replace(
    /<pre>\s*<code[^>]*class=["'][^"']*language-mermaid[^"']*["'][^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_match, code: string) => `\n[Mermaid diagram]\n${stripHtmlTags(code)}\n`,
  );

  const withPlotly = withCodeBlocks.replace(
    /<pre>\s*<code[^>]*class=["'][^"']*language-(?:plotly|graph)[^"']*["'][^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    () => '\n[Plotly chart]\n',
  );

  const withHeadings = withPlotly
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_match, level: string, text: string) => {
        const hashes = '#'.repeat(Number.parseInt(level, 10));
        return `\n${hashes} ${stripHtmlTags(text)}\n`;
      },
    )
    .replace(
      /<li[^>]*>([\s\S]*?)<\/li>/gi,
      (_match, text: string) => `- ${stripHtmlTags(text)}\n`,
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n');

  return stripHtmlTags(withHeadings);
}

/**
 * The text that models get for a document. Quiz evaluations store a hash of it to identify the
 * lesson that they used. If this function changes, the questions of quizzes that were evaluated
 * before can no longer be labeled for the golden dataset.
 */
export function adaptDocumentContentForLlm(
  content: string,
  contentFormat: DocumentContentFormat | undefined,
): string {
  const format = contentFormat ?? 'markdown';
  if (format === 'html') {
    return htmlToReadableText(content);
  }
  return content;
}
