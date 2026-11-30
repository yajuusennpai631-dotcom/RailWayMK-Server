import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Activity, Clock3, GitBranch, Play, RotateCw, Square, TerminalSquare, Trash2, UploadCloud, Variable, RefreshCw, Globe2, FileUp, Code2 } from "lucide-react";

type ServiceRef = { id: string; name: string; type: "Website" | "Discord Bot" };
type Deployment = { id: string; status: string; createdAt: string; url?: string | null; meta?: { branch?: string; commitHash?: string; commitMessage?: string } | null; canRedeploy?: boolean; canRollback?: boolean };
type LogLine = { timestamp: string; message: string; severity?: string };
type DomainEntry = { id: string; domain: string; targetPort?: number | null; status?: { verificationToken?: string; certificateStatus?: string; dnsRecords?: { hostlabel: string; requiredValue: string; status: string }[] } };
type Metrics = { cpuCores: number | null; cpuPercentOfLimit: number | null; memoryMB: number | null; memoryPercentOfLimit: number | null };
type MetricSample = { at: string; cpuCores: number | null; memoryMB: number | null };
type HealthCheck = { ok: boolean; skipped?: boolean; statusCode: number | null; latencyMs: number; checkedAt: string; error?: string };
type GitHubRepo = { fullName: string; defaultBranch: string; private: boolean; htmlUrl: string };
type UploadTracking = { baselineDeploymentId: string | null; startedAt: number; deploymentId: string | null; status: string; details?: string[] };

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作に失敗しました。");
  return data;
}

