const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createPiConfig } = require('./pi-config');

const url = 'http://127.0.0.1:13061';
const envKey = '$PORTUNUS_API_KEY';
const token = 'sk-fixture-pi-token';
const draft = { credential: 'env', models: [{ id: 'coding' }] };

function fixture(t, options = {}) {
  const tmp = path.resolve(__dirname, '../../../tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, 'pi-config-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = createPiConfig({ serverUrl: url, homeDir: root, agentDir: '', ...options });
  const file = config.readPi().path;
  const write = (text, filePath = file) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
  };
  const text = () => fs.readFileSync(file, 'utf8');
  const object = () => JSON.parse(text());
  return { config, file, root, backup: file + '.portunus.bak', write, text, object };
}

test('首次接入创建私有文件，不生成备份，不写 auth/settings', (t) => {
  const { config, root, file, object } = fixture(t);
  const empty = config.readPi();
  assert.equal(file, path.join(root, '.pi', 'agent', 'models.json'));
  assert.equal(empty.exists, false);
  assert.deepEqual(empty.models, []);
  const saved = config.savePi(empty.revision, draft);
  assert.equal(saved.exists, true);
  assert.equal(saved.backupExists, false);
  assert.notEqual(saved.revision, empty.revision);
  assert.deepEqual(object(), { providers: { portunus: { name: 'Portunus', api: 'openai-completions', baseUrl: `${url}/v1`, apiKey: envKey, models: [{ id: 'coding' }] } } });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['models.json']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => config.rollbackPi(saved.revision), /没有可回滚/);
});

test('原有凭据不回传；合并保留未管理字段、其他服务商和文件原始备份', (t) => {
  const { config, file, root, backup, write, object } = fixture(t);
  const original = { $schema: 'https://pi.dev/schemas/models.schema.json', providers: {
    x: { apiKey: 'untouched-secret' },
    portunus: { api: 'anthropic-messages', baseUrl: 'http://old', apiKey: token, compat: { maxTokensField: 'max_tokens' }, models: [
      { id: 'coding', name: 'Named', api: 'openai-responses', baseUrl: 'http://old', maxTokens: 500, reasoning: true, thinkingLevelMap: { xhigh: 'high' }, compat: { strict: false } },
      { id: 'unused' },
    ] },
  } };
  const raw = JSON.stringify(original);
  write(raw);
  fs.chmodSync(file, 0o640);
  const initial = config.readPi();
  assert.equal(initial.hasCredential, true);
  assert.equal(initial.needsSync, true);
  assert.doesNotMatch(JSON.stringify(initial), /sk-fixture|untouched-secret|http:\/\/old/);
  assert.equal(initial.models[0].maxTokens, 500);
  const nextDraft = { credential: 'keep', baseUrl: 'http://renderer-url', path: path.join(root, 'forbidden'), models: [
    { id: 'coding', maxTokens: 8192, contextWindow: 64000, reasoning: true, thinkingLevelMap: { minimal: null, xhigh: 'high', max: null }, input: ['image'], api: 'unexpected', headers: { Authorization: '!command' } },
    { id: 'fast', reasoning: false },
  ] };
  const saved = config.savePi(initial.revision, nextDraft);
  assert.equal(saved.backupExists, true);
  assert.equal(saved.needsSync, false);
  assert.equal(fs.existsSync(nextDraft.path), false);
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  assert.equal(object().$schema, original.$schema);
  assert.deepEqual(object().providers.x, original.providers.x);
  assert.deepEqual(object().providers.portunus, {
    name: 'Portunus', api: 'openai-completions', baseUrl: `${url}/v1`, apiKey: token, compat: { maxTokensField: 'max_tokens' },
    models: [{ id: 'coding', name: 'Named', compat: { strict: false }, maxTokens: 8192, contextWindow: 64000, reasoning: true, thinkingLevelMap: { minimal: null, xhigh: 'high' }, input: ['text', 'image'] }, { id: 'fast' }],
  });
  config.savePi(saved.revision, draft);
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
  }
  write(JSON.stringify({ ...object(), providers: { ...object().providers, x: { name: 'changed outside' }, y: {} } }));
  config.rollbackPi(config.readPi().revision);
  assert.deepEqual(object().providers, { x: { name: 'changed outside' }, y: {}, portunus: original.providers.portunus });
});

