import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';
import type { AgentReplyEmbedPayloadInput } from '@shared-types';
import { getWebOrigin } from '../library/itemNavigation';
import { openLink } from '../library/ReaderBlock';
import {
  isRichReplyPageUrl,
  parseRichReplyMessage,
  richReplyEmbedUrl,
  richReplyInjection,
} from './richReply';

/** Give up on the WebView and keep native text if the page has not drawn by then. */
const EMBED_TIMEOUT_MS = 10_000;

/**
 * The web app's embed page in a WebView, sized to its content. The native
 * `fallback` shows until the page reports its height, and stays if the page
 * fails to load (for example offline). Links open in the phone's browser, and
 * the WebView never navigates away from the embed page.
 *
 * `interactive={false}` lets taps pass through to the parent, for text inside
 * a button such as a quiz option.
 */
export function EmbedWebView({
  payload,
  fallback,
  interactive = true,
}: {
  payload: AgentReplyEmbedPayloadInput;
  fallback: ReactNode;
  interactive?: boolean;
}) {
  const [height, setHeight] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const embedUrl = useMemo(() => richReplyEmbedUrl(getWebOrigin()), []);
  const { markdown, theme, format, size } = payload;
  const injection = useMemo(
    () => richReplyInjection({ markdown, theme, format, size }),
    [markdown, theme, format, size],
  );

  useEffect(() => {
    if (height !== null || failed) return;
    const timer = setTimeout(() => setFailed(true), EMBED_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [height, failed]);

  if (failed) {
    return <>{fallback}</>;
  }

  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseRichReplyMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === 'height') {
      setHeight(message.value);
    } else {
      openLink(message.href);
    }
  };

  const handleShouldStartLoad = (request: WebViewNavigation) => {
    if (isRichReplyPageUrl(request.url, embedUrl) || request.url === 'about:blank') {
      return true;
    }
    openLink(request.url);
    return false;
  };

  const ready = height !== null && height > 0;

  return (
    <View>
      {ready ? null : fallback}
      <View
        style={
          ready
            ? { height }
            : { height: 1, opacity: 0, position: 'absolute', left: 0, right: 0 }
        }
        pointerEvents={ready && interactive ? 'auto' : 'none'}
      >
        <WebView
          source={{ uri: embedUrl }}
          injectedJavaScriptBeforeContentLoaded={injection}
          onMessage={handleMessage}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
          onError={() => setFailed(true)}
          onHttpError={() => setFailed(true)}
          originWhitelist={['https://*', 'http://*']}
          scrollEnabled={false}
          setSupportMultipleWindows={false}
          javaScriptEnabled
          style={{ backgroundColor: 'transparent' }}
        />
      </View>
    </View>
  );
}
