import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Chip } from '@heroui/react';
import ConfirmModal from '../../components/ConfirmModal';
import PageSkeleton from '../../components/PageSkeleton';
import { setNavBlock } from '../../utils/navGuard';
import { PI_API, PI_ENV_KEY, piProvider } from '../../../shared/pi-models.mjs';
import PiEnvSetup from './PiEnvSetup';
import PiGroupPicker from './PiGroupPicker';
import PiModelParameters from './PiModelParameters';
import { createPiDraft, piDraftPayload, togglePiGroup, updatePiGroup } from './piDraft.mjs';

function PiCredentials({ credential, apiKey, apiKeyName, importedKey, hasCredential, busy, onChange, onShowConnection, envSetupRef }) {
  return (
    <section className="pi-section" aria-labelledby="pi-credentials">
      <h4 id="pi-credentials" className="text-sm font-semibold">2. 选择凭据方式</h4>
      <fieldset disabled={busy} className="space-y-3 text-sm">
        <legend className="sr-only">凭据方式</legend>
        {hasCredential && <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="pi-credential" className="accent-accent" checked={credential === 'keep'} onChange={() => onChange('keep')} /> 保留现有凭据</label>}
        <div className="space-y-1">
          <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="pi-credential" className="accent-accent" checked={credential === 'env'} onChange={() => onChange('env')} /> 使用环境变量 <span className="text-xs text-muted">不写入明文</span></label>
          {credential === 'env' && <details className="service-disclosure ml-5 text-xs text-muted" ref={envSetupRef}>
            <summary>在启动 Pi 的终端设置 <code>PORTUNUS_API_KEY</code></summary>
            <div className="pt-2"><PiEnvSetup apiKey={apiKey} /></div>
          </details>}
        </div>
        <div className="space-y-1">
          <label className="flex items-center gap-2"><input type="radio" name="pi-credential" className="accent-accent" disabled={!apiKey && credential !== 'token'} checked={credential === 'token'} onChange={() => onChange('token')} /> 导入当前 Portunus 令牌</label>
          {credential === 'token' ? <div className="pl-5 text-xs leading-5 text-muted">
            <p className="text-warning">已导入到草稿，确认保存后将以明文写入本机。</p>
            {apiKey && importedKey !== apiKey && <>
              <p>切换 API Key 不会自动更新草稿。</p>
              <Button size="sm" variant="tertiary" onPress={() => onChange('token')}>改用当前令牌</Button>
            </>}
          </div> : <p className="pl-5 text-xs leading-5 text-muted">{apiKey ? `当前 API Key：${apiKeyName || '已选择'}` : '暂无可导入的令牌。'}</p>}
          <Button size="sm" variant="tertiary" className="ml-3" onPress={onShowConnection}>查看或切换 API Key</Button>
        </div>
      </fieldset>
    </section>
  );
}

function savedHint(credential) {
  if (credential === 'env') return '先在终端设置 PORTUNUS_API_KEY，再运行 pi 并用 /model 选择 Portunus 分组。';
  if (credential === 'keep') return '已保留原有凭据；若它引用环境变量，请先设置，再运行 pi 并用 /model 选择 Portunus 分组。';
  return '令牌已写入本机配置。运行 pi 后，用 /model 选择 Portunus 分组。';
}

