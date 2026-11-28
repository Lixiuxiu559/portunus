import { Link } from 'react-router-dom';
import { PI_ENV_KEY, piProvider } from '../../../shared/pi-models.mjs';
import CopyButton from '../../components/CopyButton';
import PiEnvSetup from './PiEnvSetup';
import { DocLink, GuideStep } from './shared';

export default function PiExample({ baseUrl, group, apiKey, logsPath }) {
  const snippet = JSON.stringify({ providers: { portunus: piProvider(baseUrl, PI_ENV_KEY, [{ id: group?.name || '你的分组名称' }]) } }, null, 2);
  return (
    <div className="pi-example space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-medium">Pi 手动接入</h3><p className="mt-1 text-xs leading-5 text-muted">将上方选中的分组添加到 Pi。复制示例不会包含真实令牌。</p></div>
        <span className="text-xs"><DocLink href="https://docs.pi.dev/latest/models-configuration">官方文档</DocLink></span>
      </div>
      <div className="service-manual space-y-3">
        <div className="pi-section">
          <GuideStep number={1} title="合并配置">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>打开 <code>~/.pi/agent/models.json</code>，合并 <code>providers.portunus</code>，保留其他服务商。</p>
              <CopyButton value={snippet} label="复制 models.json 配置" text="复制配置" iconOnly={false} disabled={!group?.items?.length} />
            </div>
            <details className="service-disclosure text-muted">
              <summary>查看 JSON 与文件位置</summary>
              <div className="space-y-2 pt-2 text-xs leading-5">
                <p>Windows：<code>%USERPROFILE%\.pi\agent\models.json</code>。如果用了 <code>PI_CODING_AGENT_DIR</code> 或 <code>--agent-dir</code>，请使用该目录下的 <code>models.json</code>。</p>
                <p>新文件可以直接粘贴；已有文件只合并服务商配置。<code>models[].id</code> 是 Portunus 分组名，不是渠道模型 ID。</p>
                <pre className="service-code m-0 overflow-auto p-3 select-text"><code>{snippet}</code></pre>
              </div>
            </details>
          </GuideStep>
        </div>
        <div className="pi-section">
          <GuideStep number={2} title="设置令牌">
            <p>在启动 Pi 的终端将 Portunus 令牌设置为 <code>PORTUNUS_API_KEY</code>。</p>
            <details className="service-disclosure text-muted">
              <summary>查看终端设置命令</summary>
              <div className="pt-2"><PiEnvSetup apiKey={apiKey} /></div>
            </details>
          </GuideStep>
        </div>
        <div className="pi-section">
          <GuideStep number={3} title="启动 Pi 并选择模型">
            <p>在同一终端运行 <code>pi</code>，用 <code>/model</code> 选择 <code className="break-all">portunus/{group?.name || '分组名称'}</code>。</p>
            <p className="text-xs leading-5 text-muted">不修改 Pi 的默认模型。发出测试消息后，可在<Link to={logsPath} className="text-accent hover:underline">调用记录</Link>核对结果。实际生成可能由上游收费。</p>
          </GuideStep>
        </div>
      </div>
    </div>
  );
}
