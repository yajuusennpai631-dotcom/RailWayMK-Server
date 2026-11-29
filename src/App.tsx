import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, Cpu, Database, FileText, Globe2, HardDrive, LayoutDashboard, LifeBuoy,
  Menu, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings, ShieldCheck,
  TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings";
type ServiceStatus = "Online" | "Stopped" | "Warning";
type Service = {
  id: number;
  name: string;
  type: "Website" | "Discord Bot" | "API";
  runtime: string;
  status: ServiceStatus;
  memory: number;
  cpu: number;
  updated: string;
};

const initialServices: Service[] = [
  { id: 1, name: "MAKU Website", type: "Website", runtime: "Next.js", status: "Online", memory: 118, cpu: 18, updated: "2分前" },
  { id: 2, name: "Community Bot", type: "Discord Bot", runtime: "Python 3.12", status: "Online", memory: 186, cpu: 32, updated: "5分前" },
  { id: 3, name: "API Gateway", type: "API", runtime: "Node.js 20", status: "Warning", memory: 241, cpu: 76, updated: "8分前" },
  { id: 4, name: "Test Bot", type: "Discord Bot", runtime: "Node.js 20", status: "Stopped", memory: 0, cpu: 0, updated: "1時間前" },
];

const navigation: { id: Page; label: string; icon: LucideIcon; section: string }[] = [
  { id: "overview", label: "概要", icon: LayoutDashboard, section: "WORKSPACE" },
  { id: "projects", label: "サービス", icon: Server, section: "WORKSPACE" },
  { id: "create", label: "新規作成", icon: Plus, section: "WORKSPACE" },
  { id: "logs", label: "ログ", icon: TerminalSquare, section: "MANAGEMENT" },
  { id: "settings", label: "設定", icon: Settings, section: "MANAGEMENT" },
];

function Status({ status }: { status: ServiceStatus }) {
  return <span className={`status status-${status.toLowerCase()}`}><span />{status}</span>;
}

