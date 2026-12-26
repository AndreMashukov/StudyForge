import type { RefObject } from 'react';

export interface IMermaidDiagram {
  code: string;
  className?: string;
  /**
   * When true (default), enables drag-pan, wheel/pinch zoom, and zoom controls.
   * On touch-primary devices (`(hover: none) and (pointer: coarse)`), SVG pointer
   * events are blocked via CSS so Panzoom does not respond to pinch or single-finger
   * drag — only the zoom controls and fullscreen toggle remain interactive.
   */
  enablePanZoom?: boolean;
  /** When false, mouse wheel / trackpad scroll does not zoom the diagram. Defaults to true. */
  enableWheelZoom?: boolean;
  /** An enclosing viewer that owns fullscreen layout and the exit control. */
  fullscreenTargetRef?: RefObject<HTMLElement | null>;
}
