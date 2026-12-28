import type { AgentInfo, On, RenderInput } from 'claude-code';
import { expect, mock, test, type Engine } from 'claude-code/testing';

const OPTIONS = { options: {
  backendExecutable: '/node with spaces/node', backendArgs: '["/entry 中文 & $`/main.js"]',
  configDir: '/different', backendVersion: 'test-version', installationId: 'test-installation',
} };
const START = { surface: 'terminal' as const, isInteractive: true, cwd: '/project' };
type Row = RenderInput<'AgentRow', 'terminal'>;
type Mode = 'mod' | 'standby' | 'pass';
interface Request {
  argv: readonly string[]; operation: string; data: {
    protocol: number; session_id: string; cwd: string; host_version: string; backend_version: string; installation_id: string;
    workspace?: { project_dir: string };
    confirmation?: string; columns?: number; tasks?: { id: string; [key: string]: unknown }[]; reuse?: string;
  };
}
function agent(id: string, extra: Partial<AgentInfo> = {}): AgentInfo {
  return { id, description: 'Test', label: '文件', type: 'Explore', kind: 'local_agent', status: 'running',
    taskStatus: 'running', startTime: 100, tokenCount: 900, tokenSamples: [900], cwd: '/worktree', hasRow: true, ...extra };
}
function event(item: AgentInfo, rowIds: string[], extra: Partial<Row['props']> = {}): Row {
  return { component: 'AgentRow', surface: 'terminal', requestId: item.id,
    props: { ...item, columns: 42, rowIds, isHidden: false, ...extra } };
}
function setup(on: On, engine: Engine, configuredDirectory = '/config 中文') {
  const clock = mock.clock(on, { now: 1000 });
  mock.env(on, { CLAUDE_CONFIG_DIR: configuredDirectory });
  const parent = agent('a', { name: '父', model: 'sonnet', effort: 'high', contextWindowSize: 200000 });
  const child = agent('b', { parentId: 'a', status: 'waiting', taskStatus: 'completed' });
  const grandchild = agent('c', { parentId: 'b' });
  const controls = {
    mode: 'mod' as Mode, confirmation: undefined as string | undefined, session: 'session-1',
    getSession: undefined as (() => Promise<string>) | undefined,
    project: '/different project',
    loadedMode: undefined as Mode | undefined, readyMode: 'mod' as Mode,
    agents: [parent, child, grandchild], body: (id: string): string | undefined => id === 'b' ? '' : '中文 ' + id,
    getAgents: undefined as (() => Promise<AgentInfo[]>) | undefined,
    batch: undefined as ((req: Request) => Promise<string> | string) | undefined,
    calls: [] as Request[], draws: [] as Row['props'][], invalidations: 0,
    readyBodies: [] as (string | undefined)[],
  };
  on('session.start', ($, e) => ({ cwd: e.cwd }));
  on('session.end', ($, e) => ({ sessionId: e.sessionId }));
  on('session.id', async () => ({ value: await (controls.getSession?.() ?? controls.session) }));
  on('session.cwd', () => ({ value: '/project' }));
  on('session.root', () => ({ value: controls.project }));
  on('session.version', () => ({ value: { version: '2.1.332' } }));
  on('agent.list', async () => ({ value: await (controls.getAgents?.() ?? controls.agents) }));
  on('ui.invalidate', () => { controls.invalidations++; return { value: undefined }; });
  on('ui.render', { component: 'AgentRow' }, ($, e) => {
    controls.draws.push(e.props);
    return { type: 'Text', props: {}, children: [e.props.body ?? 'host'] };
  });
  function request(argv: readonly string[], input?: string) {
    const operation = argv.find(arg => arg.startsWith('--agent-row-'))!.slice('--agent-row-'.length);
    const req: Request = { argv, operation, data: JSON.parse(input ?? '{}') };
    controls.calls.push(req);
    if (operation === 'ready') controls.readyBodies.push(controls.draws.at(-1)?.body);
    return req;
  }
  async function response(req: Request) {
    const { operation } = req;
    return operation === 'batch' && controls.batch ? await controls.batch(req) : JSON.stringify({
      protocol: 1, mode: operation === 'ready' ? controls.readyMode : operation === 'loaded' ? controls.loadedMode ?? controls.mode : controls.mode,
      ...(operation === 'batch' ? { confirmation: controls.confirmation } : {}),
      rows: operation === 'batch' ? req.data.tasks!.map(t => ({ id: t.id, body: controls.body(t.id) })) : [],
    });
  }
  on('process.run', async ($, e) => {
    const stdout = await response(request(e.argv, e.init?.stdin));
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } };
  });
  on('process.spawn', async function* ($, e) {
    const stdout = await response(request(e.argv, e.input));
    const split = Math.floor(stdout.length / 2);
    yield { stream: 'stdout', text: stdout.slice(0, split) };
    yield { stream: 'stdout', text: stdout.slice(split) };
    return { value: { code: 0, signal: null } };
  });
  async function paint(...events: Row[]) {
    const drawing = Promise.all(events.map(row => engine.ui.render(row)));
    await clock.settle();
    return drawing;
  }
  return { clock, controls, parent, child, grandchild, paint };
}

