import { Text, type IText } from '@studyforge/mobile-ui';
import { hasMathText, plainMathText } from '@shared-types';
import { EmbedWebView } from '../assistant/EmbedWebView';

export interface IMathTextView extends Omit<IText, 'children'> {
  text: string;
  /** Type size of the drawn text, matching the native `Text` it replaces. */
  size?: 'body' | 'title' | 'caption';
}

/**
 * Quiz text that may hold formulas (ADR 021). Text without a formula is a
 * plain native `Text`, as before. Text with one is drawn by the web app's
 * embed page in a WebView, and shows as plain text with the LaTeX source until
 * it is ready or if the page cannot load. Taps pass through, so it can sit
 * inside a quiz option's `Pressable`.
 */
export function MathTextView({ text, size = 'body', ...textProps }: IMathTextView) {
  const native = <Text {...textProps}>{plainMathText(text)}</Text>;
  if (!hasMathText(text)) {
    return native;
  }
  return (
    <EmbedWebView
      payload={{ markdown: text, theme: 'light', format: 'mathText', size }}
      fallback={native}
      interactive={false}
    />
  );
}
