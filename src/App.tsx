import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import ServiceTools from "./ServiceTools";
import AdminPanel from "./AdminPanel";
import {
  Activity, ArrowUpRight, Bot, Cpu, FileText, Folder, Globe2, GitBranch, HardDrive, LayoutDashboard,
  Menu, Plus, Search, Server, Settings, ShieldCheck, TerminalSquare, UploadCloud, X, Users, RefreshCw,
} from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings" | "admin" | "github";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Deploying" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot";
  runtime: string;
  status: ServiceStatus;
  memory: number | null;
  cpu: number | null;
  cpuCores: number | null;
  updated: string;
};
type Quota = { website: number; bot: number; websiteLimit: number; botLimit: number; totalLimit: number };

const emptyQuota: Quota = { website: 0, bot: 0, websiteLimit: 2, botLimit: 2, totalLimit: 4 };
const navigation: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "概要", icon: LayoutDashboard },
  { id: "projects", label: "サービス", icon: Server },
  { id: "create", label: "新規作成", icon: Plus },
  { id: "github", label: "GitHub連携", icon: GitBranch },
  { id: "logs", label: "ログ", icon: TerminalSquare },
  { id: "settings", label: "設定", icon: Settings },
  { id: "admin", label: "運営者管理", icon: Users },
];