test('blank host configuration selects the bound Agent Rows directory', OPTIONS, async ($, on) => {
  const { controls } = setup(on, $, ' \t\u3000');
  await $.session.start(START);
  expect(controls.calls.find(c => c.operation === 'loaded')!.argv.slice(-2)).toEqual(['--config-dir', '/different']);
});

test('batches concurrent rows in host order and computes per-level budgets with the classic fields', OPTIONS, async ($, on) => {
  const { controls, parent, child, grandchild, paint } = setup(on, $);
  await $.session.start(START);
  const ids = ['b', 'a', 'c'];
  await paint(event(grandchild, ids), event(parent, ids), event(child, ids));
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded', 'batch']);
  const batch = controls.calls[1]!;
  expect(batch.argv).toEqual(['/node with spaces/node', '/entry 中文 & $`/main.js', 'render-subagents', '--agent-row-batch', '--config-dir', '/config 中文']);
  expect([batch.data.protocol, batch.data.session_id, batch.data.cwd, batch.data.host_version, batch.data.backend_version, batch.data.installation_id])
    .toEqual([1, 'session-1', '/project', '2.1.332', 'test-version', 'test-installation']);
  expect(batch.data.workspace).toEqual({ project_dir: '/different project' });
  const tasks = batch.data.tasks!;
  expect(tasks.map(t => [t.id, t._row_columns])).toEqual([['b', 40], ['a', 42], ['c', 38]]);
  expect(tasks.map(t => t._row_nested)).toEqual([true, undefined, true]);
  expect([tasks[0]!.type, tasks[0]!.agentType, tasks[0]!.status]).toEqual(['local_agent', 'Explore', 'completed']);
  expect('model' in tasks[0]!).toBe(false);
  expect([tasks[1]!.model, tasks[1]!.effort, tasks[1]!.tokenCount, tasks[1]!.contextWindowSize, tasks[1]!.cwd])
    .toEqual(['sonnet', 'high', 900, 200000, '/worktree']);
  expect(controls.draws.find(p => p.id === 'b')?.isHidden).toBe(true);
  expect(controls.draws.find(p => p.id === 'a')?.body).toBe('中文 a');
  await paint(event(parent, ids, { columns: 2 }));
  expect(controls.calls.at(-1)?.data.tasks?.map(t => t._row_columns)).toEqual([0, 2, 0]);
  await paint(event(parent, ['a'], { columns: 0 }));
  expect(controls.calls.at(-1)?.data.columns).toBe(0);
  await paint(event(parent, ['a'], { columns: undefined }));
  expect(controls.calls.at(-1)?.data.columns).toBe(80);
});

test('unavailable session root leaves the batch cwd and rows intact', OPTIONS, async ($, on) => {
  const { controls, parent, paint } = setup(on, $);
  controls.project = '';
  await $.session.start(START);
  await paint(event(parent, ['a']));
  expect(controls.calls.at(-1)?.data.cwd).toBe('/project');
  expect(controls.calls.at(-1)?.data.workspace).toBeUndefined();
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
});

