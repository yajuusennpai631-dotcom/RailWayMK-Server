imp\n  useEffect(() => {\n    fetch("/api/services").then(async (response) => {\n      if (!response.ok) throw new Error("サービス一覧を取得できませんでした。");\n      return response.json();\n    }).then((data) => {\n      setServices(data.services.map((service: { id: string; name: string; type: "Website" | "Discord Bot"; status: ServiceStatus; cpu: number | null; memory: number | null; createdAt: string }) => ({\n        ...service, runtime: "Railway", updated: new Date(service.createdAt).toLocaleString("ja-JP"),\n      })));\n      setQuota(data.quota);\n    }).catch((error: Error) => notify(error.message));\n  }, []);\nort { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, Cpu, Database, FileText, Globe2, HardDrive, LayoutDashboard, LifeBuoy,
  Menu, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings, ShieldCheck,
  TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot" | "API";
  runtime: string;
  status: ServiceStatus;
  memory: number;
  cpu: number;
  updated: string;
};

const initialServices: Service[] = [];  function toggleService() {\n    notify("起動・停止操作は次の実装段階で接続します。");\n  }}, []);\nort { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, Cpu, Database, FileText, Globe2, HardDrive, LayoutDashboard, LifeBuoy,
  Menu, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings, ShieldCheck,
  TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot" | "API";
  runtime: string;
  status: ServiceStatus;
  memory: number;
  cpu: number;
  updated: string;
};

const initialServices: Service[] = [];  async function createService(event: FormEvent<HTMLFormElement>) {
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
      setServices((current) => [...current, {
        id: data.service.id, name: data.service.name, type: data.service.type,
        runtime: "Railway", status: data.service.status, memory: null, cpu: null,
        updated: new Date(data.service.createdAt).toLocaleString("ja-JP"),
      }]);
      setQuota(data.quota);
      setNewName("");
      setPage("projects");
      notify("共有Railwayプロジェクトにサービスを作成しました。");
    } catch (error) {
      notify(error instanceof Error ? error.message : "サービスを作成できませんでした。");
    } finally {
      setCreating(false);
    }
  }}, []);\nort { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, Cpu, Database, FileText, Globe2, HardDrive, LayoutDashboard, LifeBuoy,
  Menu, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings, ShieldCheck,
  TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot" | "API";
  runtime: string;
  status: ServiceStatus;
  memory: number;
  cpu: number;
  updated: string;
};

const initialServices: Service[] = [];  function toggleService() {\n    notify("起動・停止操作は次の実装段階で接続します。");\n  }}, []);\nort { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowUpRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, Cpu, Database, FileText, Globe2, HardDrive, LayoutDashboard, LifeBuoy,
  Menu, MoreHorizontal, Plus, RefreshCw, Search, Server, Settings, ShieldCheck,
  TerminalSquare, UploadCloud, X, Zap
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Page = "overview" | "projects" | "create" | "logs" | "settings";
type ServiceStatus = "Online" | "Stopped" | "Warning" | "Unknown" | "Not deployed";
type Service = {
  id: string;
  name: string;
  type: "Website" | "Discord Bot" | "API";
  runtime: string;
  status: ServiceStatus;
  memory: number;
  cpu: number;
  updated: string;
};

const initialServices: Service[] = [];
