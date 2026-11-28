import CopyButton from '../../components/CopyButton';

const commands = [
  ['macOS / Linux · Bash 或 Zsh', 'read -rs PORTUNUS_API_KEY && export PORTUNUS_API_KEY'],
  ['Windows · PowerShell', "$env:PORTUNUS_API_KEY = '替换为你的 Portunus 令牌'"],
];

export default function PiEnvSetup({ apiKey }) {
  return (
    <div className="space-y-3 text-xs leading-5 text-muted">
      <div className="flex flex-wrap items-center gap-2">
        <p>使用 Portunus 访问令牌，不要使用上游渠道的 Key。</p>
        {apiKey && <CopyButton value={apiKey} label="复制当前 Portunus 令牌" text="复制令牌" iconOnly={false} />}
      </div>
      {commands.map(([shell, command]) => (
        <div className="rounded-lg border border-separator bg-surface-secondary/50 px-3 py-2" key={shell}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-foreground">{shell}</span>
            <CopyButton value={command} label={`复制 ${shell} 命令`} text="复制命令" iconOnly={false} />
          </div>
          <pre className="m-0 whitespace-pre-wrap break-all pt-1"><code>{command}</code></pre>
        </div>
      ))}
      <p>Bash / Zsh 运行命令后粘贴令牌并回车（不会回显）。PowerShell 请先替换占位符。</p>
    </div>
  );
}
