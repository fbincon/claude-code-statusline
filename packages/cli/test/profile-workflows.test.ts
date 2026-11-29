import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './final-support.js';
import { Session } from '@fbincon/statusline-tui/session';
import type { Backend } from '@fbincon/statusline-tui/session';
import { frame } from '@fbincon/statusline-tui/drawing';
import { BackendError, parseResponse, requestText } from '@fbincon/statusline-core/editor/backend';
import { copyDraft } from '@fbincon/statusline-core/editor/draft';
import type { ConfigTarget } from '@fbincon/statusline-core/contracts/ui';
import { LANGUAGES, t as translate } from '@fbincon/statusline-core/i18n/messages';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { ProfileService } from '../src/config/profiles.js';
import { allFiles } from './runtime-support.js';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';

test('scoped editor save conflicts retain draft/history and winning files until an explicit reviewed retry', async t => {
    for (const kind of ['user','profile','project'] as const) {
        const f=setup(t,true),profiles=new ProfileService(f.service);
        const profile=profiles.mutate({action:'save',name:'Shared',display:defaultDisplay(),expected_revision:profiles.read().revision,
            ...(kind==='project'?{bind_path:f.root}:{})}).profiles[0]!;
        const target:ConfigTarget=kind==='profile'?{kind,id:profile.id}:kind==='project'?{kind,path:f.root}:{kind};
        let attempts=0;
        const backend:Backend={request(operation,payload={}) {
            if(operation==='read' && Object.keys(payload as object).length===0)payload={target};
            if(operation==='apply'){attempts++;assert.deepEqual((payload as {target:ConfigTarget}).target,target);}
            const result=f.protocol.handle(requestText(operation,payload),error=>assert.fail(String(error)));
            return parseResponse(operation,{exitCode:result.status,stdout:JSON.stringify(result.response),stderr:''});
        }};
        const files=()=>Object.fromEntries(Object.entries(allFiles(f.root)).map(([path,bytes])=>[path,{bytes,mode:statSync(join(f.root,path)).mode&0o777}]));
        const session=await Session.open(backend),winner=await Session.open(backend),e=session.state.editor;
        const candidate=copyDraft(e.draft);candidate.display.use_colors=false;e.commitDraft(candidate);
        const baseline=JSON.stringify(e.baseline),history=JSON.stringify(e.history);
        const winning=copyDraft(winner.state.editor.draft);winning.display.palette='ansi';winner.state.editor.commitDraft(winning);await winner.save();
        attempts=0;const saved=files();
        const conflict=(error:unknown)=>error instanceof BackendError && error.code==='profile_conflict';
        await assert.rejects(session.save(),conflict);
        assert.equal(attempts,1);assert.equal(e.saveState,'idle');assert.equal(e.pendingSave,null);
        assert.deepEqual(e.draft,candidate);assert.equal(JSON.stringify(e.baseline),baseline);assert.equal(JSON.stringify(e.history),history);
        assert.deepEqual(e.changeReview?.current?.configuration?.target,target);assert.deepEqual(e.changeReview!.current!.draft,winning);assert.deepEqual(files(),saved);
        await session.key({key:'k'});
        assert.equal(e.changeReview,null);assert.deepEqual(e.draft,candidate);assert.equal(JSON.stringify(e.history),history);assert.deepEqual(files(),saved);assert.equal(attempts,1);
        const newer=profiles.readTarget(target);newer.display.theme='light';profiles.applyTarget({display:newer.display,host:newer.host},newer.revision,target);
        const concurrent=files();await assert.rejects(session.save(),conflict);
        assert.equal(attempts,2);assert.deepEqual(e.draft,candidate);assert.deepEqual(files(),concurrent);
        await session.key({key:'k'});await session.save();
        assert.equal(attempts,3);assert.deepEqual((await backend.request('read')).draft,candidate);assert.equal(e.history.undo.length,0);
    }
});