function Status({ status }: { status: ServiceStatus }) {
  return <span className={"status status-" + status.toLowerCase().replace(/ /g, "-")}><span />{status}</span>;
}

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [services, setServices] = useState<Service[]>([]);
  const [quota, setQuota] = useState<Quota>(emptyQuota);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"Website" | "Discord Bot">("Website");
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [accountName, setAccountName] = useState("Discord Account");

  function notify(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  }

  async function loadServices() {
    setRefreshing(true);
    try {
      const response = await fetch("/api/services");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "サービス一覧を取得できませんでした。");
      setServices(data.services.map((item: Omit<Service, "runtime" | "updated"> & { createdAt: string }) => ({
        ...item,
        runtime: "Railway",
        updated: new Date(item.createdAt).toLocaleString("ja-JP"),
      })));
      setQuota(data.quota);
    } catch (error) {
      notify(error instanceof Error ? error.message : "サービス一覧を取得できませんでした。");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadServices();
    const refreshTimer = window.setInterval(() => void loadServices(), 60000);
    void fetch("/api/session").then(async response => {
      if (!response.ok) throw new Error("session unavailable");
      const data = await response.json();
      if (typeof data.user?.username === "string" && data.user.username) setAccountName(data.user.username);
    }).catch(() => setAccountName("アカウント情報を取得できません"));
    return () => window.clearInterval(refreshTimer);
  }, []);

  const filtered = useMemo(
    () => services.filter((service) => service.name.toLowerCase().includes(query.toLowerCase())),
    [services, query],
  );
  const activeService = services.find((service) => service.id === selected);
  const online = services.filter((service) => service.status === "Online").length;
  const measuredCpu = services.filter((service) => service.cpuCores !== null);
  const measuredMemory = services.filter((service) => service.memory !== null);
  const totalCpuCores = measuredCpu.reduce((sum, service) => sum + (service.cpuCores || 0), 0);
  const totalMemoryMB = measuredMemory.reduce((sum, service) => sum + (service.memory || 0), 0);
  const pageTitle = activeService?.name ?? ({
    overview: "概要", projects: "サービス", create: "新規作成", logs: "ログ",
    settings: "設定", admin: "運営者管理", github: "GitHub連携",
  } satisfies Record<Page, string>)[page];

  function go(next: Page) {
    setPage(next);
    setSelected(null);
    setMobileOpen(false);
  }

  async function deleteService(service: Service) {
    if (!window.confirm("「" + service.name + "」を削除しますか？Railway上のサービスとデプロイも削除されます。")) return;
    try {
      const response = await fetch("/api/services", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId: service.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "サービスを削除できませんでした。");
      setSelected(null);
      await loadServices();
      notify("サービスを削除しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "サービスを削除できませんでした。");
    }
  }

  async function createService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      const response = await fetch("/api/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), type: newType }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "サービスを作成できませんでした。");
      let uploadMessage = "空のサービスを作成しました。";
      if (sourceFiles.length) {
        const isZip = sourceFiles.length === 1 && sourceFiles[0].name.toLowerCase().endsWith(".zip");
        const form = new FormData();
        for (const file of sourceFiles) form.append("files", file, file.name);
        const uploadResponse = await fetch(`/api/services/${data.service.id}/${isZip ? "upload" : "files"}`, {
          method: "POST",
          headers: isZip ? { "Content-Type": "application/zip" } : undefined,
          body: isZip ? sourceFiles[0] : form,
        });
        const uploadData = await uploadResponse.json();
        if (!uploadResponse.ok) throw new Error(uploadData.error || "サービスは作成されましたが、ソースコードの登録に失敗しました。");
        uploadMessage = "サービスを作成し、ソースコードをRailwayへ送信しました。デプロイ履歴で状態を確認できます。";
      }
      setNewName("");
      setSourceFiles([]);
      await loadServices();
      setSelected(data.service.id);
      setPage("projects");
      notify(uploadMessage);
    } catch (error) {
      notify(error instanceof Error ? error.message : "サービスを作成できませんでした。");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="app-shell">
      {mobileOpen && <button className="mobile-scrim" aria-label="メニューを閉じる" onClick={() => setMobileOpen(false)} />}
      <aside className={"sidebar " + (mobileOpen ? "sidebar-open" : "")}>
        <div className="brand">
          <div className="brand-mark"><span>R</span></div>
          <div><strong>RailWayMK</strong><small>HOSTING CONTROL</small></div>
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="閉じる"><X size={18} /></button>
        </div>
        <div className="workspace-switch">
          <div className="workspace-avatar">R</div>
          <div className="workspace-copy"><strong>Shared Project</strong><small>Production · 1 project</small></div>
        </div>
        <div className="nav-section">
          <p>WORKSPACE</p>
          {navigation.slice(0, 4).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={"nav-item " + (page === item.id && !activeService ? "active" : "")} onClick={() => go(item.id)}>
              <Icon size={17} /><span>{item.label}</span>{item.id === "projects" && <span className="nav-count">{services.length}</span>}
            </button>;
          })}
        </div>
        <div className="nav-section">
          <p>MANAGEMENT</p>
          {navigation.slice(4).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={"nav-item " + (page === item.id ? "active" : "")} onClick={() => go(item.id)}><Icon size={17} /><span>{item.label}</span></button>;
          })}
        </div>
        <div className="sidebar-bottom">
          <div className="user-profile"><div className="user-avatar">DC</div><div><strong>{accountName}</strong><small>Discord認証済み</small></div></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="icon-button menu-toggle" onClick={() => setMobileOpen(true)} aria-label="メニュー"><Menu size={19} /></button>
            <span>Shared Project</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong>
          </div>
          <div className="top-actions">
            <button className="secondary-button top-github" onClick={() => go("github")}><GitBranch size={14} /> GitHub連携</button>
            <span className="demo-pill"><span /> SHARED PROJECT</span>
          </div>
        </header>

        <div className="content">
          <div className="page-heading">
            <div><div className="eyebrow">HOSTING CONTROL</div><h1>{pageTitle}</h1><p>1つのRailwayプロジェクトを利用者ごとに分離して共有します。</p></div>
            <div className="page-heading-actions">
              <button className="secondary-button" disabled={refreshing} onClick={() => void loadServices()}><RefreshCw size={15} className={refreshing ? "refresh-icon spinning" : "refresh-icon"} /> 更新</button>
              <button className="primary-button" onClick={() => go("create")}><Plus size={16} /> 新規サービス</button>
            </div>
          </div>

          {activeService ? (
            <section className="panel service-detail">
              <div className="detail-head"><div><div className="eyebrow">SERVICE DETAIL</div><h2>{activeService.name}</h2><p>{activeService.runtime} · {activeService.type}</p></div><Status status={activeService.status} /></div>
              <div className="detail-grid">
                <Metric icon={Cpu} label="CPU使用率" value={activeService.cpu === null ? "—" : activeService.cpu + "%"} sub="上限目標 0.25 vCPU" />
                <Metric icon={Activity} label="メモリ使用量" value={activeService.memory === null ? "—" : activeService.memory + " MB"} sub="上限目標 256 MB" />
                <Metric icon={HardDrive} label="作成日時" value={activeService.updated} sub="Railwayサービス" />
              </div>
              <div className="notice-box"><ShieldCheck size={17} /><span>このサービスは共有プロジェクト内であなたのDiscord IDに紐付いています。操作は所有者確認を通じて実行されます。</span></div>
              <div className="button-row"><button className="secondary-button" onClick={() => void deleteService(activeService)}>サービスを削除</button></div>
              <button className="text-button" onClick={() => setSelected(null)}>← サービス一覧に戻る</button>
              <ServiceTools service={activeService} notify={notify} onChanged={() => void loadServices()} />
            </section>
          ) : page === "overview" ? (
            <>
              <div className="stats-grid">
                <StatCard label="登録サービス" value={String(services.length)} suffix={"/ " + quota.totalLimit} icon={Server} detail="あなたが所有するサービス" />
                <StatCard label="稼働中サービス" value={String(online)} suffix={"/ " + services.length} icon={Activity} detail="Railwayデプロイ状態から集計" />
                <StatCard label="メモリ使用量" value={measuredMemory.length ? totalMemoryMB.toFixed(1) : "—"} suffix=" MB" icon={HardDrive} detail={`${measuredMemory.length}/${services.length} サービスで計測`} />
                <StatCard label="CPU使用量" value={measuredCpu.length ? totalCpuCores.toFixed(3) : "—"} suffix=" vCPU" icon={Cpu} detail={`${measuredCpu.length}/${services.length} サービスで計測`} />
              </div>
              <div className="section-heading"><div><h2>あなたのサービス</h2><p>同一プロジェクト内の所有サービスのみ表示</p></div><button className="text-button" onClick={() => go("projects")}>すべて表示 <ArrowUpRight size={14} /></button></div>
              <ServiceTable services={services.slice(0, 5)} onSelect={setSelected} />
              {services.length === 0 && <div className="empty-state"><Server size={28} /><strong>{loading ? "読み込み中..." : "サービスはまだありません"}</strong><span>新規作成からWebサイトまたはBotを追加できます。</span></div>}
              <div className="bottom-grid">
                <section className="panel"><div className="panel-title"><div><h3>サービス上限</h3><p>利用者ごとの作成上限</p></div><ShieldCheck size={18} /></div>
                  <div className="policy-row"><span>Webサイト</span><strong>{quota.website}/{quota.websiteLimit}</strong></div>
                  <div className="policy-row"><span>Discord Bot</span><strong>{quota.bot}/{quota.botLimit}</strong></div>
                  <div className="policy-row"><span>合計</span><strong>{services.length}/{quota.totalLimit}</strong></div>
                </section>
                <section className="panel"><div className="panel-title"><div><h3>共有プロジェクト</h3><p>全利用者で共用</p></div><Server size={18} /></div>
                  <div className="activity-row"><span className="activity-dot" /><div><strong>Railway Project: RailWayMK-Server</strong><small>Production environment</small></div></div>
                  <div className="activity-row"><span className="activity-dot muted" /><div><strong>利用者ごとの所有権チェック</strong><small>API側で実施</small></div></div>
                </section>
              </div>
            </>
          ) : page === "projects" ? (
            <>
              <div className="toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="サービスを検索..." /></div><span className="result-count">{filtered.length} services</span></div>
              <ServiceTable services={filtered} onSelect={setSelected} />
              {filtered.length === 0 && <div className="empty-state"><Server size={28} /><strong>サービスが見つかりません</strong><span>自分が所有するサービスのみ表示されます。</span></div>}
            </>
          ) : page === "create" ? (
            <section className="panel create-panel">
              <div className="panel-title"><div><h2>新しいサービスを作成</h2><p>共用のRailwayプロジェクト内にサービスを追加します。</p></div><UploadCloud size={20} /></div>
              <form onSubmit={createService}>
                <label>サービス名<input required maxLength={48} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="例：My Discord Bot" /></label>
                <label>サービスの種類<select value={newType} onChange={(event) => setNewType(event.target.value as "Website" | "Discord Bot")}><option value="Website">Webサイト / Webアプリ</option><option value="Discord Bot">Discord Bot</option></select></label>
                <div className="notice-box"><ShieldCheck size={17} /><span>Webサイト {quota.website}/{quota.websiteLimit}、Bot {quota.bot}/{quota.botLimit}、合計 {services.length}/{quota.totalLimit}。利用者ごとに上限を強制します。</span></div>
                <div className="upload-placeholder"><UploadCloud size={25} /><strong>ソースコードの登録（任意）</strong><span>ZIPまたは複数の通常ファイルを、サービス作成と同時にアップロードできます。</span><label className="create-file-picker">ZIP / ファイルを選択<input type="file" multiple accept=".zip,application/zip,*/*" onChange={event => setSourceFiles(Array.from(event.target.files || []))} /></label><small>{sourceFiles.length ? sourceFiles.map(file => file.name).join("、") : "ZIPは1つだけ選択してください。通常ファイルは複数選択できます。最大20 MB。"}</small><small>GitHubリポジトリを接続して自動デプロイする方法も利用できます。</small><button type="button" className="secondary-button" onClick={() => go("github")}><GitBranch size={14} /> GitHub連携を開く</button></div>
                <div className="form-footer"><span>Projectは増やさず、Serviceだけを追加します。</span><button className="primary-button" type="submit" disabled={creating || services.length >= quota.totalLimit || (newType === "Website" ? quota.website >= quota.websiteLimit : quota.bot >= quota.botLimit) || sourceFiles.some(file => file.size > 20 * 1024 * 1024) || sourceFiles.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024 || (sourceFiles.filter(file => file.name.toLowerCase().endsWith(".zip")).length > 0 && sourceFiles.length !== 1)}><Plus size={16} /> {creating ? "作成中..." : "サービスを作成"}</button></div>
              </form>
            </section>
          ) : page === "github" ? (
            <GitHubIntegration notify={notify} />
          ) : page === "logs" ? (
            <section className="panel logs-panel"><div className="panel-title"><div><h2>イベントログ</h2><p>操作履歴・デプロイログ</p></div></div><div className="log-empty">ログは各サービスの詳細画面から確認できます。サービスを選択し、「ログ」タブを開いてください。<button className="secondary-button" onClick={() => go("projects")}>サービス一覧を開く</button></div></section>
          ) : page === "admin" ? (
            <AdminPanel notify={notify} />
          ) : (
            <div className="settings-layout">
              <section className="panel"><div className="panel-title"><div><h2>リソース制限方針</h2><p>サービスごとの標準上限</p></div><ShieldCheck size={19} /></div>
                <div className="setting-item"><div><strong>メモリ</strong><small>サービスごとの目標上限</small></div><b>256 MB</b></div>
                <div className="setting-item"><div><strong>CPU</strong><small>サービスごとの目標上限</small></div><b>0.25 vCPU</b></div>
                <div className="setting-item"><div><strong>超過時</strong><small>警告後、猶予時間経過で自動停止</small></div><b>自動停止</b></div>
                <div className="notice-box"><ShieldCheck size={17} /><span>1分間隔で監視し、CPU 0.25 vCPUまたはメモリ256 MBを超えた場合にMAKUMAKUBOTminiからDM通知します。12時間以内に回復しなければ自動停止します。</span></div>
              </section>
              <section className="panel"><div className="panel-title"><div><h2>共用構成</h2><p>Railwayリソースの配置</p></div><Server size={19} /></div>
                <div className="setting-item"><div><strong>Project</strong><small>全利用者で共用</small></div><b>1</b></div>
                <div className="setting-item"><div><strong>Environment</strong><small>Productionを共用</small></div><b>1</b></div>
                <div className="setting-item"><div><strong>サービス上限</strong><small>Web 2 / Bot 2</small></div><b>4 / user</b></div>
              </section>
            </div>
          )}
          <footer className="footer"><span>RailWayMK Server <b>v0.2.0</b></span><span>Monochrome hosting control panel</span></footer>
        </div>
      </main>
      {notice && <div className="toast">{notice}</div>}
    </div>
  );
}

