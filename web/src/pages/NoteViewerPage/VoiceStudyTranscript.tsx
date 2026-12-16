import { useMemo } from 'react';
import { readVoiceTranscript } from '@studyforge/client-data/voice-study/voiceTranscript';

interface IVoiceStudyTranscript {
  html: string;
}

export function VoiceStudyTranscript({ html }: IVoiceStudyTranscript) {
  const paragraphs = useMemo(() => readVoiceTranscript(html), [html]);

  return (
    <div className="space-y-5 break-words leading-relaxed">
      {paragraphs.map((paragraph, index) => (
        <p key={index}>
          {paragraph.map(({ text, strong }, partIndex) => {
            if (strong) return <strong key={partIndex}>{text}</strong>;
            return text === '\n' ? <br key={partIndex} /> : text;
          })}
        </p>
      ))}
    </div>
  );
}
