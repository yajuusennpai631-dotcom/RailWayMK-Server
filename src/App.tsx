import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import ServiceTools from "./ServiceTools";
import AdminPanel from "./AdminPanel";
import {
  Activity, ArrowUpRight, Bot, Cpu, Globe2, HardDrive, LayoutDashboard,
  Menu, Plus, Search, Server, Settings, ShieldCheck, TerminalSquare, UploadCloud, X, Users,
} from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings" | "admin";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot";
  runtime: string;
  status: ServiceStatus;
  memory: number | null;
  cpu: number | null;
  updated: string;
};
type Quota = { website: number; bot: number; websiteLimit: number; botLimit: number; totalLimit: number };

const emptyQuota: Quota = { website: 0, bot: 0, websiteLimit: 2, botLimit: 2, totalLimit: 4 };
const navigation: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "概要", icon: LayoutDashboard },
  { id: "projects", label: "サービス", icon: Server },
  { id: "create", label: "新規作成", icon: Plus },
  { id: "logs", label: "ログ", icon: TerminalSquare },
  { id: "settings", label: "設定", icon: Settings },
  { id: "admin", label: "運営者管理", icon: Users },
];

function Status({ status }: { status: ServiceStatus }) {
  return <span className={`status status-${status.toLowerCase().replace(/ /g, "-")}`}><span />{status}</span>;
}

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [services, setServices] = useState<Service[]>([]);
  const [quota, setQuota] = useState<Quota>(emptyQuota);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"Website" | "Discord Bot">("Website");
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notice, setNotice] = useState("");

  function notify(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  }

  async function loadServices() {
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
    }
  }

  useEffect(() => {
    void loadServices();
  }, []);

  const filtered = useMemo(
    () => services.filter((service) => service.name.toLowerCase().includes(query.toLowerCase())),
    [services, query],
  );
  const activeService = services.find((service) => service.id === selected);
  const online = services.filter((service) => service.status === "Online").length;
  const pageTitle = activeService?.name ?? ({
    overview: "概要", projects: "サービス", create: "新規作成", logs: "ログ", settings: "設定", admin: "運営者管理",
  } satisfies Record<Page, string>)[page];

  function go(next: Page) {
    setPage(next);
    setSelected(null);
    setMobileOpen(false);
  }

  async function deleteService(service: Service) {
    if (!window.confirm(`「${service.name}」を削除しますか？Railway上のサービスとデプロイも削除されます。`)) return;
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
      setNewName("");
      await loadServices();
      setPage("projects");
      notify("共有Railwayプロジェクトに空のサービスを作成しました。ソース接続とデプロイはまだ未実装です。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "サービスを作成できませんでした。");
    } finally {
      setCreating(false);
    }
  }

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
          <div className="workspace-avatar">R</div>
          <div className="workspace-copy"><strong>Shared Project</strong><small>Production · 1 project</small></div>
        </div>
        <div className="nav-section">
          <p>WORKSPACE</p>
          {navigation.slice(0, 3).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={`nav-item ${page === item.id && !activeService ? "active" : ""}`} onClick={() => go(item.id)}>
              <Icon size={17} /><span>{item.label}</span>{item.id === "projects" && <span className="nav-count">{services.length}</span>}
            </button>;
          })}
        </div>
        <div className="nav-section">
          <p>MANAGEMENT</p>
          {navigation.slice(3).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={`nav-item ${page === item.id ? "active" : ""}`} onClick={() => go(item.id)}><Icon size={17} /><span>{item.label}</span></button>;
          })}
        </div>
        <div className="sidebar-bottom">
          <div className="user-profile"><div className="user-avatar">DC</div><div><strong>Discord Account</strong><small>Authorized user</small></div></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="icon-button menu-toggle" onClick={() => setMobileOpen(true)} aria-label="メニュー"><Menu size={19} /></button>
            <span>Shared Project</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong>
          </div>
          <div className="top-actions"><span className="demo-pill"><span /> SHARED PROJECT</span></div>
        </header>

        <div className="content">
          <div className="page-heading">
            <div><div className="eyebrow">HOSTING CONTROL</div><h1>{pageTitle}</h1><p>1つのRailwayプロジェクトを利用者ごとに分離して共有します。</p></div>
            <button className="primary-button" onClick={() => go("create")}><Plus size={16} /> 新規サービス</button>
          </div>

          {activeService ? (
            <section className="panel service-detail">
              <div className="detail-head"><div><div className="eyebrow">SERVICE DETAIL</div><h2>{activeService.name}</h2><p>{activeService.runtime} · {activeService.type}</p></div><Status status={activeService.status} /></div>
              <div className="detail-grid">
                <Metric icon={Cpu} label="CPU使用率" value={activeService.cpu === null ? "—" : `${activeService.cpu}%`} sub="上限目標 0.25 vCPU" />
                <Metric icon={Activity} label="メモリ使用量" value={activeService.memory === null ? "—" : `${activeService.memory} MB`} sub="上限目標 256 MB" />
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
                <StatCard label="登録サービス" value={String(services.length)} suffix={`/ ${quota.totalLimit}`} icon={Server} detail="あなたが所有するサービス" />
                <StatCard label="稼働中サービス" value={String(online)} suffix={`/ ${services.length}`} icon={Activity} detail="Railway状態取得は未接続" />
                <StatCard label="メモリ使用量" value="—" suffix="" icon={HardDrive} detail="実測メトリクス未取得" />
                <StatCard label="CPU使用率" value="—" suffix="" icon={Cpu} detail="実測メトリクス未取得" />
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
                <div className="upload-placeholder"><UploadCloud size={25} /><strong>プロジェクトファイル</strong><span>ZIPアップロード・デプロイは未実装です。</span><small>作成時点では空のRailwayサービスを登録します。</small></div>
                <div className="form-footer"><span>Projectは増やさず、Serviceだけを追加します。</span><button className="primary-button" type="submit" disabled={creating || services.length >= quota.totalLimit}><Plus size={16} /> {creating ? "作成中..." : "サービスを作成"}</button></div>
              </form>
            </section>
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

function Metric({ icon: Icon, label, value, sub }: { icon: typeof Cpu; label: string; value: string; sub: string }) {
  return <div className="metric-card"><div><span>{label}</span><Icon size={16} /></div><strong>{value}</strong><small>{sub}</small></div>;
}

function StatCard({ label, value, suffix, icon: Icon, detail }: { label: string; value: string; suffix: string; icon: typeof Cpu; detail: string }) {
  return <section className="stat-card"><div className="stat-top"><span>{label}</span><Icon size={17} /></div><div className="stat-value">{value}<small>{suffix}</small></div><p>{detail}</p></section>;
}

function ServiceTable({ services, onSelect }: { services: Service[]; onSelect: (id: string) => void }) {
  return <div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>サービス</th><th>ステータス</th><th>CPU</th><th>メモリ</th><th>作成日時</th><th /></tr></thead><tbody>{services.map((service) => (
    <tr key={service.id} onClick={() => onSelect(service.id)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") onSelect(service.id); }}>
      <td><div className="service-name"><span className="service-icon">{service.type === "Website" ? <Globe2 size={17} /> : <Bot size={17} />}</span><div><strong>{service.name}</strong><small>{service.runtime} · {service.type}</small></div></div></td>
      <td><Status status={service.status} /></td><td className="numeric">{service.cpu === null ? "—" : `${service.cpu}%`}</td><td className="numeric">{service.memory === null ? "—" : `${service.memory} MB`}</td><td className="muted-cell">{service.updated}</td><td><span className="row-action"><ArrowUpRight size={16} /></span></td>
    </tr>
  ))}</tbody></table></div></div>;
}
