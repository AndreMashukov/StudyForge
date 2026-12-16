import { parseDocument, DomUtils } from 'htmlparser2';

export interface IVoiceTranscriptPart {
  text: string;
  strong?: boolean;
}

export function readVoiceTranscript(html: string): IVoiceTranscriptPart[][] {
  return DomUtils.getElementsByTagName('p', parseDocument(html).children).map(
    (paragraph) =>
      paragraph.children.flatMap<IVoiceTranscriptPart>((node) => {
        if (node.type === 'text') return [{ text: node.data }];
        if (node.type !== 'tag') return [];
        if (node.name === 'br') return [{ text: '\n' }];
        if (node.name === 'strong')
          return [{ text: DomUtils.textContent(node), strong: true }];
        return [];
      }),
  );
}
