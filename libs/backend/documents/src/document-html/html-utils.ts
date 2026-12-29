import sanitizeHtml from 'sanitize-html';
import { ALLOWED_HTML_TAGS } from '@shared-types/document-contract';
import { extractBodyHtml, htmlToReadableText, stripHtmlTags } from '@shared-types/document-text';
import type { DocumentContentFormat } from '@shared-types';

export {
  adaptDocumentContentForLlm,
  extractBodyHtml,
  htmlToReadableText,
  stripHtmlTags,
} from '@shared-types/document-text';

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...ALLOWED_HTML_TAGS],
  allowedAttributes: {
    a: ['href', 'title'],
    code: ['class'],
    pre: ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    a: ['http', 'https', 'mailto'],
  },
  allowProtocolRelative: false,
};

export function buildDocumentHtmlStoragePath(userId: string, documentId: string): string {
  return `users/${userId}/documents/${documentId}/content.html`;
}

export function buildDocumentMarkdownStoragePath(userId: string, documentId: string): string {
  return `users/${userId}/documents/${documentId}/content.md`;
}

export function resolveDocumentStoragePath(
  userId: string,
  documentId: string,
  contentFormat: DocumentContentFormat
): string {
  return contentFormat === 'html'
    ? buildDocumentHtmlStoragePath(userId, documentId)
    : buildDocumentMarkdownStoragePath(userId, documentId);
}

export function normalizeGeneratedHtml(content: string): string {
  const stripped = content
    .replace(/^```(?:html|markdown)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();

  if (!stripped) {
    return '';
  }

  if (/<[a-z][\s\S]*>/i.test(stripped)) {
    return sanitizeHtml(stripped, SANITIZE_OPTIONS).trim();
  }

  const escaped = stripped
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return escaped
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${block.replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

export function wrapHtmlDocument(bodyHtml: string, title = 'Document'): string {
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8" />\n<title>${safeTitle}</title>\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>`;
}

export function extractHtmlTitle(html: string): string | null {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match?.[1]) {
    return stripHtmlTags(h1Match[1]).trim() || null;
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    return stripHtmlTags(titleMatch[1]).trim() || null;
  }

  return null;
}

export function extractMarkdownTitle(content: string): string | null {
  const titleMatch = content.match(/^#\s+(.+)$/m);
  return titleMatch?.[1]?.trim() || null;
}

export function extractDocumentTitle(
  content: string,
  contentFormat: DocumentContentFormat
): string | null {
  if (contentFormat === 'html') {
    const body = extractBodyHtml(content);
    return extractHtmlTitle(body) ?? extractHtmlTitle(content);
  }
  return extractMarkdownTitle(content);
}

export function countWordsFromContent(content: string, contentFormat: DocumentContentFormat): number {
  const text =
    contentFormat === 'html'
      ? htmlToReadableText(content)
      : content.trim().replace(/\s+/g, ' ');

  if (!text.trim()) {
    return 0;
  }

  return text.split(/\s+/).filter((word) => word.length > 0).length;
}