function GitHubIntegration({ notify }: { notify: (message: string) => void }) {
  const [connected, setConnected] = useState(false);
  const [login, setLogin] = useState<string | null>(null);
  const [repositories, setRepositories] = useState<{ fullName: string; defaultBranch: string; private: boolean; htmlUrl: string }[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<{ fullName: string; defaultBranch: string } | null>(null);
  const [branch, setBranch] = useState("");
  const [currentPath, setCurrentPath] = useState("");
  const [entries, setEntries] = useState<{ name: string; path: string; type: "dir" | "file"; size: number }[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ name: string; path: string; size: number; content: string; htmlUrl: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const statusResponse = await fetch("/api/github/status");
      const status = await statusResponse.json();
      if (!statusResponse.ok) throw new Error(status.error || "GitHub接続状態を取得できませんでした。");
      setConnected(Boolean(status.connected));
      setLogin(status.githubLogin || null);
      if (status.connected) {
        const repoResponse = await fetch("/api/github/repos");
        const data = await repoResponse.json();
        if (!repoResponse.ok) throw new Error(data.error || "リポジトリ一覧を取得できませんでした。");
        setRepositories(data.repositories || []);
      } else {
        setRepositories([]);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "GitHub接続状態を取得できませんでした。");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function openRepository(repo: { fullName: string; defaultBranch: string }) {
    setSelectedRepo(repo);
    setBranch(repo.defaultBranch);
    setCurrentPath("");
    setSelectedFile(null);
    await loadDirectory(repo.fullName, "", repo.defaultBranch);
  }

  async function loadDirectory(repo = selectedRepo?.fullName, path = currentPath, ref = branch) {
    if (!repo) return;
    setBrowsing(true);
    setSelectedFile(null);
    try {
      const params = new URLSearchParams({ repo, path, ref });
      const response = await fetch("/api/github/tree?" + params.toString());
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "フォルダを読み込めませんでした。");
      setEntries(data.entries || []);
      setCurrentPath(path);
    } catch (error) {
      notify(error instanceof Error ? error.message : "フォルダを読み込めませんでした。");
    } finally {
      setBrowsing(false);
    }
  }

  async function openFile(entry: { name: string; path: string }) {
    if (!selectedRepo) return;
    setBrowsing(true);
    setSelectedFile(null);
    try {
      const params = new URLSearchParams({ repo: selectedRepo.fullName, path: entry.path, ref: branch });
      const response = await fetch("/api/github/file?" + params.toString());
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "ファイルを読み込めませんでした。");
      setSelectedFile(data);
    } catch (error) {
      notify(error instanceof Error ? error.message : "ファイルを読み込めませんでした。");
    } finally {
      setBrowsing(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("GitHub連携を解除しますか？")) return;
    setBusy(true);
    try {
      const response = await fetch("/api/github/connection", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "GitHub連携を解除できませんでした。");
      setConnected(false);
      setLogin(null);
      setRepositories([]);
      setSelectedRepo(null);
      setEntries([]);
      setSelectedFile(null);
      notify("GitHub連携を解除しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "GitHub連携を解除できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  function parentDirectory() {
    const parent = currentPath.split("/").slice(0, -1).join("/");
    void loadDirectory(selectedRepo?.fullName, parent, branch);
  }

  return <section className="panel github-page">
    <div className="panel-title"><div><h2>GitHubアカウント</h2><p>接続済みリポジトリのファイルをブラウザで閲覧します。</p></div><GitBranch size={20} /></div>
    {loading ? <div className="github-loading"><span className="loading-spinner" /> 接続状態を確認しています...</div> : connected ? <>
      <div className="github-connected"><span className="github-state-dot" /><div><strong>接続済み: {login || "GitHubアカウント"}</strong><small>GitHub OAuth認証が完了しています。</small></div><button className="secondary-button" disabled={busy} onClick={() => void disconnect()}>連携解除</button></div>
      <div className="github-repo-heading"><h3>アクセス可能なリポジトリ</h3><button className="secondary-button" onClick={() => void load()}>一覧を更新</button></div>
      <div className="tools-list">{repositories.map(repo => <div className="tools-list-row" key={repo.fullName}><div><strong>{repo.fullName}</strong><small>{repo.private ? "Private" : "Public"} · default branch: {repo.defaultBranch}</small></div><div className="github-repo-actions"><a href={repo.htmlUrl} target="_blank" rel="noreferrer" className="text-button">GitHubで開く <ArrowUpRight size={14} /></a><button className="secondary-button" onClick={() => void openRepository(repo)}>ファイルを閲覧</button></div></div>)}{repositories.length === 0 && <p className="tools-muted github-empty">アクセス可能なリポジトリがありません。</p>}</div>
      {selectedRepo && <section className="github-browser">
        <div className="github-browser-head"><div><h3>{selectedRepo.fullName}</h3><p>ブランチとフォルダを選択してファイルを開けます。</p></div><button className="secondary-button" onClick={() => { setSelectedRepo(null); setEntries([]); setSelectedFile(null); }}>閉じる</button></div>
        <div className="github-browser-controls"><label>ブランチ<input value={branch} onChange={event => setBranch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") void loadDirectory(selectedRepo.fullName, "", branch); }} /></label><button className="secondary-button" disabled={browsing || !branch.trim()} onClick={() => void loadDirectory(selectedRepo.fullName, "", branch)}>ブランチを読み込む</button></div>
        <div className="github-pathbar"><span>{selectedRepo.fullName}/{currentPath}</span><button className="secondary-button" disabled={!currentPath || browsing} onClick={parentDirectory}>上のフォルダへ</button><button className="secondary-button" disabled={browsing} onClick={() => void loadDirectory()}>更新</button></div>
        {browsing ? <div className="github-loading"><span className="loading-spinner" /> GitHubから読み込んでいます...</div> : <div className="github-browser-layout">
          <div className="github-file-list">{entries.map(entry => <button key={entry.path} className={"github-file-row" + (selectedFile?.path === entry.path ? " active" : "")} onClick={() => entry.type === "dir" ? void loadDirectory(selectedRepo.fullName, entry.path, branch) : void openFile(entry)}>
            {entry.type === "dir" ? <Folder size={16} /> : <FileText size={16} />}<span>{entry.name}</span><small>{entry.type === "dir" ? "フォルダ" : formatBytes(entry.size)}</small>
          </button>)}{entries.length === 0 && <p className="tools-muted github-empty">このフォルダは空です。</p>}</div>
          <div className="github-file-preview">{selectedFile ? <><div className="github-file-preview-head"><div><strong>{selectedFile.name}</strong><small>{selectedFile.path} · {formatBytes(selectedFile.size)}</small></div><a href={selectedFile.htmlUrl} target="_blank" rel="noreferrer" className="text-button">GitHubで開く <ArrowUpRight size={14} /></a></div><pre>{selectedFile.content}</pre></> : <div className="github-preview-empty"><FileText size={25} /><span>一覧からテキストファイルを選択してください。</span></div>}</div>
        </div>}
      </section>}
    </> : <div className="github-not-connected"><GitBranch size={30} /><strong>GitHubアカウントは未接続です</strong><span>先にアカウントを接続すると、リポジトリのファイルを閲覧できます。</span><a className="primary-button" href="/auth/github/login"><GitBranch size={15} /> GitHubアカウントを接続</a></div>}
    <div className="notice-box"><ShieldCheck size={17} /><span>GitHub OAuthで許可されたリポジトリのみ閲覧できます。読み込みはサーバー経由で行い、アクセストークンはブラウザへ送信しません。ファイル表示は1 MB以下のテキストファイルに対応しています。</span></div>
  </section>;
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function Metric({ icon: Icon, label, value, sub }: { icon: typeof Cpu; label: string; value: string; sub: string }) {
  return <div className="metric-card"><div><span>{label}</span><Icon size={16} /></div><strong>{value}</strong><small>{sub}</small></div>;
}

function StatCard({ label, value, suffix, icon: Icon, detail }: { label: string; value: string; suffix: string; icon: typeof Cpu; detail: string }) {
  return <section className="stat-card"><div className="stat-top"><span>{label}</span><Icon size={17} /></div><div className="stat-value">{value}<small>{suffix}</small></div><p>{detail}</p></section>;
}

function ServiceTable({ services, onSelect }: { services: Service[]; onSelect: (id: string) => void }) {
  return <div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>サービス</th><th>ステータス</th><th>CPU</th><th>メモリ</th><th>作成日時</th><th /></tr></thead><tbody>{services.map((service) => (
    <tr key={service.id} role="button" aria-label={`${service.name} の詳細を開く`} onClick={() => onSelect(service.id)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(service.id); } }}>
      <td><div className="service-name"><span className="service-icon">{service.type === "Website" ? <Globe2 size={17} /> : <Bot size={17} />}</span><div><strong>{service.name}</strong><small>{service.runtime} · {service.type}</small></div></div></td>
      <td><Status status={service.status} /></td><td className="numeric">{service.cpu === null ? "—" : service.cpu + "%"}</td><td className="numeric">{service.memory === null ? "—" : service.memory + " MB"}</td><td className="muted-cell">{service.updated}</td><td><span className="row-action"><ArrowUpRight size={16} /></span></td>
    </tr>
  ))}</tbody></table></div></div>;
}
