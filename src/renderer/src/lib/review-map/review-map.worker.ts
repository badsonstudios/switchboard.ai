// The Review map's worker (issue 1116): the diff and the parse, off the UI
// thread. A 20-file change of this repository took 170–500 ms to parse alone,
// which on the UI thread is a frozen window.
//
// One request, one answer. The client makes a worker per build and terminates
// it after, so nothing here holds state between maps.
import { errorText } from '../../../../shared/error-text';
import { computeMap, type FileInput } from './compute';

export interface MapRequest {
  files: FileInput[];
}

self.onmessage = (e: MessageEvent<MapRequest>): void => {
  try {
    const { map, stats } = computeMap(e.data.files);
    self.postMessage({ ok: true, map, stats });
  } catch (err) {
    self.postMessage({ ok: false, error: errorText(err) });
  }
};