test('the same cwd keeps an observed project root through an unavailable read', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  await paint(event(parent, ['a']));
  controls.project = '';
  await clock.advance(5000);
  await paint(event(parent, ['a']));
  expect(controls.calls.at(-1)?.data.workspace).toEqual({ project_dir: '/different project' });
  controls.project = '/moved project';
  await clock.advance(5000);
  await paint(event(parent, ['a']));
  expect(controls.calls.at(-1)?.data.workspace).toEqual({ project_dir: '/moved project' });
});

test('passes pre-existing bodies, hidden rows, missing bodies, disabled mode, and unsupported surfaces through', OPTIONS, async ($, on) => {
  const { controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  await paint(event(parent, ['a'], { body: 'foreign' }));
  await paint(event(parent, ['a'], { body: '', isHidden: true }));
  await paint(event(parent, ['a'], { isHidden: true }));
  expect(controls.draws.map(p => [p.body, p.isHidden])).toEqual([['foreign', false], ['', true], [undefined, true]]);
  controls.body = () => undefined;
  await paint(event(parent, ['a'], { columns: 20 }));
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  controls.mode = 'pass';
  controls.body = () => 'ignore';
  await paint(event(parent, ['a'], { columns: 21 }));
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  const count = controls.calls.length;
  await $.ui.render({ ...event(parent, ['a']), surface: 'vscode' });
  await paint(event(parent, ['not-this-row']));
  expect(controls.calls.length).toBe(count);
});

test('batches upstream presentation independently of agent list updates and passes each override through', OPTIONS, async ($, on) => {
  const { controls, parent, paint } = setup(on, $);
  const sibling = agent('b'), ids = [parent.id, sibling.id];
  controls.agents = [parent, sibling];
  await $.session.start(START);
  const disposition = () => controls.calls.at(-1)?.data.tasks?.map(row => row._row_upstream);

  await paint(event(parent, ids, { isHidden: true }));
  expect(disposition()).toEqual(['hidden', undefined]);
  expect(controls.draws.at(-1)?.isHidden).toBe(true);
  await paint(event(parent, ids, { body: '' }));
  expect(controls.draws.at(-1)?.body).toBe('');

  await paint(event({ ...sibling, tokenCount: 901 }, ids));
  expect(disposition()).toEqual(['hidden', undefined]);
  await paint(event(parent, ids, { body: 'foreign body' }));
  expect(disposition()).toEqual(['body', undefined]);
  expect(controls.draws.at(-1)?.body).toBe('foreign body');

  await paint(event(parent, ids));
  expect(disposition()).toEqual([undefined, undefined]);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
});

test('a real standby row, including a hidden result, passes through before lifecycle confirmation', OPTIONS, async ($, on) => {
  const { clock, controls, child, paint } = setup(on, $);
  controls.mode = 'standby'; controls.confirmation = 'proof';
  await $.session.start(START);
  await $.session.start(START);
  await clock.advance(1);
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded']);
  await paint(event(child, ['b'], { body: 'old command' }));
  expect(controls.draws.at(-1)?.body).toBe('old command');
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded', 'batch', 'ready']);
  expect(controls.readyBodies).toEqual(['old command']);
  const ack = controls.calls.at(-1)!;
  expect(ack.data.confirmation).toBe('proof');
  expect(ack.data.session_id).toBe('session-1');
  await paint(event(child, ['b'], { body: 'old command' }));
  await clock.advance(1);
  expect(controls.calls.filter(c => c.operation === 'ready').length).toBe(1);
});

test('hot load is scheduled outside paint; invalid output, missing roster and unavailable proof preserve the row', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.ui.render(event(parent, ['a']));
  expect(controls.calls.length).toBe(0);
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  await clock.advance(1);
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded']);
  controls.batch = () => '{"protocol":1,"mode":"mod","confirmation":"bad","rows":[{"id":"else","body":"wrong"}]}';
  await paint(event(parent, ['a']));
  await paint(event(parent, ['a']));
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded', 'batch']);
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  controls.batch = undefined;
  await clock.advance(5000);
  await paint(event(parent, ['a']));
  await paint(event(parent, ['a']));
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  await paint(event(parent, ['a','unseen']));
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  expect(controls.calls.filter(c => c.operation === 'ready').length).toBe(0);
});