test('明确导入时允许明文写入但不回传；备份没有 Portunus 时回滚只移除该项', (t) => {
  const { config, file, write, object } = fixture(t);
  write('{"providers":{"other":{}}}');
  fs.chmodSync(file, 0o644);
  assert.throws(() => config.savePi(config.readPi().revision, { ...draft, credential: 'token', token: '!not-a-token' }), /有效的 Portunus 凭据/);
  const saved = config.savePi(config.readPi().revision, { ...draft, credential: 'token', token });
  assert.equal(object().providers.portunus.apiKey, token);
  assert.doesNotMatch(JSON.stringify(saved), /sk-fixture/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  config.rollbackPi(saved.revision);
  assert.deepEqual(object(), { providers: { other: {} } });
});

test('外部新建、编辑和删除以及备份变动都会让过期草稿失效', (t) => {
  const { config, file, backup, write, text } = fixture(t);
  const missing = config.readPi();
  write('{}');
  assert.throws(() => config.savePi(missing.revision, draft), { code: 'PI_CONFLICT' });
  assert.equal(text(), '{}');
  assert.equal(fs.existsSync(backup), false);
  const saved = config.savePi(config.readPi().revision, draft);
  const updated = text().trim() + '\n\n';
  write(updated);
  assert.throws(() => config.savePi(saved.revision, draft), { code: 'PI_CONFLICT' });
  assert.throws(() => config.rollbackPi(saved.revision), { code: 'PI_CONFLICT' });
  assert.equal(text(), updated);
  const latest = config.readPi();
  write('{"providers":{}}', backup);
  assert.throws(() => config.rollbackPi(latest.revision), { code: 'PI_CONFLICT' });
  const afterBackup = config.readPi();
  fs.unlinkSync(file);
  assert.throws(() => config.savePi(afterBackup.revision, draft), { code: 'PI_CONFLICT' });
  assert.equal(fs.existsSync(file), false);
});

test('坏文件与备份不自动修复或覆盖；错误不回显内容', (t) => {
  const { config, backup, write, text } = fixture(t);
  for (const bad of ['{"apiKey":"hidden-key"', '[]', '{"providers":[]}', '{"providers":{"portunus":null}}', '{"providers":{"portunus":{"models":[{"id":"dup"},{"id":"dup"}]}}}']) {
    write(bad);
    assert.throws(config.readPi, (error) => /请先在外部编辑器中修复/.test(error.message) && !error.message.includes('hidden-key'));
    assert.equal(text(), bad);
    assert.equal(fs.existsSync(backup), false);
  }
  write('{}');
  config.savePi(config.readPi().revision, draft);
  write('bad backup hidden-key', backup);
  const before = text();
  assert.throws(() => config.rollbackPi(config.readPi().revision), /备份|\.bak/);
  assert.equal(text(), before);
});

test('受管参数在写盘前校验，不创建备份或部分文件', (t) => {
  const { config, backup, write, text } = fixture(t);
  write('{}');
  const { revision } = config.readPi();
  const invalid = [
    [[], /至少选择/], [[{ id: 'x' }, { id: 'x' }], /重复/], [[{ id: '' }], /分组/],
    [[{ id: 'x', contextWindow: 0 }], /正整数/], [[{ id: 'x', maxTokens: 3.5 }], /正整数/],
    [[{ id: 'x', contextWindow: 8192 }], /不能超过/], [[{ id: 'x', maxTokens: 128001 }], /不能超过/],
    [[{ id: 'x', reasoning: true, thinkingLevelMap: { minimal: null, low: null, medium: null, high: null, xhigh: null } }], /非 off/],
    [[{ id: 'x', reasoning: true, thinkingLevelMap: { xhigh: '' } }], /非空文本/],
  ];
  for (const [models, error] of invalid) assert.throws(() => config.savePi(revision, { ...draft, models }), error);
  assert.equal(text(), '{}');
  assert.equal(fs.existsSync(backup), false);
});

test('配置与生成后的文件均受大小限制；配置路径只能取启动参数', (t) => {
  const { config, file, root, write, text } = fixture(t, { agentDir: '~/pi-custom', maxBytes: 300 });
  assert.equal(file, path.join(root, 'pi-custom', 'models.json'));
  write(' '.repeat(301));
  assert.throws(config.readPi, /超过/);
  write('{}');
  assert.throws(() => config.savePi(config.readPi().revision, { ...draft, models: [{ id: 'a'.repeat(300) }] }), /超过/);
  assert.equal(text(), '{}');
  assert.throws(() => createPiConfig({ serverUrl: url, homeDir: root, agentDir: 'relative' }).readPi(), /绝对路径/);
});

test('不跟随文件或备份软链，也不替换目标', { skip: process.platform === 'win32' }, (t) => {
  const { config, file, backup, root, write } = fixture(t);
  const target = path.join(root, 'target.json');
  write('{"unmanaged":true}', target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(target, file);
  assert.throws(config.readPi, /普通文件/);
  fs.unlinkSync(file);
  write('{}');
  fs.symlinkSync(target, backup);
  assert.throws(config.readPi, /普通文件/);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"unmanaged":true}');
});

test('固定 IPC 只返回受管投影和类型化冲突，不接受路径', (t) => {
  const { config, root } = fixture(t);
  const handlers = new Map();
  config.register({ handle: (channel, fn) => handlers.set(channel, fn) });
  assert.deepEqual([...handlers.keys()].sort(), ['client-config:read-pi', 'client-config:rollback-pi', 'client-config:save-pi']);
  const read = handlers.get('client-config:read-pi')({}, '/unexpected/file');
  assert.equal(read.ok, true);
  assert.equal(read.data.path, path.join(root, '.pi', 'agent', 'models.json'));
  const save = handlers.get('client-config:save-pi');
  assert.equal(save({}, read.data.revision, draft).ok, true);
  const conflict = save({}, read.data.revision, draft);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'PI_CONFLICT');
});
