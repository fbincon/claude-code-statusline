import { expect, test } from 'claude-code/testing';
import type { ClientKeyEvent, ClientSurface } from 'claude-code';
import { Editor } from '../../lib/editor/draft.ts';
import { clientProps } from '../../lib/session.ts';
import type { View } from '../../lib/session.ts';
import { ARROW_WINDOW, keyEvents, parseBatch, MAX_BATCH, MAX_PENDING } from '../../lib/client/messages.ts';
import StatuslineClient from '../../ui/client/surface.ts';
import { description, readResult, nodeText } from '../fixtures.ts';

function view(): View {
  return {
    editor: new Editor(description(), readResult()),
    input: null,
    preview: null,
    preferences: [],
    preferencesError: '',
    error: '',
    previewError: '',
    previewBusy: false,
    message: '',
    busy: '',
    uncertain: false,
  };
}

test('printable chunks remain atomic text without becoming commands', () => {
  expect(keyEvents({key:'/git'})).toEqual([{key:'/git',text:true}]);
  expect(keyEvents({key:'中文😀'})).toEqual([{key:'中文😀',text:true}]);
  expect(keyEvents({key:'S1Q'})).toEqual([{key:'S1Q',text:true}]);
  for (const key of ['return','pageup','f12','escape']) expect(keyEvents({key})).toEqual([{key}]);
  expect(keyEvents({key:'u',ctrl:true})).toEqual([{key:'u',ctrl:true}]);
});