test('an old in-flight width cannot replace a new frame or confirm an earlier candidate', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  controls.batch = async req => {
    if (req.data.columns === 24) return batchRows(req, () => '中文 a');
    await pending;
    return '{"protocol":1,"mode":"mod","confirmation":"old","rows":[{"id":"a","body":"stale"}]}';
  };
  const first = $.ui.render(event(parent, ['a']));
  await clock.settle();
  expect(controls.calls.at(-1)?.operation).toBe('batch');
  const second = $.ui.render(event(parent, ['a'], { columns: 24 }));
  await clock.settle();
  await second;
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  release();
  await first;
  expect(controls.draws.some(p => p.body === 'stale')).toBe(false);
  controls.batch = undefined;
  await paint(event(parent, ['a'], { columns: 24 }));
  await clock.advance(1);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  expect(controls.calls.filter(c => c.operation === 'ready').length).toBe(0);
});

test('ending a session cancels timers and old proof; a new session independently loads', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  controls.confirmation = 'abandoned'; controls.mode = 'standby';
  controls.batch = async () => {
    await clock.sleep(100);
    return JSON.stringify({ protocol: 1, mode: 'standby', confirmation: 'abandoned', rows: [{ id: 'a', body: 'old session' }] });
  };
  const drawing = $.ui.render(event(parent, ['a']));
  await clock.settle();
  await $.session.end({ sessionId: controls.session, resume: { id: controls.session }, reason: 'other' });
  await drawing;
  await clock.advance(5000);
  await paint(event(parent, ['a']));
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded','batch']);
  controls.session = 'session-2';
  await $.session.start(START);
  expect(controls.calls.at(-1)?.data.session_id).toBe('session-2');
  expect(controls.calls.at(-1)?.operation).toBe('loaded');
});

test('transient pass replies do not mark loading or automatic handoff successful', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  controls.loadedMode = 'pass';
  await $.session.start(START);
  controls.loadedMode = 'standby'; controls.mode = 'standby'; controls.readyMode = 'pass';
  controls.confirmation = 'same-proof';
  await paint(event(parent, ['a'], { body: 'legacy' }));
  expect(controls.draws.at(-1)?.body).toBe('legacy');
  await clock.advance(1);
  await paint(event(parent, ['a'], { body: 'legacy' }));
  await clock.advance(1);
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded','loaded','batch','ready']);
  await paint(event(parent, ['a'], { body: 'legacy' }));
  await clock.advance(1);
  expect(controls.calls.filter(c => c.operation === 'ready').length).toBe(1);
  controls.readyMode = 'mod';
  await clock.advance(5000);
  await paint(event(parent, ['a'], { body: 'legacy' }));
  await paint(event(parent, ['a'], { body: 'legacy' }));
  await clock.advance(1);
  expect(controls.calls.filter(c => c.operation === 'ready').map(c => c.data.confirmation)).toEqual(['same-proof','same-proof']);
  controls.mode = 'mod';
  await paint(event(parent, ['a']));
  await paint(event(parent, ['a']));
  await clock.advance(1);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  expect(controls.calls.filter(c => c.operation === 'ready').length).toBe(2);
});

test('slow batches release the host row before its first-paint deadline and redraw the current result', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  controls.batch = async () => {
    await delayed;
    return '{"protocol":1,"mode":"mod","rows":[{"id":"a","body":"ready"}]}';
  };
  const first = $.ui.render(event(parent, ['a']));
  await clock.settle();
  await clock.advance(175);
  await first;
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  await paint(event(parent, ['a'], { body: 'foreign' }));
  expect(controls.draws.at(-1)?.body).toBe('foreign');
  expect(controls.calls.filter(c => c.operation === 'batch').length).toBe(1);
  release();
  await clock.settle();
  expect(controls.invalidations).toBeGreaterThan(0);
  await paint(event(parent, ['a']));
  expect(controls.draws.at(-1)?.body).toBe('ready');
});

