import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { File } from 'node:buffer';
import { createNodeDirectoryHandle } from '../scripts/lib/node-directory-handle.mjs';
import { createSourceLoader } from './vite-source-loader.mjs';

const source = await createSourceLoader();
const { LocalDirectoryBackend } = await source.load('local-directory-backend.ts');
const { createEmptyState } = await source.load('domain.ts');
const paths = [];
const channels = [];
const oldBroadcastChannel = globalThis.BroadcastChannel;
globalThis.BroadcastChannel = undefined;
after(async () => {
  for (const backend of channels) backend.close();
  globalThis.BroadcastChannel = oldBroadcastChannel;
  await source.close();
  for (const directory of paths) await fs.rm(directory, { recursive: true, force: true });
});
function localDate(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function task() { return { id: 'version-task', title: 'Version task', notes: '', descriptionMarkdown: '', priority: 'low', dueDate: '', tag: '', status: 'active', folderId: null, order: 0, resolvedAt: null, pendingResolution: null, rescheduleHistory: [], statusHistory: [], createdAt: Date.now(), updatedAt: Date.now() }; }
async function fixture(options) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduler-record-versions-'));
  paths.push(directory);
  const handle = await createNodeDirectoryHandle(directory, options);
  const backend = new LocalDirectoryBackend(handle);
  channels.push(backend);
  await backend.saveWorkspaceIndex({ ...createEmptyState(), tasks: [task()] });
  return { directory, handle, backend, taskFile: path.join(directory, 'tasks', 'version-task', 'task.json') };
}
function input(markdown, workDate = localDate()) { return { taskId: 'version-task', workDate, contentMarkdown: markdown, progressPercent: null }; }

async function withChangeMessages(operation) {
  const previous = globalThis.BroadcastChannel;
  const messages = [];
  globalThis.BroadcastChannel = class {
    constructor(name) { this.name = name; }
    postMessage(message) { messages.push({ channel: this.name, ...message }); }
    close() {}
  };
  try { return await operation(messages); }
  finally { globalThis.BroadcastChannel = previous; }
}

test('loading a missing workspace identity persists one stable UUID without changing revisions or task content', async () => {
  const writes = [];
  const { backend, directory, handle, taskFile } = await fixture({ beforeWrite(target) { writes.push(target); } });
  await backend.saveDescription('version-task', '# Preserved task description\n\nOriginal content.');
  const record = await backend.saveWorkLog(input('# Preserved worklog\n\nOriginal progress and version chain.'));
  const indexFile = path.join(directory, 'workspace.json');
  const existingBytes = await fs.readFile(indexFile, 'utf8');
  const existing = JSON.parse(existingBytes);
  writes.length = 0;
  const alreadyIdentified = await backend.loadWorkspace();
  assert.equal(alreadyIdentified.workspaceId, existing.workspaceId);
  assert.equal(await fs.readFile(indexFile, 'utf8'), existingBytes, 'An existing identity must not rewrite the index');
  assert.deepEqual(writes, []);

  const legacy = { ...existing };
  delete legacy.workspaceId;
  await fs.writeFile(indexFile, JSON.stringify(legacy));
  const contentFiles = [taskFile, path.join(directory, 'tasks', 'version-task', 'description.md'), path.join(directory, 'tasks', 'version-task', 'worklogs', `${record.id}.md`)];
  const originalContent = await Promise.all(contentFiles.map((file) => fs.readFile(file, 'utf8')));
  writes.length = 0;
  const loaded = await backend.loadWorkspace();
  assert.match(loaded.workspaceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  const upgradedBytes = await fs.readFile(indexFile, 'utf8');
  const upgraded = JSON.parse(upgradedBytes);
  assert.deepEqual(upgraded, { ...legacy, workspaceId: loaded.workspaceId }, 'Identity migration must preserve every existing index field, including revisions and snapshot ancestry');
  assert.deepEqual(loaded.state, alreadyIdentified.state);
  assert.deepEqual(await Promise.all(contentFiles.map((file) => fs.readFile(file, 'utf8'))), originalContent);
  assert.ok(writes.every((file) => path.dirname(file) === directory && (file === indexFile || /^tmp-[0-9a-f-]+-workspace\.json$/i.test(path.basename(file)))), 'Identity migration may only write the index and its verification temporary file');
  assert.equal(writes.filter((file) => file === indexFile).length, 1, 'Only one index update should persist the missing identity');

  const reopened = new LocalDirectoryBackend(handle);
  channels.push(reopened);
  writes.length = 0;
  assert.equal((await reopened.loadWorkspace()).workspaceId, loaded.workspaceId, 'A new backend instance must reuse the persisted UUID');
  assert.equal(await fs.readFile(indexFile, 'utf8'), upgradedBytes);
  assert.deepEqual(writes, [], 'A later load must not perform the identity migration again');
});

test('the current workspace identity follows an imported snapshot and restoration of the original snapshot', async () => {
  const { backend, directory } = await fixture();
  const record = await backend.saveWorkLog(input('Record retained while replacing workspace identity'));
  const original = await backend.exportSnapshot();
  const originalId = original.metadata.workspaceId;
  assert.equal(backend.workspaceId, originalId);
  const importedId = crypto.randomUUID();
  const imported = { ...original, metadata: { ...original.metadata, workspaceId: importedId } };

  await backend.importSnapshot(imported);
  assert.equal(backend.workspaceId, importedId, 'Consumers must see the imported identity immediately, without a separate load');
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'workspace.json'), 'utf8')).workspaceId, importedId);
  await backend.importSnapshot(original);
  assert.equal(backend.workspaceId, originalId, 'Restoring a previous snapshot must also restore its current identity');
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'workspace.json'), 'utf8')).workspaceId, originalId);
  assert.equal((await backend.getWorkLog(record.taskId, record.workDate, record.id)).contentMarkdown, record.contentMarkdown);
});

