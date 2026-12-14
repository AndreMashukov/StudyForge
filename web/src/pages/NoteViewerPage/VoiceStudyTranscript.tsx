import { useMemo } from 'react';

interface IVoiceStudyTranscript {
  html: string;
}

export function VoiceStudyTranscript({ html }: IVoiceStudyTranscript) {
  const paragraphs = useMemo(() => {
    const template = document.createElement('template');
    template.innerHTML = html;
    // Render only the transcript format. No parsed DOM nodes enter the page.
    return Array.from(template.content.querySelectorAll('p'), (paragraph) =>
      Array.from(paragraph.childNodes, (node, index) => {
        if (node.nodeName === '#text') return node.textContent;
        if (node.nodeName === 'STRONG')
          return <strong key={index}>{node.textContent}</strong>;
        if (node.nodeName === 'BR') return <br key={index} />;
        return null;
      }),
    );
  }, [html]);

  return (
    <div className="space-y-5 break-words leading-relaxed">
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