test('a batch denied after loading re-registers its live session outside paint', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  controls.mode = 'pass';
  await paint(event(parent, ['a']));
  controls.mode = 'mod';
  await paint(event(parent, ['a']));
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded', 'batch']);
  await clock.advance(5000);
  await paint(event(parent, ['a']));
  expect(controls.calls.map(c => c.operation)).toEqual(['loaded', 'batch', 'loaded', 'batch']);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
});

const FIVE = ['a', 'b', 'c', 'd', 'e'];

function fiveAgents() {
  return FIVE.map(id => agent(id, { name: 'Agent ' + id }));
}

function batchRows(req: Request, bodies: (id: string) => string) {
  return JSON.stringify({ protocol: 1, mode: 'mod',
    rows: req.data.tasks!.map(task => ({ id: task.id, body: bodies(task.id) })) });
}

for (const limit of [0, 1, 5]) {
  test('five warm rows preserve bodies and hides through three slow refreshes at limit ' + limit,
    OPTIONS, async ($, on) => {
      const { clock, controls, paint } = setup(on, $);
      controls.agents = fiveAgents();
      let version = 0;
      const body = (id: string) => FIVE.indexOf(id) < limit ? id + ':' + version : '';
      controls.body = body;
      const draw = () => Promise.all(controls.agents.map(item => $.ui.render(event(item, FIVE))));
      const observed = () => controls.draws.splice(0).map(props => [props.id, props.body, props.isHidden]);
      const expected = () => FIVE.map(id => [id, body(id), body(id) === '']);
      await $.session.start(START);
      await paint(...controls.agents.map(item => event(item, FIVE)));
      expect(observed()).toEqual(expected());
      for (let i = 0; i < 3; i++) {
        controls.batch = async req => {
          await clock.sleep(200);
          return batchRows(req, body);
        };
        await clock.advance(5000);
        const pending = draw();
        await clock.settle();
        expect(controls.draws.length).toBe(5);
        await clock.advance(150);
        await pending;
        expect(observed()).toEqual(expected());
        version++;
        await clock.advance(50);
        await draw();
        expect(observed()).toEqual(expected());
      }
    });
}

test('three 100 ms warm snapshots survive mid-batch token updates and coalesce each follow-up', OPTIONS, async ($, on) => {
  const { clock, controls, paint } = setup(on, $);
  controls.agents = fiveAgents();
  controls.body = id => id + ':900';
  const draw = (items = controls.agents) => Promise.all(items.map(item => $.ui.render(event(item, FIVE))));
  const update = (tokenCount: number) => {
    controls.agents[0] = { ...controls.agents[0]!, tokenCount };
  };
  const batches = () => controls.calls.filter(call => call.operation === 'batch');
  await $.session.start(START);
  await paint(...controls.agents.map(item => event(item, FIVE)));
  controls.draws.length = 0;
  controls.batch = async req => {
    await clock.sleep(100);
    return JSON.stringify({ protocol: 1, mode: 'mod', rows: req.data.tasks!.map(task => ({
      id: task.id, body: task.id + ':' + task.tokenCount,
    })) });
  };
  update(1000);
  await draw();
  await clock.settle();
  expect(controls.draws.map(row => row.body)).toEqual(FIVE.map(id => id + ':900'));
  for (const tokens of [1000, 2000, 3000]) {
    expect(batches().at(-1)?.data.tasks?.[0]?.tokenCount).toBe(tokens);
    await clock.advance(50);
    const previous = controls.draws.at(-5)?.body;
    update(tokens + 250);
    const changing = draw([controls.agents[0]!]);
    update(tokens + 1000);
    const latest = draw([controls.agents[0]!]);
    await clock.settle();
    await Promise.all([changing, latest]);
    expect(controls.draws.slice(-2).map(row => row.body)).toEqual([previous, previous]);
    await clock.advance(50);
    await draw();
    expect(controls.draws.at(-5)?.body).toBe('a:' + tokens);
  }
  await clock.advance(100);
  await draw();
  expect(controls.draws.at(-5)?.body).toBe('a:4000');
  expect(batches().map(call => call.data.tasks?.[0]?.tokenCount)).toEqual([900, 1000, 2000, 3000, 4000]);
});