test('unchanged record and attachment reads do not broadcast workspace changes', async () => withChangeMessages(async (messages) => {
  const { backend } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['report bytes'], 'report.txt', { type: 'text/plain' }));
  const record = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
  await backend.setWorkLogFixed(record.id, true);
  messages.length = 0;
  for (let i = 0; i < 2; i++) {
    assert.equal((await backend.getWorkLog('version-task', record.workDate, record.id)).id, record.id);
    assert.equal((await backend.listWorkLogs('version-task')).length, 1);
    assert.equal(await (await backend.readAttachment(attachment.id)).text(), 'report bytes');
    assert.equal(await (await backend.readWorkLogAttachment(record.id, attachment.id)).text(), 'report bytes');
  }
  assert.deepEqual(messages, [], 'Viewing current records or attachment snapshots must not ask other tabs to refresh');
}));

for (const opening of ['get', 'list']) {
  test(`a legacy upgrade during ${opening} broadcasts once and subsequent reads stay silent`, async () => withChangeMessages(async (messages) => {
    const { backend, directory, taskFile } = await fixture();
    const metadata = JSON.parse(await fs.readFile(taskFile, 'utf8'));
    const date = localDate();
    const id = `version-task::${date}`;
    metadata.schemaVersion = 3;
    metadata.workLogs = [{ id, taskId: 'version-task', workDate: date, progressPercent: null, createdAt: Date.now(), updatedAt: Date.now() }];
    await fs.writeFile(taskFile, JSON.stringify(metadata));
    await fs.writeFile(path.join(directory, 'tasks', 'version-task', 'worklogs', `${date}.md`), 'Legacy body');
    messages.length = 0;
    const records = opening === 'get'
      ? [await backend.getWorkLog('version-task', date, id)]
      : await backend.listWorkLogs('version-task');
    assert.equal(records[0].contentMarkdown, 'Legacy body');
    assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).schemaVersion, 4);
    assert.equal(messages.length, 1, 'Persisted metadata upgrades must notify other tabs');
    assert.equal(messages[0].type, 'workspace-changed');
    await backend.getWorkLog('version-task', date, id);
    await backend.listWorkLogs('version-task');
    assert.equal(messages.length, 1, 'Already upgraded records must not send more notifications');
  }));
}

test('automatic next-day fixing notifies once while unlocking and saving still broadcast changes', async () => withChangeMessages(async (messages) => {
  const { backend, taskFile } = await fixture();
  const yesterday = Date.now() - 86_400_000;
  const record = await backend.saveWorkLog(input('Yesterday', localDate(yesterday)), yesterday);
  messages.length = 0;
  assert.equal((await backend.getWorkLog('version-task', record.workDate, record.id)).fixed, true);
  assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).workLogs[0].fixed, true);
  assert.equal(messages.length, 1, 'Automatic fixing is a persisted change');
  await backend.getWorkLog('version-task', record.workDate, record.id);
  await backend.listWorkLogs('version-task');
  assert.equal(messages.length, 1, 'Automatic fixing must not repeat on each read');
  messages.length = 0;
  const unlocked = await backend.setWorkLogFixed(record.id, false);
  assert.equal(messages.length, 1, 'Unlocking must notify once without a preliminary read notification');
  messages.length = 0;
  await backend.saveWorkLog({ ...unlocked, contentMarkdown: 'Corrected yesterday' });
  assert.equal(messages.length, 1, 'Saving record content must still notify other tabs');
}));

test('ordinary record and attachment writes retain a single workspace-change notification', async () => withChangeMessages(async (messages) => {
  const { backend } = await fixture();
  messages.length = 0;
  await backend.saveWorkLog(input('New work'));
  assert.equal(messages.length, 1);
  messages.length = 0;
  const attachment = await backend.putAttachment('version-task', new File(['initial bytes'], 'report.txt', { type: 'text/plain' }));
  assert.equal(messages.length, 1);
  messages.length = 0;
  await backend.saveAttachment(attachment.id, new Blob(['changed bytes']));
  assert.equal(messages.length, 1, 'Attachment saving must not broadcast its preliminary metadata read');
  assert.equal(messages[0].type, 'workspace-changed');
}));

