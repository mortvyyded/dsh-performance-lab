// Local patch for dsh-computer-use-win 0.6.7: OmniParser (本地视觉控件识别) explicit mode.
//
// 'auto'     - the stock 0.6.7 behaviour: the local visual parser fills in when
//              UI Automation is sparse, truncated, or returns nothing for find.
// 'explicit' - the parser runs only for a call that passes vision:true, so no
//              call pays for a cold model load nobody asked for.
// vision:false always blocks the fallback, whatever the mode is, and with
// Local visual controls Off (visualControls === null) there is no parser at all.
//
// Kept in its own module so the decision can be tested without starting the MCP
// server: server.mjs builds the state object and this function says yes or no.

export const VISUAL_FALLBACK_MODES = Object.freeze(['auto', 'explicit']);

export function visualFallbackMode(value) {
  return value === 'explicit' ? 'explicit' : 'auto';
}

// args: the tool-call arguments as received (vision, scope, controlType,
// visualRegion, ocrFallback). state: what the server already knows about this
// call - the parser (or null), automaticVision (Local visual controls on),
// the mode, the action, whether UI Automation came back missing, the observed
// window, whether the target answered, and whether the request was cancelled.
export function visionFallbackAllowed(args = {}, state = {}) {
  const {
    visualControls,
    automaticVision = false,
    mode = 'auto',
    action = 'find',
    missing = false,
    window,
    targetResponsive,
    cancelled = false
  } = state;
  if (!visualControls) return false;
  if (args.vision === false) return false;
  if (args.scope === 'desktop') return false;
  if (args.controlType) return false;
  if (cancelled) return false;
  if (targetResponsive === false) return false;
  if (!window?.hwnd) return false;
  if (args.vision === true) return true;
  if (mode === 'explicit') return false;
  if (automaticVision && missing) return true;
  return Boolean(args.visualRegion) && action !== 'find';
}