function App() {
  const [page, setPage] = useState<Page>("overview");
  const [services, setServices] = useState(initialServices);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"Website" | "Discord Bot">("Website");
  const [newRuntime, setNewRuntime] = useState("Node.js 20");

  const filtered = useMemo(
    () => services.filter((service) => service.name.toLowerCase().includes(query.toLowerCase())),
    [services, query],
  );
  const online = services.filter((service) => service.status === "Online").length;
  const memory = services.reduce((sum, service) => sum + service.memory, 0);
  const activeService = services.find((service) => service.id === selected);

  function notify(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  }

  function toggleService(id: number) {
    setServices((current) => current.map((service) => service.id === id
      ? { ...service, status: service.status === "Stopped" ? "Online" : "Stopped", memory: service.status === "Stopped" ? 96 : 0, cpu: service.status === "Stopped" ? 12 : 0 }
      : service));
    notify("表示用データを更新しました。Railwayへの操作はまだ接続されていません。");
  }

  function createService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newName.trim()) return;
    setServices((current) => [...current, {
      id: Math.max(0, ...current.map((service) => service.id)) + 1,
      name: newName.trim(), type: newType, runtime: newRuntime, status: "Stopped",
      memory: 0, cpu: 0, updated: "たった今",
    }]);
    setNewName("");
    setPage("projects");
    notify("デモサービスを追加しました。実際のデプロイは未接続です。");
  }

  function go(next: Page) {
    setPage(next);
    setSelected(null);
    setMobileOpen(false);
  }

  const pageTitle = activeService ? activeService.name : ({
    overview: "概要", projects: "サービス", create: "新規作成", logs: "ログ", settings: "設定",
  } satisfies Record<Page, string>)[page];

  return (
    <div className="app-shell">
      {mobileOpen && <button className="mobile-scrim" aria-label="メニューを閉じる" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><span>R</span></div>
          <div><strong>RailWayMK</strong><small>HOSTING CONTROL</small></div>
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="閉じる"><X size={18} /></button>
        </div>
        <div className="workspace-switch">
          <div className="workspace-avatar">M</div>
          <div className="workspace-copy"><strong>My Workspace</strong><small>Free plan</small></div>
          <ChevronDown size={15} />
        </div>
        {(["WORKSPACE", "MANAGEMENT"] as const).map((section) => (
          <div className="nav-section" key={section}>
            <p>{section}</p>
            {navigation.filter((item) => item.section === section).map((item) => {
              const Icon = item.icon;
              return <button key={item.id} className={`nav-item ${page === item.id && !activeService ? "active" : ""}`} onClick={() => go(item.id)}>
                <Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>
                {item.id === "projects" && <span className="nav-count">{services.length}</span>}
              </button>;
            })}
          </div>
        ))}
        <div className="sidebar-bottom">
          <div className="help-card"><CircleHelp size={17} /><div><strong>ヘルプが必要ですか？</strong><small>ドキュメントを見る</small></div><ArrowUpRight size={14} /></div>
          <div className="user-profile"><div className="user-avatar">MK</div><div><strong>Workspace Owner</strong><small>管理者</small></div><MoreHorizontal size={18} /></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="icon-button menu-toggle" onClick={() => setMobileOpen(true)} aria-label="メニュー"><Menu size={19} /></button>
            <span>Workspace</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong>
          </div>
          <div className="top-actions">
            <span className="demo-pill"><span /> DEMO DATA</span>
            <button className="icon-button" aria-label="ヘルプ" onClick={() => notify("ヘルプページは準備中です。")}><LifeBuoy size={18} /></button>
            <div className="top-avatar">MK</div>
          </div>
        </header>

        <div className="content">
          <div className="page-heading">
            <div><div className="eyebrow">HOSTING OVERVIEW</div><h1>{pageTitle}</h1><p>{activeService ? "サービスの状態とリソースを確認します。" : "ホスティング環境の状態を確認できます。"}</p></div>
            <button className="primary-button" onClick={() => go("create")}><Plus size={16} /> 新規サービス</button>
          </div>

          {activeService ? (
            <section className="panel service-detail">
              <div className="detail-head"><div><div className="eyebrow">SERVICE DETAIL</div><h2>{activeService.name}</h2><p>{activeService.runtime} · {activeService.type}</p></div><Status status={activeService.status} /></div>
              <div className="detail-grid">
                <Metric icon={Cpu} label="CPU使用率" value={`${activeService.cpu}%`} sub="上限 0.25 vCPU" />
                <Metric icon={Activity} label="メモリ使用量" value={`${activeService.memory} MB`} sub="上限 256 MB" />
                <Metric icon={Clock3} label="最終更新" value={activeService.updated} sub="デモデータ" />
              </div>
              <div className="panel-section"><h3>操作</h3><div className="button-row"><button className="secondary-button" onClick={() => toggleService(activeService.id)}><RefreshCw size={15} />{activeService.status === "Stopped" ? "起動" : "停止"}</button><button className="secondary-button" onClick={() => notify("再起動操作はRailway API接続後に利用できます。")}><Zap size={15} />再起動</button><button className="secondary-button" onClick={() => go("logs")}><FileText size={15} />ログを表示</button></div></div>
              <div className="notice-box"><ShieldCheck size={17} /><span>リソース監視の標準上限：メモリ 256 MB / CPU 0.25 vCPU。超過時は警告後に自動停止する設計です。現在は監視処理未接続です。</span></div>
              <button className="text-button" onClick={() => setSelected(null)}>← サービス一覧に戻る</button>
            </section>
          ) : page === "overview" ? (
            <>
              <div className="stats-grid">
                <StatCard label="稼働中サービス" value={String(online)} suffix={`/ ${services.length}`} icon={Activity} detail="現在の稼働状態" />
                <StatCard label="メモリ使用量" value={String(memory)} suffix="MB" icon={HardDrive} detail="全サービス合計 · デモ値" />
                <StatCard label="CPU使用率" value="42" suffix="%" icon={Cpu} detail="全サービスの参考値" />
                <StatCard label="デプロイ回数" value="—" suffix="" icon={UploadCloud} detail="Railway接続後に表示" />
              </div>
              <div className="section-heading"><div><h2>サービス状況</h2><p>登録されているホスティングサービス</p></div><button className="text-button" onClick={() => go("projects")}>すべて表示 <ArrowUpRight size={14} /></button></div>
              <ServiceTable services={services.slice(0, 4)} onSelect={setSelected} />
              <div className="bottom-grid">
                <section className="panel">
                  <div className="panel-title"><div><h3>リソースポリシー</h3><p>標準サービス上限</p></div><ShieldCheck size={18} /></div>
                  <div className="policy-row"><span>メモリ</span><strong>256 MB</strong></div>
                  <div className="policy-row"><span>CPU</span><strong>0.25 vCPU</strong></div>
                  <div className="policy-row"><span>超過時</span><strong>警告 → 自動停止</strong></div>
                </section>
                <section className="panel">
                  <div className="panel-title"><div><h3>最近のアクティビティ</h3><p>操作履歴</p></div><Clock3 size={18} /></div>
                  <div className="activity-row"><span className="activity-dot" /><div><strong>ダッシュボードを表示</strong><small>現在のセッション · デモ</small></div></div>
                  <div className="activity-row"><span className="activity-dot muted" /><div><strong>Railway接続待ち</strong><small>API連携は未設定</small></div></div>
                </section>
              </div>
            </>
          ) : page === "projects" ? (
            <>
              <div className="toolbar"><div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="サービスを検索..." /></div><span className="result-count">{filtered.length} services</span></div>
              <ServiceTable services={filtered} onSelect={setSelected} />
              {filtered.length === 0 && <div className="empty-state"><Server size={28} /><strong>サービスが見つかりません</strong><span>検索条件を変更してください。</span></div>}
            </>
          ) : page === "create" ? (
            <section className="panel create-panel">
              <div className="panel-title"><div><h2>新しいサービスを作成</h2><p>WebサイトまたはDiscord Botを登録します。</p></div><UploadCloud size={20} /></div>
              <form onSubmit={createService}>
                <label>サービス名<input required maxLength={48} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="例：My Discord Bot" /></label>
                <label>サービスの種類<select value={newType} onChange={(event) => setNewType(event.target.value as "Website" | "Discord Bot")}><option value="Website">Webサイト / Webアプリ</option><option value="Discord Bot">Discord Bot</option></select></label>
                <label>ランタイム<select value={newRuntime} onChange={(event) => setNewRuntime(event.target.value)}><option>Node.js 20</option><option>Python 3.12</option><option>Dockerfile</option></select></label>
                <div className="upload-placeholder"><UploadCloud size={25} /><strong>プロジェクトファイル</strong><span>ZIPアップロード機能は次の開発段階で実装します。</span><small>現在はサービス登録の画面プレビューです。</small></div>
                <div className="form-footer"><span>登録されるサービスはデモデータです。</span><button className="primary-button" type="submit"><Plus size={16} /> サービスを追加</button></div>
              </form>
            </section>
          ) : page === "logs" ? (
            <section className="panel logs-panel">
              <div className="panel-title"><div><h2>イベントログ</h2><p>サービスのイベントと操作記録</p></div><button className="secondary-button compact" onClick={() => notify("ログを更新しました。")}><RefreshCw size={14} />更新</button></div>
              <div className="log-line"><span>21:42:08</span><b className="log-info">INFO</b><p>Dashboard session initialized</p></div>
              <div className="log-line"><span>21:41:52</span><b className="log-warn">WARN</b><p>API Gateway memory usage is near the configured limit (demo)</p></div>
              <div className="log-line"><span>21:38:20</span><b className="log-info">INFO</b><p>Service list loaded from local demo data</p></div>
              <div className="log-empty">実際のビルドログ・実行ログはRailway API接続後に表示されます。</div>
            </section>
          ) : (
            <div className="settings-layout">
              <section className="panel">
                <div className="panel-title"><div><h2>リソース制限</h2><p>全サービスに適用する標準ポリシー</p></div><ShieldCheck size={19} /></div>
                <div className="setting-item"><div><strong>メモリ上限</strong><small>サービスごとの最大メモリ</small></div><b>256 MB</b></div>
                <div className="setting-item"><div><strong>CPU上限</strong><small>サービスごとのCPU割り当て目標</small></div><b>0.25 vCPU</b></div>
                <div className="setting-item"><div><strong>超過時の対応</strong><small>警告後、猶予時間を設けて自動停止</small></div><b>自動停止</b></div>
                <div className="notice-box"><ShieldCheck size={17} /><span>この画面は方針表示です。実際のリソース制御はRailway側の制限機能と監視ワーカーを接続してから有効になります。</span></div>
              </section>
              <section className="panel">
                <div className="panel-title"><div><h2>接続状態</h2><p>外部サービスとの連携</p></div><Database size={19} /></div>
                <div className="setting-item"><div><strong>Railway API</strong><small>プロジェクト・サービス管理</small></div><span className="connection-off">未接続</span></div>
                <div className="setting-item"><div><strong>Discord OAuth2</strong><small>ユーザー認証</small></div><span className="connection-off">未接続</span></div>
                <div className="setting-item"><div><strong>Database</strong><small>設定・操作履歴の保存</small></div><span className="connection-off">未接続</span></div>
              </section>
            </div>
          )}
          <footer className="footer"><span>RailWayMK Server <b>v0.1.0</b></span><span>Monochrome hosting control panel</span></footer>
        </div>
      </main>
      {notice && <div className="toast"><Check size={16} />{notice}</div>}
    </div>
  );
}