test('independent same-day records have stable distinct ids and mutable leaf autosaves do not branch', async () => {
  const { backend } = await fixture();
  const first = await backend.saveWorkLog(input('First'));
  const second = await backend.saveWorkLog(input('Second'));
  assert.notEqual(first.id, second.id);
  assert.equal(first.chainId, first.id);
  assert.equal(first.parentId, null);
  const updated = await backend.saveWorkLog({ ...first, contentMarkdown: 'First edited' });
  assert.equal(updated.id, first.id);
  assert.equal(updated.fixed, false);
  assert.equal((await backend.listWorkLogs('version-task')).length, 2);
});

test('fixed edits branch with full content; fixed and parent nodes cannot be deleted', async () => {
  const { backend } = await fixture();
  const first = await backend.saveWorkLog(input('Full original'));
  const fixed = await backend.setWorkLogFixed(first.id, true);
  await assert.rejects(backend.deleteWorkLog(first.id), /固定记录不能删除/);
  const unchanged = await backend.saveWorkLog(fixed);
  assert.equal(unchanged.id, fixed.id);
  const child = await backend.saveWorkLog({ ...fixed, contentMarkdown: 'Full original\nNew result', progressPercent: 60 });
  assert.equal(child.parentId, first.id);
  assert.equal(child.chainId, first.chainId);
  assert.equal(child.fixed, false);
  assert.equal(child.progressPercent, 60);
  await assert.rejects(backend.setWorkLogFixed(first.id, false), /后续记录/);
  assert.equal((await backend.getWorkLog('version-task', first.workDate, first.id)).contentMarkdown, 'Full original');
  const secondChild = await backend.saveWorkLog({ ...fixed, contentMarkdown: 'Another approach' });
  assert.equal(secondChild.parentId, first.id);
});

test('recycle-bin child keeps parent fixed until permanent removal, then parent can be unlocked', async () => {
  const { backend } = await fixture();
  const first = await backend.saveWorkLog(input('Parent'));
  await backend.setWorkLogFixed(first.id, true);
  const child = await backend.saveWorkLog({ ...first, contentMarkdown: 'Child' });
  await backend.deleteWorkLog(child.id);
  assert.equal((await backend.listWorkLogs('version-task')).length, 1);
  assert.equal((await backend.listWorkLogs('version-task', true)).length, 2);
  assert.equal((await backend.getWorkLog('version-task', child.workDate, child.id)).contentMarkdown, 'Child');
  assert.notEqual((await backend.getWorkLog('version-task', child.workDate))?.id, child.id);
  await assert.rejects(backend.setWorkLogFixed(first.id, false), /后续记录/);
  await backend.restoreWorkLog(child);
  assert.equal((await backend.listWorkLogs('version-task')).length, 2);
  await backend.deleteWorkLog(child.id);
  await backend.purgeWorkLog(child.id);
  const parent = await backend.getWorkLog('version-task', first.workDate, first.id);
  assert.equal(parent.fixed, true);
  await backend.setWorkLogFixed(first.id, false);
  await backend.deleteWorkLog(first.id);
  await backend.purgeWorkLog(first.id);
  assert.deepEqual(await backend.listWorkLogs('version-task', true), []);
});

test('next-day fixing runs once and an explicit unlock allows editing an old leaf in place', async () => {
  const { backend } = await fixture();
  const yesterday = Date.now() - 86_400_000;
  const first = await backend.saveWorkLog(input('Yesterday', localDate(yesterday)), yesterday);
  const aged = await backend.getWorkLog('version-task', first.workDate, first.id);
  assert.equal(aged.fixed, true);
  assert.ok(aged.autoFixedAt);
  const unlocked = await backend.setWorkLogFixed(first.id, false);
  const changed = await backend.saveWorkLog({ ...unlocked, contentMarkdown: 'Correct yesterday' });
  assert.equal(changed.id, first.id);
  assert.equal(changed.fixed, false);
  assert.equal((await backend.getWorkLog('version-task', first.workDate, first.id)).fixed, false);
});

