/** @vitest-environment jsdom */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { VoiceStudyTranscript } from './VoiceStudyTranscript';

it('keeps speaker labels and spoken markup as text without inserting active HTML', () => {
  const markup = renderToStaticMarkup(
    <VoiceStudyTranscript
      html={
        '<p><strong>You</strong><br>&lt;script&gt; &amp; &lt;tag&gt;' +
        '<img src="https://example.com/example.jpg" onerror="alert(1)"></p>'
      }
    />,
  );

  expect(markup).toContain(
    '<strong>You</strong><br/>&lt;script&gt; &amp; &lt;tag&gt;',
  );
  expect(markup).not.toContain('<img');
});