function Metric({ icon: Icon, label, value, sub }: { icon: LucideIcon; label: string; value: string; sub: string }) {
  return <div className="metric-card"><div><span>{label}</span><Icon size={16} /></div><strong>{value}</strong><small>{sub}</small></div>;
}

function StatCard({ label, value, suffix, icon: Icon, detail }: { label: string; value: string; suffix: string; icon: LucideIcon; detail: string }) {
  return <section className="stat-card"><div className="stat-top"><span>{label}</span><Icon size={17} /></div><div className="stat-value">{value}<small>{suffix}</small></div><p>{detail}</p></section>;
}

function ServiceTable({ services, onSelect }: { services: Service[]; onSelect: (id: number) => void }) {
  return <div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>サービス</th><th>ステータス</th><th>CPU</th><th>メモリ</th><th>最終更新</th><th /></tr></thead><tbody>{services.map((service) => (
    <tr key={service.id} onClick={() => onSelect(service.id)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") onSelect(service.id); }}>
      <td><div className="service-name"><span className="service-icon">{service.type === "Website" ? <Globe2 size={17} /> : service.type === "Discord Bot" ? <Bot size={17} /> : <Database size={17} />}</span><div><strong>{service.name}</strong><small>{service.runtime} · {service.type}</small></div></div></td>
      <td><Status status={service.status} /></td><td className="numeric">{service.cpu}%</td><td className="numeric">{service.memory} MB</td><td className="muted-cell">{service.updated}</td><td><button className="row-action" aria-label={service.name + "を開く"}><ArrowUpRight size={16} /></button></td>
    </tr>
  ))}</tbody></table></div></div>;
}

export default App;