test('legacy upgrade preserves bodies and ids, backs up original metadata and is idempotent', async () => {
  const { backend, directory, taskFile } = await fixture();
  const taskMeta = JSON.parse(await fs.readFile(taskFile, 'utf8'));
  const yesterday = Date.now() - 86_400_000;
  const date = localDate(yesterday);
  const original = { id: `version-task::${date}`, taskId: 'version-task', workDate: date, progressPercent: 35, createdAt: yesterday, updatedAt: yesterday };
  taskMeta.schemaVersion = 3;
  taskMeta.workLogs = [original];
  const beforeMetadata = JSON.stringify(taskMeta, null, 2);
  await fs.writeFile(taskFile, beforeMetadata);
  const bodyPath = path.join(directory, 'tasks', 'version-task', 'worklogs', `${date}.md`);
  const body = '# Original\n\nFull preserved text';
  await fs.writeFile(bodyPath, body);
  await backend.loadWorkspace();
  const upgraded = JSON.parse(await fs.readFile(taskFile, 'utf8'));
  assert.equal(upgraded.schemaVersion, 4);
  assert.equal(upgraded.workLogs[0].id, original.id);
  assert.equal(upgraded.workLogs[0].chainId, original.id);
  assert.equal(upgraded.workLogs[0].parentId, null);
  assert.equal(upgraded.workLogs[0].fixed, true);
  assert.equal(await fs.readFile(bodyPath, 'utf8'), body);
  assert.equal(await fs.readFile(path.join(path.dirname(taskFile), 'task.json.before-record-versions-v4.json'), 'utf8'), beforeMetadata);
  const beforeSecondLoad = await fs.readFile(taskFile, 'utf8');
  await backend.loadWorkspace();
  assert.equal(await fs.readFile(taskFile, 'utf8'), beforeSecondLoad);
});

test('fixed attachment snapshots survive editing, renaming and deleting the live attachment', async () => {
  const { backend } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['original bytes'], 'result.txt', { type: 'text/plain' }));
  const first = await backend.saveWorkLog(input(`[result](attachment:${attachment.id})`));
  const fixed = await backend.setWorkLogFixed(first.id, true);
  assert.ok(fixed.attachmentRefs[attachment.id]);
  await backend.saveAttachment(attachment.id, new Blob(['new bytes']));
  await backend.renameAttachment(attachment.id, 'renamed.txt');
  assert.equal(await (await backend.readWorkLogAttachment(first.id, attachment.id)).text(), 'original bytes');
  await backend.deleteAttachment(attachment.id);
  assert.equal(await (await backend.readWorkLogAttachment(first.id, attachment.id)).text(), 'original bytes');
  assert.deepEqual(await backend.listAttachments('version-task'), []);
  const snapshot = await backend.exportSnapshot();
  assert.equal(snapshot.attachments.length, 1);
  assert.equal(snapshot.attachments[0].historical, true);
  await assert.rejects(backend.deleteAttachment(snapshot.attachments[0].id), /历史版本/);
});

test('snapshot round trip preserves chains, recycle references and immutable attachment blobs', async () => {
  const { backend } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['image'], 'image.png', { type: 'image/png' }));
  const parent = await backend.saveWorkLog(input(`![image](attachment:${attachment.id})`));
  await backend.setWorkLogFixed(parent.id, true);
  const child = await backend.saveWorkLog({ ...parent, contentMarkdown: `${parent.contentMarkdown}\nresult` });
  await backend.deleteWorkLog(child.id);
  const snapshot = await backend.exportSnapshot();
  const restored = await fixture();
  await restored.backend.importSnapshot(snapshot);
  const records = await restored.backend.listWorkLogs('version-task', true);
  assert.equal(records.length, 2);
  assert.equal(records.find((record) => record.id === child.id).parentId, parent.id);
  assert.ok(records.find((record) => record.id === child.id).deletedAt);
  assert.equal(await (await restored.backend.readWorkLogAttachment(parent.id, attachment.id)).text(), 'image');
  await assert.rejects(restored.backend.setWorkLogFixed(parent.id, false), /后续记录/);
});

test('an external Markdown edit is not overwritten by an autosave', async () => {
  const { backend, directory } = await fixture();
  const record = await backend.saveWorkLog(input('original'));
  const filePath = path.join(directory, 'tasks', 'version-task', 'worklogs', `${record.id}.md`);
  await fs.writeFile(filePath, 'external version');
  await assert.rejects(backend.saveWorkLog({ ...record, contentMarkdown: 'stale editor' }), /其它程序修改/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'external version');
});
test('an interrupted metadata upgrade preserves original files and retries safely', async () => {
  let rejectPublish = false;
  const { backend, directory, taskFile } = await fixture({ beforeWrite(filePath, payload) {
    if (rejectPublish && path.basename(filePath) === 'task.json' && JSON.parse(payload.toString()).schemaVersion === 4) throw new Error('Injected migration failure');
  } });
  const metadata = JSON.parse(await fs.readFile(taskFile, 'utf8'));
  const yesterday = Date.now() - 86_400_000;
  const date = localDate(yesterday);
  metadata.schemaVersion = 3;
  metadata.workLogs = [{ id: `version-task::${date}`, taskId: 'version-task', workDate: date, progressPercent: null, createdAt: yesterday, updatedAt: yesterday }];
  const oldBytes = JSON.stringify(metadata, null, 2);
  const bodyPath = path.join(directory, 'tasks', 'version-task', 'worklogs', `${date}.md`);
  await fs.writeFile(taskFile, oldBytes);
  await fs.writeFile(bodyPath, 'must not change');
  rejectPublish = true;
  await assert.rejects(backend.loadWorkspace(), /Injected migration failure/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), oldBytes);
  assert.equal(await fs.readFile(bodyPath, 'utf8'), 'must not change');
  assert.equal(await fs.readFile(path.join(path.dirname(taskFile), 'task.json.before-record-versions-v4.json'), 'utf8'), oldBytes);
  rejectPublish = false;
  await backend.loadWorkspace();
  assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).schemaVersion, 4);
});

