import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Activity, Clock3, GitBranch, Play, RotateCw, Square, TerminalSquare, Trash2, UploadCloud, Variable, RefreshCw, Globe2 } from "lucide-react";

type ServiceRef = { id: string; name: string; type: "Website" | "Discord Bot" };
type Deployment = { id: string; status: string; createdAt: string; url?: string | null; meta?: { branch?: string; commitHash?: string; commitMessage?: string } | null; canRedeploy?: boolean; canRollback?: boolean };
type LogLine = { timestamp: string; message: string; severity?: string };
type DomainEntry = { id: string; domain: string; targetPort?: number | null; status?: { verificationToken?: string; certificateStatus?: string; dnsRecords?: { hostlabel: string; requiredValue: string; status: string }[] } };
type Metrics = { cpuCores: number | null; cpuPercentOfLimit: number | null; memoryMB: number | null; memoryPercentOfLimit: number | null };

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作に失敗しました。");
  return data;
}

export default function ServiceTools({ service, notify, onChanged }: { service: ServiceRef; notify: (message: string) => void; onChanged: () => void }) {
  const base = "/api/services/" + service.id;
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [stream, setStream] = useState<"deploy" | "build">("deploy");
  const [variables, setVariables] = useState<string[]>([]);
  const [domains, setDomains] = useState<{ serviceDomains: DomainEntry[]; customDomains: DomainEntry[] }>({ serviceDomains: [], customDomains: [] });
  const [customDomain, setCustomDomain] = useState("");
  const [variableName, setVariableName] = useState("");
  const [variableValue, setVariableValue] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [newName, setNewName] = useState(service.name);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"deploy" | "github" | "metrics" | "logs" | "domains" | "variables" | "settings">("deploy");

  const loadDeployments = useCallback(async () => {
    const data = await api(base + "/deployments");
    setDeployments(data.deployments || []);
  }, [base]);

  const loadMetrics = useCallback(async () => {
    const data = await api(base + "/metrics");
    setMetrics(data.metrics);
  }, [base]);

  const loadLogs = useCallback(async () => {
    const data = await api(base + "/logs?stream=" + stream);
    setLogs(data.logs || []);
  }, [base, stream]);

  const loadDomains = useCallback(async () => {
    const data = await api(base + "/domains");
    setDomains({ serviceDomains: data.serviceDomains || [], customDomains: data.customDomains || [] });
  }, [base]);

  const loadVariables = useCallback(async () => {
    const data = await api(base + "/variables");
    setVariables(data.names || []);
  }, [base]);

  useEffect(() => {
    setNewName(service.name);
    void Promise.allSettled([loadDeployments(), loadMetrics(), loadLogs(), loadVariables(), loadDomains()]);
  }, [service.id, service.name, loadDeployments, loadMetrics, loadLogs, loadVariables, loadDomains]);

  async function action(name: "deploy" | "restart" | "stop" | "redeploy") {
    if (busy) return;
    if ((name === "stop" || name === "restart" || name === "redeploy") && !window.confirm(name === "stop" ? "このサービスを停止しますか？" : name === "restart" ? "このサービスを再起動しますか？" : "最新のデプロイを再デプロイしますか？")) return;
    setBusy(true);
    try {
      await api(base + "/" + name, { method: "POST", body: "{}" });
      notify(name === "stop" ? "停止処理を要求しました。" : name === "restart" ? "再起動を要求しました。" : name === "redeploy" ? "再デプロイを要求しました。" : "デプロイを要求しました。");
      await loadDeployments();
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function connectGitHub(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(base + "/source", { method: "POST", body: JSON.stringify({ repo, branch }) });
      notify("GitHubリポジトリを接続しました。Push時の自動デプロイが有効になります。");
      await loadDeployments();
    } catch (error) {
      notify(error instanceof Error ? error.message : "GitHub接続に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function createDomain(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await api(base + "/domains", { method: "POST", body: JSON.stringify({ domain: customDomain.trim() }) });
      setCustomDomain("");
      await loadDomains();
      if (data.kind === "custom") notify("カスタムドメインを追加しました。DNSレコードを設定してください。");
      else notify("Railwayドメインを作成しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "ドメインを追加できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function deleteDomain(id: string, kind: "service" | "custom") {
    if (!window.confirm("このドメインを削除しますか？")) return;
    try {
      await api(base + "/domains", { method: "DELETE", body: JSON.stringify({ id, kind }) });
      await loadDomains();
      notify("ドメインを削除しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "ドメインを削除できませんでした。");
    }
  }

  async function saveVariable(event: FormEvent) {
    event.preventDefault();
    if (!variableName.trim() || !variableValue || busy) return;
    setBusy(true);
    try {
      await api(base + "/variables", { method: "PUT", body: JSON.stringify({ name: variableName.trim(), value: variableValue }) });
      setVariableName("");
      setVariableValue("");
      await loadVariables();
      notify("環境変数を保存しました。値は再表示されません。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "環境変数を保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function deleteVariable(name: string) {
    if (!window.confirm(name + " を削除しますか？")) return;
    try {
      await api(base + "/variables", { method: "DELETE", body: JSON.stringify({ name }) });
      await loadVariables();
      notify("環境変数を削除しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "削除できませんでした。");
    }
  }

  async function renameService(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(base + "/settings", { method: "PATCH", body: JSON.stringify({ name: newName }) });
      notify("サービス名を変更しました。");
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "変更できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  const tabs = [
    ["deploy", "デプロイ", Activity], ["github", "GitHub", GitBranch], ["metrics", "監視", Activity],
    ["logs", "ログ", TerminalSquare], ["domains", "ドメイン", Globe2], ["variables", "環境変数", Variable], ["settings", "設定", RefreshCw],
  ] as const;

  return <section className="tools-panel">
    <div className="tools-tabs">{tabs.map(([id, label, Icon]) => <button key={id} className={tab === id ? "tools-tab active" : "tools-tab"} onClick={() => setTab(id)}><Icon size={15} />{label}</button>)}</div>
    {tab === "deploy" && <div className="tools-content">
      <div className="tools-heading"><div><h3>デプロイ操作</h3><p>Railwayのサービスに対して操作します。</p></div><button className="secondary-button" onClick={() => void loadDeployments()}><RefreshCw size={14} /> 更新</button></div>
      <div className="tools-actions">
        <button className="primary-button" disabled={busy} onClick={() => void action("deploy")}><Play size={15} /> デプロイ</button>
        <button className="secondary-button" disabled={busy} onClick={() => void action("redeploy")}><UploadCloud size={15} /> 再デプロイ</button>
        <button className="secondary-button" disabled={busy} onClick={() => void action("restart")}><RotateCw size={15} /> 再起動</button>
        <button className="secondary-button" disabled={busy} onClick={() => void action("stop")}><Square size={14} /> 停止</button>
      </div>
      <h4>デプロイ履歴</h4>
      <div className="tools-list">{deployments.map(item => <div className="tools-list-row" key={item.id}><div><strong>{item.status}</strong><small>{new Date(item.createdAt).toLocaleString("ja-JP")} · {item.meta?.branch || "branch unknown"}</small>{item.meta?.commitMessage && <small>{item.meta.commitMessage}</small>}</div><code>{item.id.slice(0, 8)}</code></div>)}{deployments.length === 0 && <p className="tools-muted">デプロイ履歴はありません。</p>}</div>
    </div>}
    {tab === "github" && <div className="tools-content">
      <div className="tools-heading"><div><h3>GitHub連携</h3><p>リポジトリのPushを検知して自動デプロイします。</p></div><GitBranch size={19} /></div>
      <form className="tools-form" onSubmit={connectGitHub}>
        <label>リポジトリ（owner/repository）<input required value={repo} onChange={e => setRepo(e.target.value)} placeholder="example/my-discord-bot" /></label>
        <label>ブランチ<input required value={branch} onChange={e => setBranch(e.target.value)} placeholder="main" /></label>
        <button className="primary-button" disabled={busy || !repo.trim()}><GitBranch size={15} /> リポジトリを接続</button>
      </form>
      <p className="tools-note">Railway側で対象GitHubアカウント／リポジトリへの接続許可が必要です。接続に失敗した場合は、RailwayのGitHub App連携を確認してください。</p>
    </div>}
    {tab === "metrics" && <div className="tools-content">
      <div className="tools-heading"><div><h3>リソース監視</h3><p>直近1時間の最新サンプル。データがない場合は未取得と表示します。</p></div><button className="secondary-button" onClick={() => void loadMetrics()}><RefreshCw size={14} /> 更新</button></div>
      <div className="tools-metric-grid">
        <div><small>CPU / 0.25 vCPU</small><strong>{metrics?.cpuCores == null ? "—" : metrics.cpuCores.toFixed(3) + " vCPU"}</strong><span>{metrics?.cpuPercentOfLimit == null ? "未取得" : metrics.cpuPercentOfLimit + "% of limit"}</span></div>
        <div><small>Memory / 256 MB</small><strong>{metrics?.memoryMB == null ? "—" : metrics.memoryMB.toFixed(1) + " MB"}</strong><span>{metrics?.memoryPercentOfLimit == null ? "未取得" : metrics.memoryPercentOfLimit + "% of limit"}</span></div>
      </div>
      <p className="tools-note">現在は監視表示のみです。閾値超過時の自動停止は、誤停止防止の猶予判定・通知・監視ワーカーを追加してから有効化します。</p>
    </div>}
    {tab === "logs" && <div className="tools-content">
      <div className="tools-heading"><div><h3>ログ</h3><p>最新デプロイのログを表示します。</p></div><button className="secondary-button" onClick={() => void loadLogs()}><RefreshCw size={14} /> 更新</button></div>
      <div className="tools-actions"><button className={stream === "deploy" ? "secondary-button selected" : "secondary-button"} onClick={() => setStream("deploy")}>実行ログ</button><button className={stream === "build" ? "secondary-button selected" : "secondary-button"} onClick={() => setStream("build")}>ビルドログ</button></div>
      <div className="tools-log">{logs.map((line, index) => <div key={index}><time>{new Date(line.timestamp).toLocaleTimeString("ja-JP")}</time><span>{line.severity || "INFO"}</span><code>{line.message}</code></div>)}{logs.length === 0 && <p>ログはありません。</p>}</div>
    </div>}
    {tab === "domains" && <div className="tools-content">
      <div className="tools-heading"><div><h3>ドメイン管理</h3><p>Railwayドメインまたは所有するカスタムドメインを追加できます。</p></div><Globe2 size={19} /></div>
      <form className="tools-form" onSubmit={createDomain}>
        <label>カスタムドメイン（任意）<input value={customDomain} onChange={e => setCustomDomain(e.target.value)} placeholder="app.example.com（空欄ならRailwayドメイン）" /></label>
        <button className="primary-button" disabled={busy}>ドメインを追加</button>
      </form>
      <h4>Railwayドメイン</h4>
      <div className="tools-list">{domains.serviceDomains.map(domain => <div className="tools-list-row" key={domain.id}><div><strong>{domain.domain}</strong><small>Port: {domain.targetPort ?? "自動"}</small></div><button className="icon-button" onClick={() => void deleteDomain(domain.id, "service")} aria-label="ドメインを削除"><Trash2 size={15} /></button></div>)}{domains.serviceDomains.length === 0 && <p className="tools-muted">Railwayドメインはありません。</p>}</div>
      <h4>カスタムドメイン</h4>
      <div className="tools-list">{domains.customDomains.map(domain => <div className="tools-list-row" key={domain.id}><div><strong>{domain.domain}</strong><small>Certificate: {domain.status?.certificateStatus || "Pending"}</small>{domain.status?.verificationToken && <small>TXT verification token: {domain.status.verificationToken}</small>}{domain.status?.dnsRecords?.map((record, index) => <small key={index}>{record.hostlabel || "@"} · {record.status} · {record.requiredValue}</small>)}</div><button className="icon-button" onClick={() => void deleteDomain(domain.id, "custom")} aria-label="カスタムドメインを削除"><Trash2 size={15} /></button></div>)}{domains.customDomains.length === 0 && <p className="tools-muted">カスタムドメインはありません。</p>}</div>
    </div>}
    {tab === "variables" && <div className="tools-content">
      <div className="tools-heading"><div><h3>環境変数・Secret</h3><p>登録済みの値は取得・表示しません。</p></div><Variable size={19} /></div>
      <form className="tools-form variable-form" onSubmit={saveVariable}>
        <label>変数名<input required value={variableName} onChange={e => setVariableName(e.target.value)} placeholder="DISCORD_BOT_TOKEN" /></label>
        <label>値（Secret）<input required type="password" autoComplete="new-password" value={variableValue} onChange={e => setVariableValue(e.target.value)} placeholder="値を入力" /></label>
        <button className="primary-button" disabled={busy || !variableName.trim() || !variableValue}>保存・更新</button>
      </form>
      <div className="tools-list">{variables.map(name => <div className="tools-list-row" key={name}><div><strong>{name}</strong><small>値は非表示</small></div><button className="icon-button" aria-label={name + "を削除"} onClick={() => void deleteVariable(name)}><Trash2 size={15} /></button></div>)}{variables.length === 0 && <p className="tools-muted">環境変数はありません。</p>}</div>
    </div>}
    {tab === "settings" && <div className="tools-content">
      <div className="tools-heading"><div><h3>サービス設定</h3><p>所有サービスの表示名を変更できます。</p></div><Clock3 size={19} /></div>
      <form className="tools-form" onSubmit={renameService}><label>サービス名<input required maxLength={48} value={newName} onChange={e => setNewName(e.target.value)} /></label><button className="primary-button" disabled={busy || !newName.trim()}>名前を保存</button></form>
      <p className="tools-note">ドメイン編集とZIPファイルからの直接デプロイは、Railway APIのアップロード経路を確認したうえで別途実装します。</p>
    </div>}
  </section>;
}
