import { t } from '../../lib/i18n/index.ts';
import type { ClientSurface, RenderElement } from 'claude-code';
import type { ClientProps } from '../../lib/session.ts';
import { drawFrame, withinBudget, CapacityError } from '../frame.ts';
import {
  ARROW_WINDOW,
  isArrow,
  keyEvents,
  MAX_BATCH,
  MAX_PENDING,
  MAX_PENDING_TEXT,
} from '../../lib/client/messages.ts';
import type { KeyMessage } from '../../lib/client/messages.ts';
import { styles } from '../theme.ts';

interface State {
  epoch: number;
  next: number;
  pending: KeyMessage[];
  latest: ClientProps;
  viewportSent: string;
  arrowsThrough: number;
  cancelRetry?: () => void;
}

const ARROW_RETRY_MS = 750;

function finishArrows(state: State) {
  state.cancelRetry?.();
  state.cancelRetry = undefined;
  state.arrowsThrough = 0;
}

/** Surface input and drawing only: no process, filesystem or host API access. */
export default function StatuslineClient(
  props: ClientProps,
  surface: ClientSurface<State>,
): RenderElement {
  const tr = (key: string) => t(key, props.language);
  let state = surface.state;
  if (state && props.epoch < state.epoch) props = state.latest;
  if (!state || state.epoch !== props.epoch) {
    if (state) finishArrows(state);
    state = {
      epoch: props.epoch,
      next: props.ack + 1,
      pending: [],
      latest: props,
      viewportSent: '',
      arrowsThrough: 0,
    };
    surface.setState(state);
  }
  const active = state;
  const priorAck = active.latest.ack;
  if (props.generation >= active.latest.generation) active.latest = props;
  active.next = Math.max(active.next, active.latest.ack + 1);
  active.pending = active.pending.filter(
    (item) => item.seq > active.latest.ack,
  );
  if (active.arrowsThrough && active.latest.ack >= active.arrowsThrough) finishArrows(active);
  const post = (reason: 'draw' | 'arrow' | 'flush') => {
    const columns = surface.columns || active.latest.columns;
    const rows = surface.rows || active.latest.rows;
    const viewport = columns + ':' + rows;
    const changed = columns !== active.latest.columns || rows !== active.latest.rows;
    if (!active.pending.length && (!changed || active.viewportSent === viewport)) return;
    const resized = active.viewportSent !== viewport;
    const mayWait = reason !== 'flush' && !resized;
    // Allow a few overlapping sends so fast hosts can paint the latest
    // position in the same frame. Slower hosts drain the tail together.
    if (mayWait && active.arrowsThrough - active.latest.ack >= ARROW_WINDOW) return;
    if (resized && active.arrowsThrough) finishArrows(active);
    active.viewportSent = viewport;
    let budget = 48_000;
    const batch: KeyMessage[] = [];
    for (const item of active.pending.slice(0, MAX_BATCH)) {
      const size = JSON.stringify(item).length;
      if (size > budget) break;
      budget -= size;
      batch.push(item);
    }
    if (batch.length && batch.every(item => isArrow(item.event))) {
      const through = batch[batch.length - 1]!.seq;
      // A redraw can deliver older props. Only a new prefix or an explicit
      // flush can send arrows, even after the retry limit was reached.
      if (mayWait && (through <= active.arrowsThrough || (reason === 'draw' && active.latest.ack === priorAck))) return;
      active.arrowsThrough = through;
      // post() has no delivery callback. Retry a lost batch with its original
      // sequence numbers, then let the next key resume even without a reply.
      if (!active.cancelRetry) {
        let retries = 0, lastAck = active.latest.ack;
        const cancel = surface.every(ARROW_RETRY_MS, () => {
          if (active.cancelRetry !== cancel) return;
          // During a long repeat the host may keep advancing without ever
          // catching the latest key. Retry only when it stops advancing.
          if (active.latest.ack !== lastAck) {
            lastAck = active.latest.ack;
            retries = 0;
            return;
          }
          post('flush');
          if (active.cancelRetry === cancel && ++retries === 2) finishArrows(active);
        });
        active.cancelRetry = cancel;
      }
    } else if (active.arrowsThrough) finishArrows(active);
    surface.post({
      epoch: active.epoch,
      columns,
      rows,
      events: batch.map(({ seq, event }) => ({
        seq,
        event: {
          key: event.key,
          ...(event.ctrl ? { ctrl: true } : {}),
          ...(event.shift ? { shift: true } : {}),
          ...(event.meta ? { meta: true } : {}),
          ...(event.text ? { text: true } : {}),
          ...(event.overflow ? { overflow: true } : {}),
        },
      })),
    });
  };
  const stopKeys = surface.onKey((event) => {
    if (active.latest.busy) return;
    if (active.pending.length >= MAX_PENDING ||
        active.pending.reduce((sum, item) => sum + item.event.key.length, 0) + event.key.length > MAX_PENDING_TEXT) {
      if (!active.pending.some(item => item.event.overflow)) {
        active.pending.push({ seq: active.next++, event: { key: 'input-overflow', overflow: true } });
        post('flush');
      }
      return;
    }
    for (const key of keyEvents(event)) {
      active.pending.push({ seq: active.next++, event: key });
    }
    post(isArrow(event) ? 'arrow' : 'flush');
  });
  let tree: RenderElement;
  try {
    tree = drawFrame(surface.elements, active.latest.frame);
    if (!withinBudget(tree)) throw new CapacityError();
  } catch (error) {
    // A later post in the same frame would replace the fault with input.
    stopKeys();
    finishArrows(active);
    surface.post({
      epoch: active.epoch,
      fault: String(error).slice(0, 200) || 'Client drawing failed',
    });
    return surface.elements.Text({
      ...styles.text,
      children: [tr("native.ui.client.surface.client_failed_use_retry_or_close_received_draft")],
    });
  }
  // A fresh acknowledgement sends the next bounded batch of pending events.
  post('draw');
  return tree;
}