function MetricHistoryChart({ title, unit, limit, field, samples }: {
  title: string;
  unit: string;
  limit: number;
  field: "cpuCores" | "memoryMB";
  samples: MetricSample[];
}) {
  const values = samples.map(sample => sample[field]).filter((value): value is number => value !== null && Number.isFinite(value));
  const maxValue = Math.max(limit, ...values, 1) * 1.15;
  const points = samples.flatMap((sample, index) => {
    const value = sample[field];
    if (value === null || !Number.isFinite(value)) return [];
    const x = samples.length <= 1 ? 300 : 24 + index / (samples.length - 1) * 552;
    const y = 128 - value / maxValue * 100;
    return [`${x.toFixed(1)},${y.toFixed(1)}`];
  }).join(" ");
  const thresholdY = 128 - limit / maxValue * 100;
  const latest = samples.length ? samples[samples.length - 1][field] : null;
  return <section className="metric-history-card">
    <div className="metric-history-heading"><strong>{title}</strong><span>{latest === null ? "—" : latest.toFixed(1) + " " + unit}</span></div>
    {points ? <svg viewBox="0 0 600 160" role="img" aria-label={title + "の過去7日間の推移"}>
      <line x1="24" y1="128" x2="576" y2="128" stroke="var(--line-strong)" strokeWidth="1" />
      <line x1="24" y1={thresholdY} x2="576" y2={thresholdY} stroke="var(--warning)" strokeWidth="1.5" strokeDasharray="5 5" />
      <polyline points={points} fill="none" stroke="var(--success)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg> : <div className="metric-history-empty">履歴データはまだありません</div>}
    <div className="metric-history-footer"><span>上限 {limit} {unit}</span><span>{samples.length} samples</span></div>
  </section>;
}

export default function ServiceTools({ service, notify, onChanged }: { service: ServiceRef; notify: (message: string) => void; onChanged: () => void }) {
  const base = "/api/services/" + service.id;
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [metricHistory, setMetricHistory] = useState<MetricSample[]>([]);
  const [health, setHealth] = useState<HealthCheck | null>(null);
  const [healthChecking, setHealthChecking] = useState(false);
  const [envFile, setEnvFile] = useState<File | null>(null);
  const [envImporting, setEnvImporting] = useState(false);
  const [template, setTemplate] = useState<"node-web" | "node-bot" | "python-bot">("node-web");
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [stream, setStream] = useState<"deploy" | "build">("deploy");
  const [variables, setVariables] = useState<string[]>([]);
  const [domains, setDomains] = useState<{ serviceDomains: DomainEntry[]; customDomains: DomainEntry[] }>({ serviceDomains: [], customDomains: [] });
  const [customDomain, setCustomDomain] = useState("");
  const [variableName, setVariableName] = useState("");
  const [variableValue, setVariableValue] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [githubConnected, setGithubConnected] = useState(false);
  const [githubLogin, setGithubLogin] = useState<string | null>(null);
  const [githubRepos, setGithubRepos] = useState<GitHubRepo[]>([]);
  const [newName, setNewName] = useState(service.name);
  const [busy, setBusy] = useState(false);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipInputKey, setZipInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadTracking, setUploadTracking] = useState<UploadTracking | null>(null);
  const [tab, setTab] = useState<"deploy" | "github" | "metrics" | "logs" | "domains" | "variables" | "settings">("deploy");

  const loadDeployments = useCallback(async () => {
    const data = await api(base + "/deployments");
    setDeployments(data.deployments || []);
  }, [base]);

  const loadHealthStatus = useCallback(async () => {
    const data = await api(base + "/health-status");
    setHealth(data.health || null);
  }, [base]);

  const loadMetrics = useCallback(async () => {
    const data = await api(base + "/metrics");
    setMetrics(data.metrics);
  }, [base]);

  const loadMetricHistory = useCallback(async () => {
    const data = await api(base + "/metrics-history");
    setMetricHistory(data.history || []);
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

  const loadGitHub = useCallback(async () => {
    const status = await api("/api/github/status");
    setGithubConnected(Boolean(status.connected));
    setGithubLogin(status.githubLogin || null);
    if (status.connected) {
      const data = await api("/api/github/repos");
      setGithubRepos(data.repositories || []);
    } else {
      setGithubRepos([]);
    }
  }, []);

  useEffect(() => {
    setNewName(service.name);
    void Promise.allSettled([loadDeployments(), loadMetrics(), loadMetricHistory(), loadHealthStatus(), loadVariables(), loadDomains(), loadGitHub()]);
  }, [service.id, service.name, loadDeployments, loadMetrics, loadMetricHistory, loadHealthStatus, loadVariables, loadDomains, loadGitHub]);

  useEffect(() => {
    if (tab !== "logs") return;
    void loadLogs().catch(() => notify("ログを取得できませんでした。"));
  }, [tab, loadLogs]);

  useEffect(() => {
    const timer = window.setInterval(() => void loadHealthStatus().catch(() => undefined), 60000);
    return () => window.clearInterval(timer);
  }, [loadHealthStatus]);

  useEffect(() => {
    if (!uploadTracking || ["SUCCESS", "FAILED", "CRASHED", "WAITING"].includes(uploadTracking.status)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const data = await api(base + "/deployments");
        if (cancelled) return;
        const items: Deployment[] = data.deployments || [];
        setDeployments(items);
        const deployment = uploadTracking.deploymentId
          ? items.find(item => item.id === uploadTracking.deploymentId)
          : items.find(item => item.id !== uploadTracking.baselineDeploymentId && Date.parse(item.createdAt) >= uploadTracking.startedAt - 5000);

        if (deployment) {
          const status = deployment.status.toUpperCase();
          if (status === "SUCCESS") {
            setUploadTracking({ ...uploadTracking, deploymentId: deployment.id, status });
            return;
          }
          if (status === "FAILED" || status === "CRASHED") {
            const [buildResult, deployResult] = await Promise.all([
              api(base + "/logs?stream=build").catch(() => ({ logs: [] })),
              api(base + "/logs?stream=deploy").catch(() => ({ logs: [] })),
            ]);
            if (cancelled) return;
            const errors = [...(buildResult.logs || []), ...(deployResult.logs || [])]
              .filter((line: LogLine) => line.severity?.toLowerCase() === "error")
              .slice(-3)
              .map((line: LogLine) => line.message
                .replace(/(token|secret|password|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[redacted]")
                .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
                .slice(0, 240));
            setUploadTracking({ ...uploadTracking, deploymentId: deployment.id, status, details: errors });
            return;
          }
          if (uploadTracking.deploymentId !== deployment.id || uploadTracking.status !== status) {
            setUploadTracking({ ...uploadTracking, deploymentId: deployment.id, status });
            return;
          }
        }

        if (Date.now() - uploadTracking.startedAt >= 180000) {
          setUploadTracking({ ...uploadTracking, status: "WAITING" });
          return;
        }
      } catch {
      }
      if (!cancelled) timer = setTimeout(poll, 4000);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [base, uploadTracking]);

  async function action(name: "deploy" | "restart" | "stop" | "redeploy") {
    if (busy) return;
    if ((name === "stop" || name === "restart" || name === "redeploy") && !window.confirm(name === "stop" ? "このサービスを停止しますか？" : name === "restart" ? "このサービスを再起動しますか？" : "最新のデプロイを再デプロイしますか？")) return;
    setBusy(true);
    try {
      await api(base + "/" + name, { method: "POST", body: "{}" });
      notify(name === "stop" ? "停止処理を要求しました。" : name === "restart" ? "再起動を要求しました。" : name === "redeploy" ? "再デプロイを要求しました。" : "デプロイを要求しました。");
      await loadDeployments().catch(() => notify("操作要求は受け付けられましたが、デプロイ履歴を更新できませんでした。"));
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function deploymentAction(actionName: "rollback" | "cancel", deployment: Deployment) {
    if (busy) return;
    const message = actionName === "rollback"
      ? "このデプロイの状態にロールバックを要求しますか？現在のデプロイは置き換えられます。"
      : "このデプロイ処理をキャンセルしますか？";
    if (!window.confirm(message)) return;
    setBusy(true);
    try {
      await api(base + "/" + actionName, {
        method: "POST",
        body: JSON.stringify({ deploymentId: deployment.id }),
      });
      notify(actionName === "rollback"
        ? "ロールバック要求を受け付けました。完了するまでデプロイ履歴を確認してください。"
        : "キャンセル要求を受け付けました。");
      await loadDeployments().catch(() => undefined);
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "デプロイ操作に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function checkHealth() {
    if (healthChecking) return;
    setHealthChecking(true);
    try {
      const result = await api(base + "/health-check") as HealthCheck;
      setHealth(result);
      notify(result.skipped ? "このサービスはHTTP監視対象外です。" : result.ok ? "接続確認に成功しました。" : "接続確認で問題を検出しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "接続確認に失敗しました。");
    } finally {
      setHealthChecking(false);
    }
  }

  async function deployTemplate() {
    if (busy || uploading) return;
    if (!window.confirm("選択したテンプレートで現在のサービスのソースコードを置き換えてデプロイしますか？")) return;
    setBusy(true);
    try {
      await api(base + "/template", { method: "POST", body: JSON.stringify({ template }) });
      notify("テンプレートのデプロイ要求を受け付けました。履歴で完了状態を確認してください。");
      await loadDeployments();
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "テンプレートをデプロイできませんでした。");
    } finally { setBusy(false); }
  }
  async function uploadZip() {
    if (!zipFile || uploading || busy) return;
    if (!zipFile.name.toLowerCase().endsWith(".zip")) {
      notify("ZIPファイルを選択してください。");
      return;
    }
    if (zipFile.size > 20 * 1024 * 1024) {
      notify("ZIPファイルは20 MB以下にしてください。");
      return;
    }
    setUploading(true);
    setUploadTracking(null);
    try {
      const before = await api(base + "/deployments").catch(() => ({ deployments: [] }));
      const baselineDeploymentId = before.deployments?.[0]?.id || null;
      const startedAt = Date.now();
      const response = await fetch(base + "/upload", {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: zipFile,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "ZIPのアップロードに失敗しました。");
      setZipFile(null);
      setZipInputKey(value => value + 1);
      setUploadTracking({ baselineDeploymentId, startedAt, deploymentId: null, status: "QUEUED" });
      notify("アップロードを受け付けました。デプロイ状態を確認しています。");
      await loadDeployments();
      onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : "ZIPのアップロードに失敗しました。");
    } finally {
      setUploading(false);
    }
  }

  async function disconnectGitHub() {
    if (!window.confirm("GitHub連携を解除しますか？")) return;
    try {
      await api("/api/github/connection", { method: "DELETE", body: "{}" });
      setGithubConnected(false);
      setGithubLogin(null);
      setGithubRepos([]);
      setRepo("");
      notify("GitHub連携を解除しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "GitHub連携を解除できませんでした。");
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

  async function importEnvFile() {
    if (!envFile || envImporting || busy) return;
    setEnvImporting(true);
    try {
      const source = await envFile.text();
      if (new TextEncoder().encode(source).length > 32768) throw new Error(".envファイルは32 KB以下にしてください。");
      const parsed = new Map<string, string>();
      const invalidLines: number[] = [];
      for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!match) { invalidLines.push(index + 1); continue; }
        const name = match[1];
        let value = match[2].trim();
        const quoted = value.match(/^(['"])(.*)\1(?:\s+#.*)?$/);
        if (quoted) value = quoted[2];
        else value = value.replace(/\s+#.*$/, "").trim();
        parsed.set(name, value);
      }
      if (invalidLines.length) throw new Error(".envの形式を確認してください。問題のある行: " + invalidLines.slice(0, 10).join(", "));
      const entries = [...parsed.entries()].map(([name, value]) => ({ name, value }));
      if (!entries.length || entries.length > 50) throw new Error(".envには1〜50個の環境変数を指定してください。");
      const result = await api(base + "/variables/import", { method: "POST", body: JSON.stringify({ entries }) });
      setEnvFile(null);
      await loadVariables();
      notify(result.imported.length + "件の環境変数を登録しました。値は表示されません。");
    } catch (error) {
      await loadVariables().catch(() => undefined);
      notify(error instanceof Error ? error.message : ".envの取り込みに失敗しました。");
    } finally { setEnvImporting(false); }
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
      <section className="template-deploy-panel">
        <div><h4><Code2 size={15} /> プロジェクトテンプレート</h4><p>サンプルコードをこのサービスへ送信してデプロイします。既存のソースコードは置き換わります。</p></div>
        <label>テンプレート<select value={template} onChange={event => setTemplate(event.target.value as typeof template)}>
          <option value="node-web">Node.js Webサイト</option>
          <option value="node-bot">Node.js Discord Bot</option>
          <option value="python-bot">Python Discord Bot</option>
        </select></label>
        <div className="zip-upload-footer"><span>Botテンプレートはデプロイ後に DISCORD_BOT_TOKEN を登録してください。</span><button type="button" className="primary-button" disabled={busy || uploading} onClick={() => void deployTemplate()}>テンプレートをデプロイ</button></div>
      </section>
      <section className="zip-upload-panel">
        <div><h4>ZIPファイルからデプロイ</h4><p>ブラウザからZIPを選択して、このサービスへ直接デプロイします。最大20 MB。</p></div>
        <label className="zip-file-picker"> <UploadCloud size={16} /> ZIPファイルを選択
          <input key={zipInputKey} type="file" accept=".zip,application/zip" onChange={event => setZipFile(event.target.files?.[0] || null)} />
        </label>
        <div className="zip-upload-footer"><span>{zipFile ? `${zipFile.name} · ${(zipFile.size / 1024 / 1024).toFixed(1)} MB` : "ZIPファイルが選択されていません。"}</span><button type="button" className="primary-button" disabled={!zipFile || busy || uploading} onClick={() => void uploadZip()}>{uploading ? "アップロード中..." : "アップロードしてデプロイ"}</button></div>
        {uploadTracking && <div className={"zip-deploy-status " + (uploadTracking.status === "SUCCESS" ? "is-success" : ["FAILED", "CRASHED"].includes(uploadTracking.status) ? "is-error" : "")} role="status" aria-live="polite">
          <strong>{uploadTracking.status === "QUEUED" ? "アップロード受付済み" : uploadTracking.status === "BUILDING" ? "ビルド中" : uploadTracking.status === "DEPLOYING" ? "アプリ起動中" : uploadTracking.status === "SUCCESS" ? "デプロイ成功" : uploadTracking.status === "FAILED" ? "デプロイ失敗" : uploadTracking.status === "CRASHED" ? "アプリ起動失敗" : uploadTracking.status === "WAITING" ? "デプロイ履歴を確認できません" : uploadTracking.status}</strong>
          <span>{uploadTracking.deploymentId ? "Deployment: " + uploadTracking.deploymentId.slice(0, 8) : uploadTracking.status === "WAITING" ? "受付後3分経過しました。履歴を更新して状態を確認してください。" : "Railwayの状態を確認しています。"}</span>
          {uploadTracking.details?.map((detail, index) => <code key={index}>{detail}</code>)}
          {uploadTracking.status === "WAITING" && <button type="button" className="secondary-button" onClick={() => { setUploadTracking(null); void loadDeployments(); }}>状態確認を終了</button>}
        </div>}
        <p className="tools-note">ZIP内のパストラバーサル・リンク・過大な展開サイズを検査します。ソースコード内にAPIキーやパスワードを含めないでください。</p><p className="tools-note">共有Railwayプロジェクト内で実行されます。Private Networkingによるサービス間の完全な分離は保証されないため、信頼できるコードのみをアップロードしてください。</p>
      </section>
      <h4>デプロイ履歴</h4>
      <div className="tools-list">{deployments.map(item => <div className="tools-list-row" key={item.id}><div><strong>{item.status}</strong><small>{new Date(item.createdAt).toLocaleString("ja-JP")} · {item.meta?.branch || "branch unknown"}</small>{item.meta?.commitMessage && <small>{item.meta.commitMessage}</small>}</div><div className="tools-actions">{item.canRollback && <button type="button" className="secondary-button" disabled={busy} onClick={() => void deploymentAction("rollback", item)}>ロールバック</button>}{["BUILDING", "DEPLOYING", "INITIALIZING", "QUEUED", "WAITING", "NEEDS_APPROVAL"].includes(item.status) && <button type="button" className="secondary-button" disabled={busy} onClick={() => void deploymentAction("cancel", item)}>キャンセル</button>}<code>{item.id.slice(0, 8)}</code></div></div>)}{deployments.length === 0 && <p className="tools-muted">デプロイ履歴はありません。</p>}</div>
    </div>}
    {tab === "github" && <div className="tools-content">
      <div className="tools-heading"><div><h3>GitHub連携</h3><p>GitHub Appでアカウントを認証し、アクセス可能なリポジトリを選択します。</p></div><GitBranch size={19} /></div>
      {!githubConnected ? <div className="tools-actions">
        <button className="primary-button" onClick={() => { window.location.href = "/auth/github/login"; }}><GitBranch size={15} /> GitHubアカウントを接続</button>
      </div> : <>
        <div className="tools-list-row"><div><strong>接続済み: {githubLogin || "GitHub"}</strong><small>ユーザー認証済み。アクセストークンは暗号化してサーバーに保存されます。</small></div><button className="secondary-button" onClick={() => void disconnectGitHub()}>連携解除</button></div>
        <form className="tools-form" onSubmit={connectGitHub}>
          <label>リポジトリ<select required value={repo} onChange={e => { setRepo(e.target.value); const selected = githubRepos.find(item => item.fullName === e.target.value); if (selected) setBranch(selected.defaultBranch || "main"); }}>
            <option value="">リポジトリを選択...</option>
            {githubRepos.map(item => <option key={item.fullName} value={item.fullName}>{item.fullName}{item.private ? " (Private)" : ""}</option>)}
          </select></label>
          <label>ブランチ<input required value={branch} onChange={e => setBranch(e.target.value)} placeholder="main" /></label>
          <button className="primary-button" disabled={busy || !repo.trim()}><GitBranch size={15} /> リポジトリを接続</button>
        </form>
      </>}
      <p className="tools-note">GitHub OAuthは利用者のリポジトリアクセス確認に使用します。RailwayのserviceConnectはRailway側に接続済みのGitHubアカウントを使うため、Railway側にも対象リポジトリへのアクセス許可が必要です。OAuthだけでRailwayの接続権限を代替するものではありません。</p>
    </div>}
    {tab === "metrics" && <div className="tools-content">
      <div className="tools-heading"><div><h3>リソース・稼働監視</h3><p>最新値と過去7日間のリソース推移、公開URLへの接続確認です。</p></div><div className="tools-actions"><button className="secondary-button" disabled={healthChecking} onClick={() => void checkHealth()}>{healthChecking ? "確認中..." : "接続確認"}</button><button className="secondary-button" onClick={() => void Promise.all([loadMetrics(), loadMetricHistory()]).catch(() => notify("メトリクスを更新できませんでした。"))}><RefreshCw size={14} /> 更新</button></div></div>
      <div className="tools-metric-grid">
        <div><small>CPU / 0.25 vCPU</small><strong>{metrics?.cpuCores == null ? "—" : metrics.cpuCores.toFixed(3) + " vCPU"}</strong><span>{metrics?.cpuPercentOfLimit == null ? "未取得" : metrics.cpuPercentOfLimit + "% of limit"}</span></div>
        <div><small>Memory / 256 MB</small><strong>{metrics?.memoryMB == null ? "—" : metrics.memoryMB.toFixed(1) + " MB"}</strong><span>{metrics?.memoryPercentOfLimit == null ? "未取得" : metrics.memoryPercentOfLimit + "% of limit"}</span></div>
      </div>
      <div className="metric-history-grid">
        <MetricHistoryChart title="CPU使用量" unit="vCPU" limit={0.25} field="cpuCores" samples={metricHistory} />
        <MetricHistoryChart title="メモリ使用量" unit="MB" limit={256} field="memoryMB" samples={metricHistory} />
      </div>
      <p className="tools-note">履歴は約5分間隔で記録し、直近7日分を保持します。監視開始前の期間は表示されません。</p>
      <div className="tools-list-row">
        <div><strong>公開URLの接続状態</strong><small>{health ? health.ok ? "正常応答 · HTTP " + health.statusCode : health.error || (health.statusCode ? "HTTP " + health.statusCode : "応答なし") : "まだ接続確認を実行していません。"}</small>{health && <small>{new Date(health.checkedAt).toLocaleString("ja-JP")} · {health.latencyMs} ms</small>}</div>
        <strong>{health ? health.skipped ? "対象外" : health.ok ? "正常" : "異常" : "未確認"}</strong>
      </div>
      <p className="tools-note">自動確認は約5分間隔で実行します。Railwayが発行した *.up.railway.app のHTTPS公開URLのみを確認します。最終確認: {health ? new Date(health.checkedAt).toLocaleString("ja-JP") : "まだありません"}。</p>
      <p className="tools-note">リソース監視は約1分間隔で最新メトリクスを確認します。CPU 0.25 vCPUまたはメモリ256 MBを超えた状態が継続すると警告し、12時間以内に回復しない場合は自動停止します。メトリクスを取得できない場合は判定を保留します。</p>
    </div>}
    {tab === "logs" && <div className="tools-content">
      <div className="tools-heading"><div><h3>ログ</h3><p>最新デプロイのログを表示します。</p></div><button className="secondary-button" onClick={() => void loadLogs().catch(() => notify("ログを取得できませんでした。"))}><RefreshCw size={14} /> 更新</button></div>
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
      <section className="env-protection-notice" role="note">
        <strong>システム管理用の環境変数は保護されています</strong>
        <p>この画面で操作できるのは、現在選択している利用者サービスの環境変数だけです。RailWayMK-Server本体の管理用設定はここには表示されず、更新・削除できません。.envの一括登録も選択中のサービスだけに反映されます。</p>
      </section>
      <form className="tools-form variable-form" onSubmit={saveVariable}>
        <label>変数名<input required value={variableName} onChange={e => setVariableName(e.target.value)} placeholder="DISCORD_BOT_TOKEN" /></label>
        <label>値（Secret）<input required type="password" autoComplete="new-password" value={variableValue} onChange={e => setVariableValue(e.target.value)} placeholder="値を入力" /></label>
        <button className="primary-button" disabled={busy || !variableName.trim() || !variableValue}>保存・更新</button>
      </form>
      <section className="env-import-panel">
        <div><h4><FileUp size={15} /> .envファイルを一括登録</h4><p>値はブラウザからRailwayへ送信されます。登録済みの値は表示しません。</p></div>
        <label className="zip-file-picker"><FileUp size={16} /> .envファイルを選択<input type="file" accept=".env,text/plain" onChange={event => setEnvFile(event.target.files?.[0] || null)} /></label>
        <div className="zip-upload-footer"><span>{envFile ? envFile.name + " · " + (envFile.size / 1024).toFixed(1) + " KB" : "ファイル未選択"}</span><button type="button" className="primary-button" disabled={!envFile || envImporting || busy} onClick={() => void importEnvFile()}>{envImporting ? "取り込み中..." : ".envを登録"}</button></div>
        <p className="tools-note">最大50変数・32 KB。コメントと引用符に対応します。変数展開や複数行値には対応しません。RAILWAY_で始まる予約変数は登録できません。</p>
      </section>
      <div className="tools-list">{variables.map(name => <div className="tools-list-row" key={name}><div><strong>{name}</strong><small>値は非表示</small></div><button className="icon-button" aria-label={name + "を削除"} onClick={() => void deleteVariable(name)}><Trash2 size={15} /></button></div>)}{variables.length === 0 && <p className="tools-muted">環境変数はありません。</p>}</div>
    </div>}
    {tab === "settings" && <div className="tools-content">
      <div className="tools-heading"><div><h3>サービス設定</h3><p>所有サービスの表示名を変更できます。</p></div><Clock3 size={19} /></div>
      <form className="tools-form" onSubmit={renameService}><label>サービス名<input required maxLength={48} value={newName} onChange={e => setNewName(e.target.value)} /></label><button className="primary-button" disabled={busy || !newName.trim()}>名前を保存</button></form>
      <p className="tools-note">このタブではサービスの表示名を変更できます。ドメインの追加・削除は「ドメイン」、ソースコードの更新は「デプロイ」タブから操作してください。</p>
    </div>}
  </section>;
}