test('a replacement width and ordered roster paint before the original 2.8 s batch ends', OPTIONS, async ($, on) => {
  const { clock, controls, paint } = setup(on, $);
  controls.agents = fiveAgents();
  controls.batch = async req => {
    if (req.data.columns === 120) await clock.sleep(2800);
    return batchRows(req, id => id + ':' + req.data.columns);
  };
  await $.session.start(START);
  const old = $.ui.render(event(controls.agents[0]!, FIVE, { columns: 120 }));
  await clock.advance(150);
  await old;
  const ids = ['e', 'd', 'c', 'a'];
  await paint(event(controls.agents[0]!, ids, { columns: 80 }));
  expect(controls.draws.at(-1)?.body).toBe('a:80');
  expect(controls.calls.at(-1)?.data.tasks?.map(task => task.id)).toEqual(ids);
  await clock.advance(2650);
  await paint(event(controls.agents[0]!, ids, { columns: 80 }));
  expect(controls.draws.at(-1)?.body).toBe('a:80');
});

test('explicit disabled and standby responses release a warm custom frame', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  const row = event(parent, ['a']);
  const draw = async () => { await paint(row); return controls.draws.at(-1)?.body; };
  await $.session.start(START);
  expect(await draw()).toBe('中文 a');
  controls.batch = () => '{"protocol":1,"mode":"mod","rows":[]}';
  await clock.advance(5000);
  expect(await draw()).toBe('中文 a');
  expect(await draw()).toBeUndefined();
  controls.batch = undefined;
  await clock.advance(5000);
  expect(await draw()).toBeUndefined();
  expect(await draw()).toBe('中文 a');
  controls.batch = () => '{"protocol":1,"mode":"standby","unavailable":true,"rows":[]}';
  await clock.advance(5000);
  expect(await draw()).toBe('中文 a');
  expect(await draw()).toBeUndefined();
  await paint(event(parent, ['a'], { body: 'third party' }));
  expect(controls.draws.at(-1)?.body).toBe('third party');
});

test('transient replies never publish partial bodies and an unvalidated frame expires', OPTIONS, async ($, on) => {
  const { clock, controls, parent, child, paint } = setup(on, $);
  const rows = [event(parent, ['a', 'b']), event(child, ['a', 'b'])];
  const draw = async () => {
    await paint(...rows);
    return controls.draws.slice(-2).map(row => [row.body, row.isHidden]);
  };
  const original = [['中文 a', false], ['', true]];
  await $.session.start(START);
  expect(await draw()).toEqual(original);
  controls.batch = () => '{"protocol":1,"mode":"mod","rows":[{"id":"a","body":"partial"}]}';
  await clock.advance(5000);
  await draw();
  expect(await draw()).toEqual(original);
  controls.batch = () => '{"protocol":1,"mode":"mod","unavailable":true,"rows":[]}';
  await clock.advance(5000);
  await draw();
  expect(await draw()).toEqual(original);
  await clock.advance(2999);
  expect(await draw()).toEqual(original);
  await clock.advance(1);
  expect(await draw()).toEqual([[undefined, false], [undefined, false]]);
});

test('an older layout observation resumed after session lookup cannot replace a later one', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  let release!: (session: string) => void;
  const waiting = new Promise<string>(resolve => { release = resolve; });
  controls.getSession = () => waiting;
  const older = $.ui.render(event(parent, ['a'], { columns: 120 }));
  await clock.settle();
  controls.getSession = undefined;
  await paint(event(parent, ['a'], { columns: 80 }));
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  release(controls.session);
  await older;
  await clock.settle();
  expect(controls.calls.filter(call => call.operation === 'batch').map(call => call.data.columns)).toEqual([80]);
  await paint(event(parent, ['a'], { columns: 80 }));
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
});