test('port snapshots can be deeply frozen without freezing the live draft', () => {
  const live = view();
  const snapshot = clientProps(live, 1, 0, 1, 60, 24);
  const freeze = (value: any) => {
    if (!value || typeof value !== 'object') return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  const before = JSON.stringify(snapshot);
  freeze(snapshot);
  live.editor!.instanceAction('main','add','git');
  live.editor!.filter('main', 'git');
  expect(live.editor!.draft.display.instances.filter(i=>i.enabled).map(i=>i.type_id)).toContain('git');
  expect(JSON.stringify(snapshot)).toBe(before);
  expect(Object.keys(snapshot)).not.toContain('view');
  expect(nodeText(snapshot.frame, snapshot.frame.length - 1)).toContain('Model and effort');
});

test('strict batches reject unbounded, malformed and non-increasing input', () => {
  const good = {
    epoch: 1,
    columns: 32,
    rows: 12,
    events: [{ seq: 1, event: { key: 'u', ctrl: true } }],
  };
  expect(parseBatch(good)).toEqual(good);
  for (const bad of [
    null,
    [],
    { ...good, extra: true },
    { ...good, epoch: -1 },
    { ...good, columns: 10001 },
    { ...good, events: Array(MAX_BATCH + 1).fill(good.events[0]) },
    { ...good, events: [...good.events, ...good.events] },
    { ...good, events: [{ seq: 1, event: { key: '\u001b' } }] },
    { ...good, events: [{ seq: 1, event: { key: 's', ctrl: false } }] },
    { ...good, events: [{ seq: 1, event: { key: 's', command: 'save' } }] },
  ])
    expect(parseBatch(bad)).toBeNull();
});

function client() {
  let stored: any;
  let listener!: (event: ClientKeyEvent) => void;
  const sent: any[] = [];
  const timers = new Set<() => void>();
  // Newer hosts also provide window state that the input transport does not use.
  const windowState = { beneath: [], isWindowFocused: true, isMotionReduced: false };
  const surface: ClientSurface<any> = {
    ...windowState,
    get state() {
      return stored;
    },
    setState: (next) => {
      stored = next;
    },
    columns: 60,
    rows: 24,
    elements: {
      Box: ({children = [], ...props}: any) => ({type: 'Box', props, children}),
      Text: ({children = [], ...props}: any) => ({type: 'Text', props, children}),
    } as any,
    onKey: (next) => {
      listener = next;
      return () => { if (listener === next) listener = () => {}; };
    },
    onPointer: () => () => {},
    every: (_ms, tick) => {
      timers.add(tick);
      return () => { timers.delete(tick); };
    },
    post: (data) => {
      sent.push(data);
    },
  };
  return { surface, sent, timers, listener: (event: ClientKeyEvent) => listener(event) };
}

test('the Client posts key modifiers intact for the editor to interpret', () => {
  const { surface, sent, listener } = client();
  StatuslineClient(clientProps(view(), 1, 0, 1, 60, 24), surface);
  const events: ClientKeyEvent[] = [
    { key: 's', ctrl: true, shift: true },
    { key: 's', ctrl: true },
    { key: 'return', ctrl: true },
    { key: 'tab', shift: true },
    { key: '_', ctrl: true, shift: true },
    { key: 's', meta: true },
  ];
  for (const event of events) listener(event);
  expect(parseBatch(sent.at(-1))?.events).toEqual(events.map((event, index) => ({ seq: index + 1, event })));
});

test('same-frame coalescing keeps every pending key; acknowledgements send the next bounded batch', () => {
  const { surface, sent, listener } = client();
  const live = view();
  const first = clientProps(live, 1, 0, 1, 60, 24);
  StatuslineClient(first, surface);
  for (let i = 0; i < 180; i++)
    listener({ key: String.fromCharCode(97 + (i % 26)) });
  expect(sent[sent.length - 1].events).toHaveLength(MAX_BATCH);
  expect(sent[sent.length - 1].events[0].seq).toBe(1);
  StatuslineClient(clientProps(live, 1, MAX_BATCH, 2, 60, 24), surface);
  expect(sent[sent.length - 1].events).toHaveLength(52);
  expect(sent[sent.length - 1].events[0].seq).toBe(129);
  StatuslineClient(clientProps(live, 1, 180, 3, 60, 24), surface);
  StatuslineClient(first, surface); // A late older props delivery cannot rewind.
  listener({ key: 's' });
  expect(sent[sent.length - 1].events[0].seq).toBe(181);
  StatuslineClient(clientProps(live, 2, 0, 4, 60, 24), surface);
  listener({ key: 'q' });
  expect(sent[sent.length - 1].epoch).toBe(2);
  expect(sent[sent.length - 1].events[0].seq).toBe(1);
  StatuslineClient(first, surface); // Old epochs cannot replace a recovered region.
  listener({ key: 's' });
  expect(sent[sent.length - 1].epoch).toBe(2);
  expect(sent[sent.length - 1].events[1].seq).toBe(2);
  for(let i=0;i<8;i++) listener({key:'界'.repeat(12000)});
  const large=sent[sent.length-1];
  expect(JSON.stringify(large).length<50000).toBe(true);
  expect(large.events.filter((item:any)=>item.event.overflow)).toHaveLength(1);
  expect(parseBatch(large)).not.toBeNull();
});

test('arrows can share a frame and a slow host drains the ordered tail in bounded batches', () => {
  const { surface, sent, listener } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  const draw = (ack: number, generation: number) => StatuslineClient({ ...first, ack, generation }, surface);
  draw(0, 1);
  const directions = Array.from({ length: MAX_BATCH + 5 }, (_, i) => i % 3 ? 'down' : 'up');
  const expected = directions.map((key, i) => ({ seq: i + 1, event: { key } }));
  for (const key of directions) listener({ key });
  draw(0, 1);
  expect(sent).toHaveLength(ARROW_WINDOW);
  for (let i = 0; i < ARROW_WINDOW; i++) expect(sent[i].events).toEqual(expected.slice(0, i + 1));
  draw(1, 2);
  draw(0, 1);
  expect(sent).toHaveLength(ARROW_WINDOW + 1);
  expect(sent.at(-1).events).toEqual(expected.slice(1, 1 + MAX_BATCH));
  draw(1 + MAX_BATCH, 3);
  draw(directions.length, 4);
  expect(sent).toHaveLength(ARROW_WINDOW + 2);
  expect(sent.at(-1).events).toEqual(expected.slice(1 + MAX_BATCH));
  expect(sent.every(batch => parseBatch(batch) !== null)).toBe(true);
});

test('resize and an immediate action carry all unacknowledged arrows, and older replies cannot resend them', () => {
  const { surface, sent, listener, timers } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  StatuslineClient(first, surface);
  const moves = Array.from({ length: ARROW_WINDOW + 1 }, (_, i) => i % 2 ? 'down' : 'up');
  for (const key of moves) listener({ key });
  const beforeResize = [...timers][0]!;
  StatuslineClient(first, { ...surface, columns: 32, rows: 12 });
  const events = [...moves, 'down', 'return'].map((key, i) => ({ seq: i + 1, event: { key } }));
  const resized = { epoch: 1, columns: 32, rows: 12, events: events.slice(0, moves.length) };
  expect(sent.at(-1)).toEqual(resized);
  beforeResize();
  expect(sent).toHaveLength(ARROW_WINDOW + 1);
  expect(timers.size).toBe(1);
  [...timers][0]!();
  expect(sent.at(-1)).toEqual(resized);
  listener({ key: 'down' });
  listener({ key: 'return' });
  expect(sent.at(-1).events).toEqual(events);
  expect(timers.size).toBe(0);
  StatuslineClient({ ...first, ack: events.length, generation: 4 }, surface);
  StatuslineClient(first, surface);
  expect(sent).toHaveLength(ARROW_WINDOW + 3);
  listener({ key: 'down' });
  StatuslineClient({ ...first, epoch: 2, generation: 5 }, surface);
  listener({ key: 'up' });
  expect(sent.at(-1).epoch).toBe(2);
  expect(sent.at(-1).events).toEqual([{ seq: 1, event: { key: 'up' } }]);
});

test('partial acknowledgements keep a long repeat moving without redundant timer posts', () => {
  const { surface, sent, listener, timers } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  StatuslineClient(first, surface);
  for (let i = 0; i < ARROW_WINDOW; i++) listener({ key: 'down' });
  for (let ack = 1; ack <= 20; ack++) {
    listener({ key: 'down' });
    expect(sent).toHaveLength(ack + ARROW_WINDOW - 1);
    StatuslineClient({ ...first, ack, generation: ack + 1 }, surface);
    expect(sent.at(-1).events.map((item: any) => item.seq))
      .toEqual(Array.from({ length: ARROW_WINDOW }, (_, i) => ack + 1 + i));
    expect(timers.size).toBe(1);
    [...timers][0]!();
    StatuslineClient(first, surface);
    expect(sent).toHaveLength(ack + ARROW_WINDOW);
  }
  const last = 20 + ARROW_WINDOW;
  StatuslineClient({ ...first, ack: last - 1, generation: last }, surface);
  expect(sent).toHaveLength(last);
  [...timers][0]!(); // The last acknowledgement advanced.
  expect(sent).toHaveLength(last);
  [...timers][0]!(); // Only the remaining unacknowledged key is retried.
  expect(sent).toHaveLength(last + 1);
  expect(sent.at(-1).events).toEqual([{ seq: last, event: { key: 'down' } }]);
  StatuslineClient({ ...first, ack: last, generation: last + 1 }, surface);
  expect(timers.size).toBe(0);
});

test('repeat overflow is bounded, reported once and leaves the next action reachable', () => {
  const { surface, sent, listener } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  StatuslineClient(first, surface);
  for (let i = 0; i < MAX_PENDING + 8; i++) listener({ key: 'down' });
  for (let ack = MAX_BATCH; ack <= MAX_PENDING; ack += MAX_BATCH)
    StatuslineClient({ ...first, ack, generation: ack }, surface);
  expect(sent.at(-1).events).toEqual([{ seq: MAX_PENDING + 1, event: { key: 'input-overflow', overflow: true } }]);
  StatuslineClient({ ...first, ack: MAX_PENDING + 1, generation: MAX_PENDING + 1 }, surface);
  listener({ key: 'return' });
  expect(sent.at(-1).events).toEqual([{ seq: MAX_PENDING + 2, event: { key: 'return' } }]);
});

test('a lost arrow post retries the same sequence and cannot block subsequent input or another epoch', () => {
  const { surface, sent, listener, timers } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  const tick = () => [...timers].forEach(run => run());
  StatuslineClient(first, surface);
  listener({ key: 'down' });
  listener({ key: 'up' });
  expect(timers.size).toBe(1);
  tick();
  expect(sent[2].events).toEqual([{ seq: 1, event: { key: 'down' } }, { seq: 2, event: { key: 'up' } }]);
  tick();
  tick();
  expect(sent[2]).toEqual(sent[1]);
  expect(sent[3]).toEqual(sent[1]);
  StatuslineClient(first, surface);
  expect(sent).toHaveLength(4);
  expect(timers.size).toBe(0);
  listener({ key: 'down' });
  expect(sent[4].events.map((entry: any) => entry.seq)).toEqual([1, 2, 3]);
  StatuslineClient({ ...first, ack: 3, generation: 2 }, surface);
  expect(timers.size).toBe(0);
  listener({ key: 'up' });
  const old = [...timers][0]!;
  StatuslineClient({ ...first, epoch: 2, generation: 3 }, surface);
  old();
  expect(sent).toHaveLength(6);
  expect(timers.size).toBe(0);
});

for (const ack of [0, 1]) test('a drawing fault survives retries and same-frame keys at acknowledgement ' + ack, () => {
  const { surface, sent, listener, timers } = client();
  const first = clientProps(view(), 1, 0, 1, 60, 24);
  StatuslineClient(first, surface);
  listener({ key: 'down' });
  const retry = [...timers][0]!;
  listener({ key: 'up' });
  StatuslineClient({ ...first, ack, generation: 2, frame: [] }, surface);
  expect(timers.size).toBe(0);
  retry();
  listener({ key: 'return' });
  expect(sent).toHaveLength(3);
  expect(sent.at(-1).fault).toContain('Empty presentation frame');
  StatuslineClient({ ...first, epoch: 2, generation: 3 }, surface);
  listener({ key: 'down' });
  expect(sent.at(-1).events).toEqual([{ seq: 1, event: { key: 'down' } }]);
});

test('an indivisible oversized grapheme fails projection without changing its host draft', () => {
  const live = view();
  live.message = 'x' + '\u0301'.repeat(12000);
  const before = JSON.stringify(live);
  expect(() => clientProps(live, 1, 0, 1, 72, 24)).toThrow('capacity budget');
  expect(JSON.stringify(live)).toBe(before);
});