test('installed-style backend workflow saves a named draft, previews without activation, and protects dirty switching in six languages', async t => {
    for (const language of LANGUAGES) {
        const f=setup(t,true),p=new ProfileService(f.service);
        const display=defaultDisplay();display.statusline_language='ja';
        p.mutate({action:'save',name:'方案 é 👩‍💻',display,expected_revision:p.read().revision});
        const backend:Backend={request(operation,payload={}) {
            if(operation==='read' && Object.keys(payload as object).length===0)payload={target:{kind:'user'}};
            const r=f.protocol.handle(requestText(operation,payload),error=>assert.fail(String(error)));
            return parseResponse(operation,{exitCode:r.status,stdout:JSON.stringify(r.response),stderr:''});
        }};
        const session=await Session.open(backend,language),e=session.state.editor;
        const key=async(key:string,extra={})=>session.key({key,...extra},120,32);
        const before=allFiles(f.root);
        await key('o',{ctrl:true});await key('down');await key('enter');
        assert.equal(e.profiles?.page,'actions');assert.equal(e.profiles?.candidate?.statusline_language,'ja');
        assert.equal(e.draft.display.statusline_language,'en');
        for(const [cols,rows] of [[64,18],[80,24],[120,32]]) {
            const text=frame(session.state,cols!,rows!).rows.flatMap(row=>row.map(s=>s.text)).join('');
            assert(!text.includes('profiles.action.'));assert(!text.includes('profiles.title'));
        }
        assert.deepEqual(allFiles(f.root),before);
        e.draft.display.palette='ansi';
        await key('enter');
        assert.equal(e.profiles?.page,'dirty');
        await key('down');await key('down');await key('enter');
        assert.equal(e.draft.display.palette,'ansi');
        // Re-select the scheme, then explicitly discard and enter its editor.
        await key('down');await key('enter');await key('enter');await key('up');await key('enter');
        assert.equal(e.profiles,null);
        assert.equal(e.draft.display.statusline_language,'ja');
        assert.equal(e.baseline.configuration?.profile_name,'方案 é 👩‍💻');
        e.draft.display.statusline_language='ko';await session.save();
        assert.equal(p.read().profiles[0]!.display.statusline_language,'ko');
        assert.equal(f.display().statusline_language,'en');
    }
});

test('scheme form paste stays text, duplicate overwrite is explicit, and activation remains a draft until Save', async t => {
    const f=setup(t,true),p=new ProfileService(f.service);
    const backend:Backend={request(operation,payload={}) {
        if(operation==='read' && Object.keys(payload as object).length===0)payload={target:{kind:'user'}};
        const r=f.protocol.handle(requestText(operation,payload));
        return parseResponse(operation,{exitCode:r.status,stdout:JSON.stringify(r.response),stderr:''});
    }};
    const session=await Session.open(backend),e=session.state.editor;
    const key=async(key:string,extra={})=>session.key({key,...extra},120,32);
    e.draft.display.statusline_language='ko';
    await key('o',{ctrl:true});await key('down');await key('enter');
    assert.equal(e.profiles?.page,'form');
    await key('sfq 中文',{paste:true});await key('enter');
    assert.equal(e.profiles?.page,'confirm');assert.equal(p.read().profiles.length,0);
    await key('up');await key('enter');assert.equal(p.read().profiles[0]!.name,'sfq 中文');
    assert.equal(f.display().statusline_language,'en');
    // Select saved scheme, activate as default draft, explicitly discard old draft.
    await key('down');await key('enter');await key('down');await key('enter');
    assert.equal(e.profiles?.page,'dirty');
    await key('up');await key('enter');
    assert.equal(e.profiles,null);assert.equal(e.draft.display.statusline_language,'ko');
    assert.equal(f.display().statusline_language,'en');
    await session.save();assert.equal(f.display().statusline_language,'ko');
});

