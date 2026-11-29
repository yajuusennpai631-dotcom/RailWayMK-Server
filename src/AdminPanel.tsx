import { useEffect, useState } from "react";
import { RefreshCw, ShieldCheck, Trash2, Users, Server, History } from "lucide-react";

type AdminData = {
  users: string[];
  services: { id: string; name: string; type: string; ownerId: string; createdAt: string }[];
  audit: { at: string; userId: string; serviceId: string | null; action: string; details?: Record<string, string> }[];
  resourceUsage?: { ownerId: string; serviceCount: number; measuredCpuServices: number; measuredMemoryServices: number; cpuCores: number | null; memoryMB: number | null }[];
  resourceUsageSampledServices?: number;
  resourceUsageTotalServices?: number;
};

export default function AdminPanel({ notify }: { notify: (message: string) => void }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [discordId, setDiscordId] = useState("");
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/overview");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "管理情報を取得できません。");
      setData(result);
    } catch (error) {
      notify(error instanceof Error ? error.message : "管理情報を取得できません。");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function changeAccess(method: "POST" | "DELETE", id: string) {
    try {
      const response = await fetch("/api/admin/overview", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discordId: id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "アクセス権を変更できません。");
      setDiscordId("");
      notify(method === "POST" ? "利用者を追加しました。" : "利用許可を解除しました。");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "アクセス権を変更できません。");
    }
  }


  async function serviceAction(id: string, action: "stop" | "restart" | "delete") {
    const message = action === "delete" ? "サービスとデプロイを完全に削除しますか？" : action === "stop" ? "このサービスを強制停止しますか？" : "このサービスを再起動しますか？";
    if (!window.confirm(message)) return;
    try {
      const response = await fetch("/api/admin/services/" + id + "/" + action, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "管理操作に失敗しました。");
      notify(action === "delete" ? "サービスを削除しました。" : action === "stop" ? "サービスを停止しました。" : "サービスを再起動しました。");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "管理操作に失敗しました。");
    }
  }

  if (!data) return <section className="panel admin-panel"><h2>運営者向け管理</h2><p>{loading ? "読み込み中..." : "管理者権限がないか、管理情報を取得できませんでした。"}</p></section>;

  return <div className="admin-layout">
    <section className="panel admin-panel">
      <div className="panel-title"><div><h2>利用者管理</h2><p>Discord ID allowlist</p></div><Users size={19} /></div>
      <form className="tools-form" onSubmit={event => { event.preventDefault(); if (/^\d{17,20}$/.test(discordId)) void changeAccess("POST", discordId); }}>
        <label>DiscordユーザーID<input required value={discordId} onChange={event => setDiscordId(event.target.value)} inputMode="numeric" placeholder="17〜20桁のID" /></label>
        <button className="primary-button" disabled={!/^\d{17,20}$/.test(discordId)}>利用者を追加</button>
      </form>
      <div className="tools-list">{data.users.map(id => <div className="tools-list-row" key={id}><strong>{id}</strong><button className="icon-button" aria-label={id + "の利用許可を解除"} onClick={() => { if (window.confirm(id + " の利用許可を解除しますか？")) void changeAccess("DELETE", id); }}><Trash2 size={15} /></button></div>)}</div>
    </section>
    <section className="panel admin-panel">
      <div className="panel-title"><div><h2>全サービス</h2><p>登録済みサービスの所有者一覧</p></div><Server size={19} /></div>
      <div className="tools-list">{data.services.map(service => <div className="tools-list-row" key={service.id}><div><strong>{service.name}</strong><small>{service.type} · owner {service.ownerId}</small><div className="tools-actions"><button className="secondary-button" onClick={() => void serviceAction(service.id, "stop")}>停止</button><button className="secondary-button" onClick={() => void serviceAction(service.id, "restart")}>再起動</button><button className="secondary-button" onClick={() => void serviceAction(service.id, "delete")}>削除</button></div></div><code>{service.id.slice(0, 8)}</code></div>)}{data.services.length === 0 && <p className="tools-muted">サービスはありません。</p>}</div>
    </section>
    <section className="panel admin-panel">
      <div className="panel-title"><div><h2>利用者別リソース使用量</h2><p>Railwayの最新メトリクス合計・取得できたサービスのみ集計</p></div><Server size={19} /></div>
      <div className="tools-list">{(data.resourceUsage || []).map(item => <div className="tools-list-row" key={item.ownerId}><div><strong>{item.ownerId}</strong><small>{item.serviceCount}サービス · CPU取得 {item.measuredCpuServices}件 · メモリ取得 {item.measuredMemoryServices}件</small><small>CPU合計: {item.cpuCores === null ? "未取得" : item.cpuCores.toFixed(3) + " vCPU"} · メモリ合計: {item.memoryMB === null ? "未取得" : item.memoryMB.toFixed(1) + " MB"}</small></div></div>)}{(data.resourceUsage || []).length === 0 && <p className="tools-muted">集計対象サービスはありません。</p>}</div>
      {(data.resourceUsageSampledServices ?? 0) < (data.resourceUsageTotalServices ?? 0) && <p className="tools-note">サービス数が多いため、先頭100件のみ集計しています。</p>}
    </section>
    <section className="panel admin-panel">
      <div className="panel-title"><div><h2>操作履歴</h2><p>直近100件</p></div><History size={19} /></div>
      <div className="tools-list">{data.audit.map((entry, index) => <div className="tools-list-row" key={index}><div><strong>{entry.action}</strong><small>{entry.at} · user {entry.userId}</small></div><code>{entry.serviceId ? entry.serviceId.slice(0, 8) : "ACCESS"}</code></div>)}{data.audit.length === 0 && <p className="tools-muted">履歴はありません。</p>}</div>
    </section>
    <div className="admin-refresh"><span><ShieldCheck size={15} /> 管理者権限で表示中</span><button className="secondary-button" onClick={() => void load()}><RefreshCw size={14} /> 更新</button></div>
  </div>;
}