test('a lookup from an ended session cannot populate its resumed instance with the same ID', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  await $.session.start(START);
  let release!: (session: string) => void;
  const waiting = new Promise<string>(resolve => { release = resolve; });
  controls.getSession = () => waiting;
  const older = $.ui.render(event(parent, ['a'], { columns: 120 }));
  await clock.settle();
  controls.getSession = undefined;
  await $.session.end({ sessionId: controls.session, resume: { id: controls.session }, reason: 'other' });
  await $.session.start(START);
  release(controls.session);
  await clock.settle();
  await older;
  expect(controls.draws.at(-1)?.body).toBeUndefined();
  expect(controls.calls.map(call => call.operation)).toEqual(['loaded', 'loaded']);
  await paint(event(parent, ['a'], { columns: 80 }));
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  expect(controls.calls.filter(call => call.operation === 'batch').map(call => call.data.columns)).toEqual([80]);
});

test('a sibling in the current instance can finish its lookup behind a newer ingress', OPTIONS, async ($, on) => {
  const { clock, controls, parent, child, paint } = setup(on, $);
  await $.session.start(START);
  let release!: (session: string) => void;
  const waiting = new Promise<string>(resolve => { release = resolve; });
  controls.getSession = () => waiting;
  const sibling = $.ui.render(event({ ...child, tokenCount: 555 }, ['a', 'b']));
  await clock.settle();
  controls.getSession = undefined;
  await paint(event(parent, ['a', 'b']));
  release(controls.session);
  await sibling;
  await clock.settle();
  const batches = controls.calls.filter(call => call.operation === 'batch');
  expect(batches.map(call => call.data.tasks?.[1]?.tokenCount)).toEqual([900, 555]);
  expect(controls.draws.at(-1)?.isHidden).toBe(true);
});

test('a stuck host lookup times out and cannot launch after a later warm refresh recovers', OPTIONS, async ($, on) => {
  const { clock, controls, parent, paint } = setup(on, $);
  const row = event(parent, ['a']);
  await $.session.start(START);
  await paint(row);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  let release!: (items: AgentInfo[]) => void;
  const waiting = new Promise<AgentInfo[]>(resolve => { release = resolve; });
  controls.getAgents = () => waiting;
  await clock.advance(5000);
  await paint(row);
  expect(controls.draws.at(-1)?.body).toBe('中文 a');
  await clock.advance(3000);
  controls.getAgents = undefined;
  controls.body = () => 'recovered';
  await clock.advance(2000);
  await paint(row);
  await paint(row);
  expect(controls.draws.at(-1)?.body).toBe('recovered');
  release([parent]);
  await clock.settle();
  expect(controls.calls.filter(call => call.operation === 'batch').length).toBe(2);
});

test('retained terminal rows recheck without rerendering and drop cached ownership on a route change', OPTIONS, async ($, on) => {
  const { clock, controls, paint } = setup(on, $);
  const ids = ['a', 'b', 'c', 'd', 'e'];
  controls.agents = ids.map(id => agent(id, { status: 'idle', taskStatus: 'completed' }));
  const reuse = 'a'.repeat(64);
  let full = 0, checked = 0, enabled = true;
  controls.batch = ({ data }) => {
    if (!enabled) return '{"protocol":1,"mode":"pass","rows":[]}';
    if (data.reuse === reuse) {
      checked++;
      return JSON.stringify({ protocol: 1, mode: 'mod', rows: [], reuse, unchanged: true });
    }
    full++;
    return JSON.stringify({ protocol: 1, mode: 'mod', reuse,
      rows: ids.map(id => ({ id, body: id === 'b' ? '' : 'saved ' + id })) });
  };
  await $.session.start(START);
  await paint(...controls.agents.map(row => event(row, ids)));
  expect(controls.draws.map(row => [row.id, row.body, row.isHidden])).toEqual(
    ids.map(id => [id, id === 'b' ? '' : 'saved ' + id, id === 'b']));
  for (let tick = 0; tick < 3; tick++) {
    await clock.advance(5000);
    await clock.settle();
  }
  expect([full, checked, controls.invalidations]).toEqual([1, 3, 0]);
  await paint(event(controls.agents[1]!, ids));
  expect(controls.draws.at(-1)?.isHidden).toBe(true);
  enabled = false;
  await clock.advance(5000);
  await clock.settle();
  expect(controls.invalidations).toBe(1);
  await paint(event(controls.agents[0]!, ids));
  expect(controls.draws.at(-1)?.body).toBeUndefined();
});