test('save and bind shows both targets, cancels without writes and saves without consuming user-level drafts', async t => {
    const f = setup(t, true), service = new ProfileService(f.service);
    const project = join(f.root, 'project'), alias = join(f.root, 'alias');
    mkdirSync(project);
    symlinkSync(project, alias, 'junction');
    const backend: Backend = { request(operation, payload = {}) {
        const response = f.protocol.handle(requestText(operation, payload));
        return parseResponse(operation, { exitCode: response.status, stdout: JSON.stringify(response.response), stderr: '' });
    } };
    const session = await Session.open(backend, 'en'), editor = session.state.editor;
    const draft = copyDraft(editor.draft);
    draft.display.statusline_language = 'ko';
    draft.host.hide_vim_mode_indicator = true;
    editor.commitDraft(draft);
    const key = (key: string, extra = {}) => session.key({ key, ...extra }, 64, 18);
    const text = () => frame(session.state, 64, 18).rows.flatMap(row => row.map(span => span.text)).join('\n');
    const prepare = async () => {
        for (const step of ['down', 'down', 'enter']) await key(step);
        await key('New scheme', { paste: true });
        await key('enter');
        await key('u', { ctrl: true });
        await key(alias, { paste: true });
        await key('enter');
        assert.equal(editor.profiles?.page, 'confirm');
        assert(text().includes(translate('profiles.confirm_scheme', 'en', { name: 'New scheme' })));
        assert(text().includes(translate('profiles.confirm_project', 'en', { path: '' }).trim()));
        assert.equal(editor.profiles?.projectReview?.root, realpathSync.native(project));
        assert.equal(editor.profiles?.fields[1]?.input.value, alias);
    };
    const initial = allFiles(f.root);
    await key('o', { ctrl: true });
    await prepare();
    await key('enter');
    assert.equal(editor.profiles?.page, 'list');
    assert.deepEqual(allFiles(f.root), initial);
    assert.deepEqual(editor.draft, draft);

    await prepare();
    await key('up');
    await key('enter');
    assert.equal(service.read().profiles[0]?.name, 'New scheme');
    assert.equal(service.read().bindings[0]?.profile_id, service.read().profiles[0]?.id);
    assert.equal(service.read().bindings[0]?.root, realpathSync.native(project));
    assert.equal(editor.baseline.configuration?.target.kind, 'project');
    assert.equal(editor.draft.host.hide_vim_mode_indicator, true);
    assert.equal(editor.modified, true);
    assert.equal(editor.profiles?.message?.key, 'profiles.saved_with_pending');
    assert.equal(f.display().statusline_language, 'en');
});

test('binding reviews show the actual project and scheme and refuse a moved alias before writing', async t => {
    const f = setup(t, true), service = new ProfileService(f.service);
    const first = join(f.root, 'First project'), second = join(f.root, 'Second project'), alias = join(f.root, 'Alias');
    mkdirSync(first); mkdirSync(second);
    symlinkSync(first, alias, 'junction');
    for (const [name, bind_path] of [['First scheme', first], ['Second scheme', second]])
        service.mutate({ action: 'save', name, display: defaultDisplay(), bind_path, expected_revision: service.read().revision });
    const backend: Backend = { request(operation, payload = {}) {
        const response = f.protocol.handle(requestText(operation, payload));
        return parseResponse(operation, { exitCode: response.status, stdout: JSON.stringify(response.response), stderr: '' });
    } };
    const session = await Session.open(backend, 'en'), e = session.state.editor;
    const key = (key: string, extra = {}) => session.key({ key, ...extra }, 64, 18);
    const keys = async (...sequence: string[]) => { for (const k of sequence) await key(k); };
    const text = () => frame(session.state, 64, 18).rows.map(row => row.map(span => span.text).join('')).join('\n');
    const inputAlias = async () => { await key('u', { ctrl: true }); await key(alias, { paste: true }); await key('enter'); };
    const before = allFiles(f.root);
    await key('o', { ctrl: true });
    await keys('down', 'down', 'enter', 'down', 'down', 'down', 'down', 'enter');
    await inputAlias();
    assert.equal(e.profiles?.projectReview?.root, realpathSync.native(first));
    assert.match(text(), /Scheme: Second scheme/u);
    assert.match(text(), /First scheme/u);
    assert.deepEqual(allFiles(f.root), before);
    await key('enter');
    assert.deepEqual(allFiles(f.root), before, 'Cancel did not write configuration');

    await keys('end', 'up', 'enter');
    await inputAlias();
    assert.equal(e.profiles?.projectReview?.root, realpathSync.native(first));
    assert.match(text(), /Scheme: First scheme/u);
    assert.match(text(), /Project: /u);
    assert.deepEqual(allFiles(f.root), before);
    removeTree(alias);
    assert.equal(existsSync(alias), false);
    symlinkSync(second, alias, 'junction');
    await keys('up', 'enter');
    assert.equal(e.profiles?.page, 'form');
    assert.equal(e.profiles?.fields[0]?.input.value, alias);
    assert.equal(e.profiles?.message?.key, 'profiles.error.conflict');
    assert.deepEqual(allFiles(f.root), before, 'The stale approval changed no files');

    await key('enter');
    assert.equal(e.profiles?.projectReview?.root, realpathSync.native(second));
    assert.match(text(), /Scheme: Second scheme/u);
    await keys('up', 'enter');
    assert.deepEqual(service.read().bindings.map(binding => binding.root), [realpathSync.native(first)]);
});