test('fixed attachment snapshots deduplicate identical content within a task', async () => {
  const { backend } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['same bytes'], 'report.txt', { type: 'text/plain' }));
  const first = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
  const second = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
  const a = await backend.setWorkLogFixed(first.id, true);
  const b = await backend.setWorkLogFixed(second.id, true);
  assert.equal(a.attachmentRefs[attachment.id], b.attachmentRefs[attachment.id]);
  assert.equal((await backend.exportSnapshot()).attachments.filter((meta) => meta.historical).length, 1);
});

test('missing attachment errors identify the affected task and keep the original editable record', async () => {
  const { backend } = await fixture();
  const record = await backend.saveWorkLog(input('[missing](attachment:missing-attachment)'));
  await assert.rejects(backend.setWorkLogFixed(record.id, true), /tasks\/version-task\/task.json.*missing-attachment/);
  assert.equal((await backend.getWorkLog('version-task', record.workDate, record.id)).fixed, false);
});

test('changing a leaf date preserves identity and relationships; fixed date edits are blocked', async () => {
  const { backend } = await fixture();
  const a = await backend.saveWorkLog(input('dated record'));
  const otherDate = localDate(Date.now() - 86_400_000);
  const moved = await backend.changeWorkLogDate(a.id, otherDate);
  assert.equal(moved.id, a.id);
  assert.equal(moved.chainId, a.chainId);
  assert.equal((await backend.getWorkLog('version-task', otherDate, a.id)).contentMarkdown, a.contentMarkdown);
  await backend.setWorkLogFixed(a.id, true);
  await assert.rejects(backend.changeWorkLogDate(a.id, localDate()), /固定记录不能修改日期/);
});

test('previewing an externally edited attachment does not allow a stale editor to overwrite it', async () => {
  const { backend, directory } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['original bytes'], 'report.txt', { type: 'text/plain' }));
  await backend.readAttachment(attachment.id);
  const filePath = path.join(directory, 'tasks', 'version-task', 'attachments', `${encodeURIComponent(attachment.id)}--report.txt`);
  await fs.writeFile(filePath, 'external bytes');
  assert.equal(await (await backend.readAttachment(attachment.id)).text(), 'external bytes');
  await assert.rejects(backend.saveAttachment(attachment.id, new Blob(['stale editor'])), /其它程序修改/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'external bytes');
});

test('invalid historical attachment references are rejected before replacing existing workspace data', async () => {
  const { backend, taskFile } = await fixture();
  const existing = await backend.saveWorkLog(input('Keep existing data'));
  const before = await fs.readFile(taskFile, 'utf8');
  const snapshot = await backend.exportSnapshot();
  const missing = { ...snapshot, workLogs: [{ ...existing, attachmentRefs: { original: 'missing-history' } }] };
  await assert.rejects(backend.importSnapshot(missing), /不存在的历史附件/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), before);

  const attachment = { id: 'other-history', taskId: 'other-task', name: 'report.txt', type: 'text/plain', size: 7, lastModified: Date.now(), kind: 'text', createdAt: Date.now(), historical: true };
  const wrongTask = {
    ...snapshot,
    state: { ...snapshot.state, tasks: [...snapshot.state.tasks, { ...task(), id: 'other-task' }] },
    workLogs: [{ ...existing, attachmentRefs: { original: attachment.id } }],
    attachments: [attachment],
    attachmentBlobs: new Map([[attachment.id, new Blob(['history'])]]),
  };
  await assert.rejects(backend.importSnapshot(wrongTask), /其它任务的历史附件/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), before);
  const mutable = {
    ...wrongTask,
    attachments: [{ ...attachment, taskId: 'version-task', historical: false }],
  };
  await assert.rejects(backend.importSnapshot(mutable), /不是固定快照/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), before);
  assert.equal((await backend.getWorkLog('version-task', existing.workDate, existing.id)).contentMarkdown, existing.contentMarkdown);
});

test('fixed records cannot enter the recycle bin through an imported snapshot', async () => {
  const { backend, taskFile } = await fixture();
  const existing = await backend.saveWorkLog(input('Keep existing data'));
  const before = await fs.readFile(taskFile, 'utf8');
  const snapshot = await backend.exportSnapshot();
  snapshot.workLogs = [{ ...existing, fixed: true, deletedAt: Date.now() }];
  await assert.rejects(backend.importSnapshot(snapshot), /固定.*回收站/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), before);
});