export default function PiConfigPanel({ groups, apiKey, apiKeyName, onShowConnection, onDirtyChange, exampleHref }) {
  const client = window.api?.clientConfig;
  const supported = typeof client?.readPi === 'function';
  const [disk, setDisk] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(supported);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [parameterId, setParameterId] = useState(null);
  const envSetupRef = useRef(null);
  const payload = draft && piDraftPayload(draft);
  const dirty = !!disk && JSON.stringify(payload) !== JSON.stringify(piDraftPayload(createPiDraft(disk)));

  const run = useCallback(async (request, operation, credential) => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await request();
      if (!result.ok) {
        setError(result.error || '无法处理 Pi 配置');
        if (result.code === 'PI_CONFLICT' || operation === 'read') setBlocked(true);
        return;
      }
      setDisk(result.data);
      setDraft(createPiDraft(result.data));
      setError('');
      setBlocked(false);
      if (operation !== 'read') setNotice({ operation, credential });
    } catch {
      setError('无法读写 Pi 配置，请重新读取后再试');
      setBlocked(true);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (supported) void run(() => client.readPi(), 'read');
  }, [client, supported, run]);

  useEffect(() => {
    setNavBlock('client-pi', dirty ? 'Pi 配置有未保存改动' : null);
    onDirtyChange(dirty);
    return () => { setNavBlock('client-pi', null); onDirtyChange(false); };
  }, [dirty, onDirtyChange]);

  const manualLink = <Link to={exampleHref} className="text-accent underline underline-offset-4">查看 Pi 手动接入示例</Link>;
  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <div aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-accent/10 text-xl text-accent">π</div>
        <div><h3 className="font-medium">Pi 本机配置</h3><p className="text-xs text-muted">选择要在 Pi 中使用的 Portunus 分组。</p></div>
      </div>
      {disk && <Chip size="sm" variant="soft" color={blocked || dirty ? 'warning' : 'default'}>
        {blocked ? '需重新读取' : dirty ? '有未保存改动' : disk.hasProvider ? '已读取 Portunus 配置' : '首次接入'}
      </Chip>}
    </header>
  );
  if (!supported) return <div className="space-y-4">{header}<p className="rounded-xl border border-separator p-4 text-sm leading-6 text-muted">浏览器无法读写本地配置文件，可在 Portunus 桌面端操作，或{manualLink}。</p></div>;
  if (!disk) return (
    <div className="space-y-4">{header}
      {busy ? <PageSkeleton variant="content" /> : <>
        <p role="alert" className="text-sm text-danger">{error}</p>
        <p className="text-sm text-muted">文件未修改。请在外部编辑器修复后重试，或{manualLink}。</p>
        <Button variant="secondary" onPress={() => run(() => client.readPi(), 'read')}>重新读取</Button>
      </>}
    </div>
  );

  let preview = '';
  let validationError = '';
  if (payload.models.length) {
    try {
      const provider = piProvider(disk.baseUrl, payload.credential === 'env' ? PI_ENV_KEY : '••••••••（已隐藏）', payload.models);
      preview = JSON.stringify({ providers: { portunus: provider } }, null, 2);
    } catch (err) { validationError = err.message; }
  }
  const updateDraft = (getNext) => { setDraft(getNext); setNotice(null); };
  const setCredential = (credential) => updateDraft((prev) => ({ ...prev, credential, token: credential === 'token' ? apiKey : undefined }));
  const readAgain = () => dirty ? setConfirm('read') : run(() => client.readPi(), 'read');
  const showEnvSetup = () => {
    const details = envSetupRef.current;
    if (!details) return;
    details.open = true;
    details.querySelector('summary').focus();
  };
  const canSave = !busy && !blocked && !!preview && (dirty || disk.needsSync);
  const parameterModel = parameterId === null ? null : draft.models.get(parameterId);
  const saveDescription = [
    disk.exists ? '只合并 providers.portunus，保留其他服务商。首次改写已有文件时会保留原件备份。' : '将创建 models.json。没有原文件，因此本次不会生成备份。',
    window.api.isDevelopment ? '开发版会写入本机 Pi 配置，地址指向当前 Dev 实例。' : '',
    payload.credential === 'token' ? '当前草稿中的 Portunus 令牌会以明文写入本机文件。' : payload.credential === 'keep' ? '磁盘上的现有凭据原样保留。' : '只写入环境变量引用，不写入 Portunus 令牌。',
  ].filter(Boolean).join(' ');
  const perform = async () => {
    if (confirm === 'save' && canSave) await run(() => client.savePi(disk.revision, payload), 'save', payload.credential);
    else if (confirm === 'rollback') await run(() => client.rollbackPi(disk.revision), 'rollback');
    else if (confirm === 'read') await run(() => client.readPi(), 'read');
  };

  return (
    <div className="pi-config space-y-4">
      {header}
      <div className="pi-config-grid">
        <PiGroupPicker groups={groups} models={payload.models} busy={busy} onToggle={(id) => updateDraft((prev) => togglePiGroup(prev, id))} onParameters={setParameterId} />
        <PiCredentials credential={payload.credential} apiKey={apiKey} apiKeyName={apiKeyName} importedKey={payload.token}
          hasCredential={disk.hasCredential && !disk.usesDefaultKey} busy={busy} onChange={setCredential}
          onShowConnection={onShowConnection} envSetupRef={envSetupRef} />
      </div>
      <details className="service-disclosure pi-section text-sm" aria-label="配置详情">
        <summary className="font-medium">文件、备份与 JSON 预览</summary>
        <div className="space-y-3 pt-3 text-xs leading-5 text-muted">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all">{disk.path}</code>
            <Chip size="sm" variant="soft">{disk.backupExists ? '已有 .portunus.bak' : '无备份'}</Chip>
          </div>
          <p><code>{disk.baseUrl}</code> · <code>{PI_API}</code></p>
          <p>桌面端使用启动时继承的 <code>PI_CODING_AGENT_DIR</code> 或默认目录。仅 Pi 使用自定义目录或 <code>--agent-dir</code> 时，请按手动示例修改对应文件。</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={readAgain}>重新读取</Button>
            <Button size="sm" variant="secondary" isDisabled={busy || blocked || !disk.exists || !disk.backupExists} onPress={() => setConfirm('rollback')}>从备份回滚</Button>
          </div>
          <section aria-label="配置预览" className="min-w-0 overflow-hidden rounded-xl border border-separator bg-background/60">
            <div className="border-b border-separator bg-surface-secondary/60 px-3 py-2">
              <h4 className="text-sm font-semibold text-foreground">{dirty || disk.needsSync ? '待写入片段' : '配置片段'}</h4>
              <p>仅展示受管字段；真实令牌和其他服务商不会显示。</p>
            </div>
            {preview ? <pre className="service-code m-0 overflow-auto p-3 select-text"><code>{preview}</code></pre> : <p className="p-3">{validationError ? '请检查模型参数。' : '选择至少一个模型分组后生成预览。'}</p>}
          </section>
        </div>
      </details>
      <div className="pi-config-actions rounded-xl border border-separator bg-surface p-3">
        {(validationError || error) && <p role="alert" className="w-full text-sm text-danger">{error || validationError}</p>}
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs leading-5 text-muted">
          {notice?.operation === 'save' ? <>
            <p role="status"><strong className="font-semibold text-success">配置已保存。</strong>{savedHint(notice.credential)}</p>
            {notice.credential === 'env' && <button type="button" className="self-start cursor-pointer text-accent underline underline-offset-4" onClick={showEnvSetup}>查看终端设置命令</button>}
          </> : notice?.operation === 'rollback' ? <p role="status" className="text-success">已回滚 Portunus 服务商。其他服务商保持不变。</p>
            : <p>{busy ? '正在处理配置…' : disk.needsSync ? '保存将同步连接设置，模型将使用当前实例的地址和协议。' : !payload.models.length ? '选至少一个模型分组后即可保存。' : window.api.isDevelopment ? '开发版将配置 Pi 连接当前 Dev 实例。' : '仅更新 Pi 配置，不会调用上游。'}</p>}
        </div>
        {blocked ? <Button variant="secondary" isDisabled={busy} onPress={readAgain}>重新读取配置</Button>
          : <Button className="shrink-0" isDisabled={!canSave} onPress={() => setConfirm('save')}>保存到本机</Button>}
      </div>
      {parameterModel && <PiModelParameters key={parameterId} model={parameterModel} onClose={() => setParameterId(null)} onApply={(model) => {
        updateDraft((prev) => updatePiGroup(prev, model));
        setParameterId(null);
      }} />}
      <ConfirmModal isOpen={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}
        title={confirm === 'save' ? '保存 Pi 配置到本机？' : confirm === 'rollback' ? '回滚 Portunus 服务商？' : '丢弃草稿并重新读取？'}
        description={confirm === 'save' ? saveDescription : confirm === 'rollback' ? '仅恢复备份中的 providers.portunus；若原文件没有此项则移除。其他服务商保持不变。' + (dirty ? ' 未保存的草稿也会丢弃。' : '') : '重新读取会覆盖当前草稿，不会改写磁盘。'}
        confirmText={confirm === 'save' ? '确认保存' : confirm === 'rollback' ? '确认回滚' : '丢弃并读取'}
        confirmVariant={confirm === 'save' ? 'primary' : 'danger'} onConfirm={perform} />
    </div>
  );
}