test('a rebound project cannot replace the current draft after a reviewed switch', async t => {
    for (const save of [false, true]) {
        const f = setup(t, true), service = new ProfileService(f.service);
        const project = join(f.root, 'project');
        mkdirSync(project);
        service.mutate({ action: 'save', name: 'Original target', display: defaultDisplay(), bind_path: project, expected_revision: service.read().revision });
        const incoming = service.mutate({ action: 'save', name: 'Other target', display: defaultDisplay(), expected_revision: service.read().revision });
        const other = incoming.profiles.find(profile => profile.name === 'Other target')!;
        const rebind = () => service.mutate({ action: 'bind', path: project, id: other.id, overwrite: true, expected_revision: service.read().revision });
        let writes = 0;
        const backend: Backend = { request(operation, payload = {}) {
            if (operation === 'read' && Object.keys(payload as object).length === 0) payload = { target: { kind: 'user' } };
            const response = f.protocol.handle(requestText(operation, payload));
            const result = parseResponse(operation, { exitCode: response.status, stdout: JSON.stringify(response.response), stderr: '' });
            if (operation === 'apply') { writes++; if (save) rebind(); }
            return result;
        } };
        const session = await Session.open(backend, 'en'), e = session.state.editor;
        const proposed = copyDraft(e.draft);
        proposed.display.statusline_language = 'ko';
        e.commitDraft(proposed);
        const originalHistory = JSON.stringify(e.history);
        await session.key({ key: 'o', ctrl: true }, 64, 18);
        for (const key of ['down', 'down', 'down', 'enter', 'enter']) await session.key({ key }, 64, 18);
        assert.equal(e.profiles?.page, 'dirty');
        const review = frame(session.state, 64, 18).rows.map(row => row.map(span => span.text).join('')).join('\n');
        assert.match(review, /To \(1 projects\): Original target/u);
        if (!save) rebind();
        const before = allFiles(f.root);
        await session.key({ key: 'up' }, 64, 18);
        if (save) await session.key({ key: 'up' }, 64, 18);
        await session.key({ key: 'enter' }, 64, 18);
        assert.equal(e.profiles?.page, 'list');
        assert.equal(e.baseline.configuration?.target.kind, 'user');
        assert.equal(e.profiles?.message?.key, save ? 'profiles.saved_refresh_failed' : 'profiles.error.conflict');
        if (save) {
            const result = frame(session.state, 64, 18).rows.map(row => row.map(span => span.text).join('')).join('\n');
            assert.match(result, /Current draft saved\./u);
        }
        else {
            assert.deepEqual(allFiles(f.root), before);
            assert.equal(JSON.stringify(e.history), originalHistory);
        }
        assert.deepEqual(e.draft, proposed);
        assert.equal(e.modified, !save);
        assert.equal(writes, Number(save));
        assert.equal(f.display().statusline_language, save ? 'ko' : 'en');
        assert.equal(service.readTarget({ kind: 'project', path: project }).configuration.profile_id, other.id);
    }
});

test('a real occupied scheme export path opens an explicit replacement confirmation', async t => {
    const f = setup(t, true), service = new ProfileService(f.service);
    service.mutate({ action: 'save', name: 'Stored scheme', display: defaultDisplay(), expected_revision: service.read().revision });
    const path = join(f.root, 'existing.json');
    writeFileSync(path, 'existing export', { mode: 0o600 });
    const backend: Backend = { request(operation, payload = {}) {
        const response = f.protocol.handle(requestText(operation, payload));
        return parseResponse(operation, { exitCode: response.status, stdout: JSON.stringify(response.response), stderr: '' });
    } };
    const session = await Session.open(backend), editor = session.state.editor;
    const key = (key: string, extra = {}) => session.key({ key, ...extra }, 64, 18);
    await key('o', { ctrl: true });
    for (const step of ['down', 'enter', 'end', 'enter']) await key(step);
    assert.equal(editor.profiles?.page, 'form');
    await key('u', { ctrl: true });
    await key(path, { paste: true });
    for (const step of ['enter', 'up', 'enter']) await key(step);
    assert.equal(editor.profiles?.page, 'confirm');
    assert.equal(editor.profiles?.uncertain, false);
    assert.equal(editor.profiles?.confirmation?.kind, 'export');
    assert.equal(editor.profiles?.message?.key, 'profiles.overwrite');
    await key('enter');
    assert.equal(editor.profiles?.page, 'list');
    assert.equal(readFileSync(path, 'utf8'), 'existing export');
});