test('permanent record deletion collects only historical snapshots after the final live or recycled reference disappears', async () => {
  const { backend, directory } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['shared bytes'], 'report.txt', { type: 'text/plain' }));
  const records = [];
  for (let i = 0; i < 3; i++) {
    const record = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})\nRecord ${i}`));
    records.push(await backend.setWorkLogFixed(record.id, true));
  }
  const historicalId = records[0].attachmentRefs[attachment.id];
  assert.ok(records.every((record) => record.attachmentRefs[attachment.id] === historicalId));
  const historicalPath = path.join(directory, 'tasks', 'version-task', 'attachments', `${encodeURIComponent(historicalId)}--report.txt`);
  const historicalMetadata = async () => (await backend.exportSnapshot()).attachments.filter((meta) => meta.historical);

  await backend.setWorkLogFixed(records[0].id, false);
  await backend.setWorkLogFixed(records[1].id, false);
  await backend.deleteWorkLog(records[0].id);
  await backend.deleteWorkLog(records[1].id);
  await backend.purgeWorkLog(records[0].id);
  assert.equal((await historicalMetadata()).length, 1);
  assert.equal(await (await backend.readWorkLogAttachment(records[2].id, attachment.id)).text(), 'shared bytes');

  await backend.setWorkLogFixed(records[2].id, false);
  await backend.deleteWorkLog(records[2].id);
  await backend.purgeWorkLog(records[2].id);
  assert.equal((await historicalMetadata()).length, 1);
  assert.equal(await fs.readFile(historicalPath, 'utf8'), 'shared bytes');
  assert.equal(await (await backend.readWorkLogAttachment(records[1].id, attachment.id)).text(), 'shared bytes');

  await backend.purgeWorkLog(records[1].id);
  assert.deepEqual(await historicalMetadata(), []);
  assert.equal(await backend.readAttachment(historicalId), null);
  await assert.rejects(fs.access(historicalPath), { code: 'ENOENT' });
  assert.equal(await (await backend.readAttachment(attachment.id)).text(), 'shared bytes');
  assert.deepEqual((await backend.listAttachments('version-task')).map((meta) => meta.id), [attachment.id]);
});

test('historical snapshot collection preserves externally modified files and leaves the recycled record intact', async () => {
  const { backend, directory, taskFile } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['original bytes'], 'report.txt', { type: 'text/plain' }));
  const record = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
  const fixed = await backend.setWorkLogFixed(record.id, true);
  await backend.setWorkLogFixed(record.id, false);
  await backend.deleteWorkLog(record.id);
  const before = await fs.readFile(taskFile, 'utf8');
  const historicalId = fixed.attachmentRefs[attachment.id];
  const historicalPath = path.join(directory, 'tasks', 'version-task', 'attachments', `${encodeURIComponent(historicalId)}--report.txt`);
  await fs.writeFile(historicalPath, 'external bytes');

  await assert.rejects(backend.purgeWorkLog(record.id), /其它程序修改/);
  assert.equal(await fs.readFile(taskFile, 'utf8'), before);
  assert.equal(await fs.readFile(historicalPath, 'utf8'), 'external bytes');
  assert.ok((await backend.getWorkLog('version-task', record.workDate, record.id)).deletedAt);
  assert.equal(await (await backend.readAttachment(attachment.id)).text(), 'original bytes');
});

test('opening or listing records rejects missing historical attachment files, including recycle-bin references', async () => {
  for (const recycled of [false, true]) {
    const { backend, directory, handle, taskFile } = await fixture();
    const attachment = await backend.putAttachment('version-task', new File(['history'], 'report.txt', { type: 'text/plain' }));
    const record = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
    const fixed = await backend.setWorkLogFixed(record.id, true);
    if (recycled) {
      await backend.setWorkLogFixed(record.id, false);
      await backend.deleteWorkLog(record.id);
    }
    const before = await fs.readFile(taskFile, 'utf8');
    const historicalId = fixed.attachmentRefs[attachment.id];
    await fs.unlink(path.join(directory, 'tasks', 'version-task', 'attachments', `${encodeURIComponent(historicalId)}--report.txt`));
    const reopened = new LocalDirectoryBackend(handle);
    channels.push(reopened);
    await assert.rejects(reopened.loadWorkspace(), /历史附件.*内容缺失/);
    await assert.rejects(backend.listWorkLogs('version-task', true), /历史附件.*内容缺失/);
    assert.equal(await fs.readFile(taskFile, 'utf8'), before);
  }
});

test('opening a workspace establishes the current baseline for attachments inside folders', async () => {
  const { backend, directory, handle } = await fixture();
  const attachment = await backend.putAttachment('version-task', new File(['old bytes'], 'reports/report.txt', { type: 'text/plain' }));
  const filePath = path.join(directory, 'tasks', 'version-task', 'attachments', 'reports', `${encodeURIComponent(attachment.id)}--report.txt`);
  await fs.writeFile(filePath, 'external before opening');
  const reopened = new LocalDirectoryBackend(handle);
  channels.push(reopened);
  await reopened.loadWorkspace();
  await reopened.saveAttachment(attachment.id, new Blob(['saved after opening']));
  assert.equal(await fs.readFile(filePath, 'utf8'), 'saved after opening');

  await fs.writeFile(filePath, 'external after opening');
  await assert.rejects(reopened.saveAttachment(attachment.id, new Blob(['stale editor'])), /其它程序修改/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'external after opening');
});

test('restoring a legacy task upgrades records before updating task metadata and preserves the original task backup', async () => {
  const { backend, directory, taskFile } = await fixture();
  const existing = JSON.parse(await fs.readFile(taskFile, 'utf8'));
  await backend.deleteTask('version-task');
  const trashTaskFile = path.join(directory, 'trash', 'version-task', 'task.json');
  const yesterday = Date.now() - 86_400_000;
  const date = localDate(yesterday);
  const legacy = { id: `version-task::${date}`, taskId: 'version-task', workDate: date, progressPercent: 35, createdAt: yesterday, updatedAt: yesterday };
  existing.schemaVersion = 3;
  existing.workLogs = [legacy];
  const originalMetadata = JSON.stringify(existing, null, 2);
  const originalBody = '# Legacy work\n\nComplete unmodified history';
  await fs.writeFile(trashTaskFile, originalMetadata);
  await fs.writeFile(path.join(directory, 'trash', 'version-task', 'worklogs', `${date}.md`), originalBody);

  await backend.restoreTask({ ...existing.task, title: 'Restored task title', descriptionMarkdown: '' });
  const restored = JSON.parse(await fs.readFile(taskFile, 'utf8'));
  assert.equal(restored.schemaVersion, 4);
  assert.equal(restored.task.title, 'Restored task title');
  assert.equal(restored.workLogs[0].id, legacy.id);
  assert.equal(restored.workLogs[0].chainId, legacy.id);
  assert.equal(restored.workLogs[0].parentId, null);
  assert.equal(restored.workLogs[0].fixed, true);
  assert.equal(await fs.readFile(path.join(path.dirname(taskFile), 'task.json.before-record-versions-v4.json'), 'utf8'), originalMetadata);
  assert.equal(await fs.readFile(path.join(path.dirname(taskFile), 'worklogs', `${date}.md`), 'utf8'), originalBody);
  assert.equal((await backend.listWorkLogs('version-task'))[0].contentMarkdown, originalBody);
});

test('a queued workspace read waits for a pending save and subsequent saves keep a valid revision baseline', async () => {
  let pauseWrite = false, started, release;
  const writeStarted = new Promise((resolve) => { started = resolve; });
  const writeReleased = new Promise((resolve) => { release = resolve; });
  const { backend, taskFile } = await fixture({ async beforeWrite(filePath) {
    if (pauseWrite && path.basename(filePath) === 'task.json') { pauseWrite = false; started(); await writeReleased; }
  } });
  const state = (await backend.loadWorkspace()).state;
  pauseWrite = true;
  const saving = backend.saveWorkspaceIndex({ ...state, tasks: [{ ...state.tasks[0], title: 'Pending saved title' }] });
  await writeStarted;
  let observed;
  const readObserved = new Promise((resolve) => { observed = resolve; });
  const loading = backend.loadWorkspace({ onProgress(progress) {
    if (progress.pendingPaths.some((name) => name === '等待本地保存完成' || name.endsWith('/升级记录版本'))) observed();
  } });
  await readObserved;
  release();
  await saving;
  const loaded = await loading;
  assert.equal(loaded.state.tasks[0].title, 'Pending saved title');
  await backend.saveWorkspaceIndex({ ...loaded.state, tasks: [{ ...loaded.state.tasks[0], title: 'Next saved title' }] });
  assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).task.title, 'Next saved title');
});

test('serializing workspace reads keeps genuine external revision conflicts protected', async () => {
  const { backend, handle, taskFile } = await fixture();
  const state = (await backend.loadWorkspace()).state;
  const external = new LocalDirectoryBackend(handle);
  channels.push(external);
  const changed = (await external.loadWorkspace()).state;
  await external.saveWorkspaceIndex({ ...changed, tasks: [{ ...changed.tasks[0], title: 'External saved title' }] });
  await assert.rejects(backend.saveWorkspaceIndex({ ...state, tasks: [{ ...state.tasks[0], title: 'Stale title' }] }), /其它页面或程序修改/);
  assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).task.title, 'External saved title');
});

async function withDirectoryLocks(operation) {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks');
  const tails = new Map();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request(name, options, callback) {
      const result = (tails.get(name) ?? Promise.resolve()).then(() => { options.signal?.throwIfAborted(); return callback({ name }); });
      tails.set(name, result.then(() => undefined, () => undefined));
      return result;
    },
  } });
  try { return await operation(); }
  finally { if (previous) Object.defineProperty(navigator, 'locks', previous); else delete navigator.locks; }
}

function stallNativeRead(root, targetPath, stage) {
  let stalled = false, reached, complete;
  const arrived = new Promise((resolve) => { reached = resolve; });
  const stop = async (value) => {
    stalled = true;
    reached();
    return new Promise((resolve) => { complete = () => resolve(value); });
  };
  const wrapDirectory = (directory, parent = '') => new Proxy(directory, {
    get(target, property) {
      if (property === 'getDirectoryHandle') return async (name, options) => wrapDirectory(await target.getDirectoryHandle(name, options), parent ? `${parent}/${name}` : name);
      if (property === 'getFileHandle') return async (name, options) => {
        const current = parent ? `${parent}/${name}` : name;
        const fileHandle = await target.getFileHandle(name, options);
        if (stalled || current !== targetPath) return fileHandle;
        if (stage === 'getFileHandle') return stop(fileHandle);
        return new Proxy(fileHandle, { get(fileTarget, fileProperty) {
          if (fileProperty === 'getFile') return async () => {
            const file = await fileTarget.getFile();
            if (stalled) return file;
            if (stage === 'getFile') return stop(file);
            return new Proxy(file, { get(blobTarget, blobProperty) {
              const value = Reflect.get(blobTarget, blobProperty, blobTarget);
              if (blobProperty === stage) return async () => { const result = await value.call(blobTarget); return stalled ? result : stop(result); };
              return typeof value === 'function' ? value.bind(blobTarget) : value;
            } });
          };
          const value = Reflect.get(fileTarget, fileProperty, fileTarget);
          return typeof value === 'function' ? value.bind(fileTarget) : value;
        } });
      };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { handle: wrapDirectory(root), arrived, release: () => complete() };
}

async function withinDeadline(operation, message) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 2_000); })]);
  } finally { clearTimeout(timer); }
}

for (const kind of ['workspace', 'task', 'body', 'snapshot', 'snapshot-bytes']) {
  test(`aborting a stalled ${kind} read releases the directory lock and late completion cannot write`, async () => withDirectoryLocks(async () => {
    const writes = [];
    const { backend, directory, handle, taskFile } = await fixture({ beforeWrite(filePath) { writes.push(filePath); } });
    let targetPath, stage;
    if (kind.startsWith('snapshot')) {
      const attachment = await backend.putAttachment('version-task', new File(['history bytes'], 'report.txt', { type: 'text/plain' }));
      const record = await backend.saveWorkLog(input(`[report](attachment:${attachment.id})`));
      const fixed = await backend.setWorkLogFixed(record.id, true);
      targetPath = `tasks/version-task/attachments/${encodeURIComponent(fixed.attachmentRefs[attachment.id])}--report.txt`;
      stage = kind === 'snapshot-bytes' ? 'arrayBuffer' : 'getFile';
    } else {
      const metadata = JSON.parse(await fs.readFile(taskFile, 'utf8'));
      const yesterday = Date.now() - 86_400_000;
      const date = localDate(yesterday);
      metadata.schemaVersion = 3;
      metadata.workLogs = [{ id: `version-task::${date}`, taskId: 'version-task', workDate: date, progressPercent: null, createdAt: yesterday, updatedAt: yesterday }];
      await fs.writeFile(taskFile, JSON.stringify(metadata));
      await fs.writeFile(path.join(directory, 'tasks', 'version-task', 'worklogs', `${date}.md`), 'Legacy content must remain complete');
      targetPath = kind === 'workspace' ? 'workspace.json' : kind === 'task' ? 'tasks/version-task/task.json' : `tasks/version-task/worklogs/${date}.md`;
      stage = kind === 'workspace' ? 'getFileHandle' : kind === 'task' ? 'getFile' : 'text';
    }
    const nativeRead = stallNativeRead(handle, targetPath, stage);
    const stalledBackend = new LocalDirectoryBackend(nativeRead.handle);
    channels.push(stalledBackend);
    const controller = new AbortController();
    const reason = new Error(`Cancelled ${kind} read`);
    const loading = stalledBackend.loadWorkspace({ signal: controller.signal });
    await withinDeadline(nativeRead.arrived, 'Native read did not reach its controlled stall');
    controller.abort(reason);
    await withinDeadline(assert.rejects(loading, (error) => error === reason), 'Cancelled load retained its lock');

    const reopened = new LocalDirectoryBackend(handle);
    channels.push(reopened);
    const recovered = await withinDeadline(reopened.loadWorkspace(), 'New backend could not reacquire the same directory lock');
    await reopened.saveWorkspaceIndex({ ...recovered.state, tasks: [{ ...recovered.state.tasks[0], title: `Recovered ${kind}` }] });
    const beforeLateCompletion = writes.length;
    nativeRead.release();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(writes.length, beforeLateCompletion, 'A cancelled read continued migration writes after its native result arrived');
    assert.equal(JSON.parse(await fs.readFile(taskFile, 'utf8')).task.title, `Recovered ${kind}`);
    assert.equal((await withinDeadline(stalledBackend.loadWorkspace(), 'Cancelled instance retained its operation queue')).state.tasks[0].title, `Recovered ${kind}`);
  }));
}
