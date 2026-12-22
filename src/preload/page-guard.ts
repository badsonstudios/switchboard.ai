// What runs in a previewed page before any script of its own (issue 2090).
//
// NOT the app's preload, and it gives the page nothing: no bridge, no message, no
// name on `window`. It TAKES AWAY what no setting covers, in every document and
// frame, before the page can keep a copy:
//
//   - WebRTC. It looks up any name it is given, on a road that neither the offline
//     session, nor the dead proxy, nor its UDP policy closes; a name can carry a
//     secret out. Chromium does not take `webrtc 'block'` in a policy.
//   - `document.execCommand`. On any click it can put the page's own text on the
//     user's clipboard. The user's own Ctrl+C does not come this way: main asks for
//     the selection and writes it itself.
//   - speech, which is not the window's sound and so is not muted with it.
//   - `showPicker`, which opens a dropdown whenever the page likes: see `end` in
//     `previews.ts`.
import { contextBridge, webFrame } from 'electron';

// Dropdowns are drawn IN the page, and there is no colour or date box. Those are
// windows of Chromium's own, and Electron crashes, the app and all, if the page's
// process goes while one opens in a window like this (`spike/probes/2090/
// dropdown-probe.cjs`). A page can arrange that; it cannot overrule a user stylesheet.
webFrame.insertCSS(
  `select, ::picker(select) { appearance: base-select !important }
  input[type=color i] { pointer-events: none !important }
  ::-webkit-calendar-picker-indicator { display: none !important }`,
  { cssOrigin: 'user' }
);

contextBridge.executeInMainWorld({
  func: () => {
    const gone = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'speechSynthesis', 'SpeechSynthesisUtterance'];
    for (const name of gone) Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    (window as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes.createPolicy('default', {
      createHTML: (text: string) => text,
      createScriptURL: (address: string) => address,
      // the last one is what is about to be done with it
      createScript: (text: string, _kind: string, sink: string) => (sink.startsWith('Location') ? null : text),
    });
    const never = { value: () => false, writable: false, configurable: false };
    Object.defineProperty(Document.prototype, 'execCommand', never);
    for (const kind of [HTMLInputElement, HTMLSelectElement]) Object.defineProperty(kind.prototype, 'showPicker', never);
  },
});

// and again from a world the page cannot reach, until it opens a new document
const stopCopy = (event: Event): void => {
  event.preventDefault();
  event.stopImmediatePropagation();
};
for (const type of ['copy', 'cut']) window.addEventListener(type, stopCopy, true);
