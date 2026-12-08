"use client";

import {
  CheckOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  RightOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import {
  App,
  Button,
  Checkbox,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Popover,
  Segmented,
  Select,
  Table,
  Tag,
  Tooltip,
  type TableProps,
} from "antd";
import dayjs from "dayjs";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type Key } from "react";
import { apiFetch } from "@/lib/client-fetch";
import { dictLabel, dictLabelOf, type DictItem } from "@/lib/dicts";
import { useIsMobile } from "@/lib/use-is-mobile";
import { DictSelect } from "./dict-select";
import { useLocale } from "./providers";
import { StatusTag, statusLabel } from "./status-tag";
import orderStyles from "./customer-orders.module.css";
import resStyles from "./resource-page.module.css";
import styles from "./customer-profile.module.css";

type OrderRow = Record<string, unknown> & {
  id: number;
  canEdit?: number;
  _rowKey?: string;
  isGroupSummary?: boolean;
  isGroupChild?: boolean;
  batchCount?: number;
  paidCount?: number;
  shippedCount?: number;
  arrivedCount?: number;
  invoicedCount?: number;
  children?: OrderRow[];
};

type CurrencySummary = {
  currency: string;
  quantity: number;
  amount: number;
  count: number;
};

type OrderSummary = {
  totalQuantity: number;
  amountByCurrency: CurrencySummary[];
};

type ProductOption = { id: number; label: string; className?: string; status: string };
type UserOption = { id: number; name: string };
type CustomerOption = { id: number; name: string };

type EditableField =
  | "lcTtDate"
  | "actualShipmentDate"
  | "expectedArrivalDate"
  | "contractNo"
  | "invoiceNo"
  | "notes"
  | "pic"
  | "status";

type ActiveEdit = {
  id: number;
  field: EditableField;
};

type ColumnSettingItem = {
  key: string;
  label: string;
  group: "business" | "system";
};

const CURRENCY_OPTIONS = [
  { value: "USD", label: "USD" },
  { value: "CNY", label: "RMB" },
  { value: "KRW", label: "KRW" },
  { value: "HKD", label: "HKD" },
] as const;

const CURRENCY_QUICK_FILTERS = [
  { value: "USD", label: "美金合同" },
  { value: "CNY", label: "人民币合同" },
] as const;

const NATURE_QUICK_FILTERS = [
  { value: "成熟", label: "成熟订单" },
  { value: "开发", label: "开发订单" },
] as const;

const PROGRESS_FILTER_OPTIONS = [
  { value: "unpaid", label: "未付款" },
  { value: "unshipped", label: "未出货(ETD)" },
  { value: "uninvoiced", label: "未开票" },
] as const;

const COLUMN_SETTINGS_STORAGE_KEY = "crm_orders_hidden_cols_v1";
const DEFAULT_HIDDEN_COLUMNS = ["orderNo", "shipmentMonth", "ownerName"];

const TOGGLEABLE_COLUMNS: ColumnSettingItem[] = [
  { key: "productionBase", label: "供应基地", group: "business" },
  { key: "currency", label: "合同性质", group: "business" },
  { key: "orderNature", label: "订单性质", group: "business" },
  { key: "orderDate", label: "合同日期", group: "business" },
  { key: "quantity", label: "数量（吨）", group: "business" },
  { key: "price", label: "单价", group: "business" },
  { key: "amount", label: "金额", group: "business" },
  { key: "destination", label: "港口", group: "business" },
  { key: "tradeTerms", label: "付款条款", group: "business" },
  { key: "paymentMethod", label: "付款方式", group: "business" },
  { key: "lcTtDate", label: "付款日期", group: "business" },
  { key: "actualShipmentDate", label: "ETD", group: "business" },
  { key: "expectedArrivalDate", label: "ETA", group: "business" },
  { key: "contractNo", label: "合同号码", group: "business" },
  { key: "invoiceNo", label: "发票号码", group: "business" },
  { key: "application", label: "应用方向", group: "business" },
  { key: "notes", label: "备注", group: "business" },
  { key: "pic", label: "P.I.C", group: "business" },
  { key: "status", label: "状态", group: "business" },
  { key: "orderNo", label: "订单编号", group: "system" },
  { key: "shipmentMonth", label: "出货月份", group: "system" },
  { key: "ownerName", label: "负责人", group: "system" },
];

// 履约概要按流程顺序汇总，一眼看出整体履约进度
export const STATUS_FLOW = ["planned", "confirmed", "shipped", "arrived"] as const;

function formatCurrency(currency: unknown) {
  const code = String(currency || "").trim().toUpperCase();
  if (!code) return "";
  if (code === "CNY") return "RMB";
  return code;
}

function currencySymbol(currency: unknown) {
  const code = String(currency || "").trim().toUpperCase();
  if (code === "USD") return "$";
  if (code === "CNY") return "¥";
  return "";
}

function formatQuantity(value: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 }).format(Number(value));
}

function formatMoney(value: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(Number(value));
}

function formatMoneyWithCurrency(value: unknown, currency: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  const symbol = currencySymbol(currency);
  const formatted = formatMoney(value);
  if (symbol) return `${symbol}${formatted}`;
  const label = formatCurrency(currency);
  return label ? `${formatted} ${label}` : formatted;
}

function currencyTagColor(currency: unknown) {
  const code = String(currency || "").trim().toUpperCase();
  if (code === "USD") return "blue";
  if (code === "CNY") return "orange";
  return "default";
}

function natureTagColor(nature: unknown) {
  const value = String(nature || "").trim();
  if (value === "成熟") return "green";
  if (value === "开发") return "purple";
  return "default";
}

function baseTagColor(base: unknown) {
  const code = String(base || "").trim().toUpperCase();
  if (code === "TITAN") return "geekblue";
  if (code === "LCC") return "cyan";
  if (code === "H&L") return "volcano";
  return "default";
}

function text(row: OrderRow | null, key: string) {
  const value = row?.[key];
  return value === null || value === undefined || value === "" ? "-" : String(value);
}

function uniqueStrings(rows: OrderRow[], key: string) {
  return [...new Set(rows.map((r) => String(r[key] ?? "").trim()).filter(Boolean))];
}

function roundDecimal(value: number, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** 按合同号码把当前页同合同分批发货的多行聚合成可展开父行；单行或空合同号保持原样 */
function buildContractGroupedRows(rows: OrderRow[]): OrderRow[] {
  const groups = new Map<string, OrderRow[]>();
  const sequence: Array<{ type: "single"; row: OrderRow } | { type: "group"; contractNo: string }> = [];

  for (const row of rows) {
    const contractNo = String(row.contractNo || "").trim();
    if (!contractNo) {
      sequence.push({ type: "single", row: { ...row, _rowKey: String(row.id) } });
      continue;
    }
    const existing = groups.get(contractNo);
    if (existing) {
      existing.push(row);
    } else {
      groups.set(contractNo, [row]);
      sequence.push({ type: "group", contractNo });
    }
  }

  const result: OrderRow[] = [];
  for (const item of sequence) {
    if (item.type === "single") {
      result.push(item.row);
      continue;
    }
    const members = groups.get(item.contractNo) || [];
    if (members.length <= 1) {
      if (members[0]) result.push({ ...members[0], _rowKey: String(members[0].id) });
      continue;
    }
    const customerIds = [...new Set(members.map((r) => Number(r.customerId)))];
    const customerNames = uniqueStrings(members, "customerName");
    const classNames = uniqueStrings(members, "className");
    const grades = uniqueStrings(members, "grade");
    const bases = uniqueStrings(members, "productionBase");
    const currencies = uniqueStrings(members, "currency");
    const natures = uniqueStrings(members, "orderNature");
    const orderDates = uniqueStrings(members, "orderDate").sort();
    const destinations = uniqueStrings(members, "destination");
    const tradeTermsList = uniqueStrings(members, "tradeTerms");
    const paymentMethods = uniqueStrings(members, "paymentMethod");
    const applications = uniqueStrings(members, "application");
    const notesList = uniqueStrings(members, "notes");
    const pics = uniqueStrings(members, "pic");
    const statuses = uniqueStrings(members, "status");
    const nonNullPrices = [...new Set(members.map((r) => r.price).filter((p) => p !== null && p !== undefined && p !== "").map(Number))];
    const totalQuantity = roundDecimal(members.reduce((sum, r) => sum + Number(r.quantity || 0), 0), 3);
    const sameCurrency = currencies.length === 1 ? currencies[0] : "";
    const hasAnyAmount = members.some((r) => r.amount !== null && r.amount !== undefined && r.amount !== "");
    const totalAmount = sameCurrency && hasAnyAmount
      ? roundDecimal(members.reduce((sum, r) => sum + Number(r.amount || 0), 0), 4)
      : null;

    result.push({
      id: -members[0].id,
      _rowKey: `contract-group:${item.contractNo}`,
      isGroupSummary: true,
      batchCount: members.length,
      paidCount: members.filter((r) => Boolean(String(r.lcTtDate || "").trim())).length,
      shippedCount: members.filter((r) => Boolean(String(r.actualShipmentDate || "").trim())).length,
      arrivedCount: members.filter((r) => Boolean(String(r.expectedArrivalDate || "").trim())).length,
      invoicedCount: members.filter((r) => Boolean(String(r.invoiceNo || "").trim())).length,
      customerId: customerIds.length === 1 ? customerIds[0] : undefined,
      customerName: customerNames.length === 1 ? customerNames[0] : `${customerNames[0] || "-"} (+${customerNames.length - 1})`,
      className: classNames.length === 1 ? classNames[0] : classNames.join("/"),
      grade: grades.length === 1 ? grades[0] : grades.join(", "),
      productionBase: bases.length === 1 ? bases[0] : bases.join("/"),
      currency: sameCurrency,
      orderNature: natures.length === 1 ? natures[0] : "",
      orderDate: orderDates.length === 1 ? orderDates[0] : orderDates.length > 1 ? `${orderDates[0]} ~ ${orderDates[orderDates.length - 1]}` : "",
      quantity: totalQuantity,
      price: nonNullPrices.length === 1 ? nonNullPrices[0] : null,
      amount: totalAmount,
      destination: destinations.length === 1 ? destinations[0] : destinations.join(", "),
      tradeTerms: tradeTermsList.length === 1 ? tradeTermsList[0] : "",
      paymentMethod: paymentMethods.length === 1 ? paymentMethods[0] : "",
      lcTtDate: uniqueStrings(members, "lcTtDate").length === 1 && members.every((r) => Boolean(r.lcTtDate))
        ? members[0].lcTtDate
        : "",
      actualShipmentDate: uniqueStrings(members, "actualShipmentDate").length === 1 && members.every((r) => Boolean(r.actualShipmentDate))
        ? members[0].actualShipmentDate
        : "",
      expectedArrivalDate: uniqueStrings(members, "expectedArrivalDate").length === 1 && members.every((r) => Boolean(r.expectedArrivalDate))
        ? members[0].expectedArrivalDate
        : "",
      contractNo: item.contractNo,
      invoiceNo: "",
      application: applications.length === 1 ? applications[0] : "",
      notes: notesList.join(" / "),
      pic: pics.join(", "),
      status: statuses.length === 1 ? statuses[0] : "",
      children: members.map((member) => ({
        ...member,
        _rowKey: String(member.id),
        isGroupChild: true,
      })),
    });
  }
  return result;
}

/**
 * 订单记录（Excel 表格工作台）。两种形态：
 * - 带 customerId：挂在客户档案下（compact 精简模式每页 10 条；完整子页全功能）
 * - 不带 customerId：/orders 全局订单管理页，支持多维筛选、行内快捷编辑、合同汇总与直接导出
 */
export function CustomerOrders({
  customerId,
  customerName,
  canEdit,
  isAdmin,
  compact = false,
  onChanged,
}: {
  customerId?: number;
  customerName?: string;
  canEdit: boolean;
  isAdmin: boolean;
  compact?: boolean;
  /** 订单增删改成功后回调，客户档案页用它刷新页头的履约概要 */
  onChanged?: () => void;
}) {
  const { t, locale } = useLocale();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const isGlobal = customerId === undefined;
  const isMobile = useIsMobile();
  const searchParams = useSearchParams();

  const [rows, setRows] = useState<OrderRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [orderNatures, setOrderNatures] = useState<DictItem[]>([]);
  const [productionBases, setProductionBases] = useState<DictItem[]>([]);
  const [productClasses, setProductClasses] = useState<DictItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(compact ? 10 : 20);
  const [total, setTotal] = useState(0);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [summary, setSummary] = useState<OrderSummary>({ totalQuantity: 0, amountByCurrency: [] });

  // 筛选状态（兼容工作台深链参数）
  const [searchInput, setSearchInput] = useState(() => (isGlobal ? searchParams.get("q") || "" : ""));
  const [query, setQuery] = useState(() => (isGlobal ? searchParams.get("q") || "" : ""));
  const [status, setStatus] = useState<string | undefined>(() => (isGlobal ? searchParams.get("status") || undefined : undefined));
  const [arrivingSoon, setArrivingSoon] = useState(() => (isGlobal ? searchParams.get("arrivingSoon") === "1" : false));
  const [dateFrom, setDateFrom] = useState(() => (isGlobal ? searchParams.get("dateFrom") || "" : ""));
  const [dateTo, setDateTo] = useState(() => (isGlobal ? searchParams.get("dateTo") || "" : ""));
  const [currencyFilters, setCurrencyFilters] = useState<string[]>(() =>
    isGlobal ? [...new Set(searchParams.getAll("currency").filter(Boolean))] : [],
  );
  const [natureFilters, setNatureFilters] = useState<string[]>(() =>
    isGlobal ? [...new Set(searchParams.getAll("orderNature").filter(Boolean))] : [],
  );
  const [baseFilters, setBaseFilters] = useState<string[]>(() =>
    isGlobal ? [...new Set(searchParams.getAll("productionBase").filter(Boolean))] : [],
  );
  const [classFilters, setClassFilters] = useState<string[]>(() =>
    isGlobal ? [...new Set(searchParams.getAll("className").filter(Boolean))] : [],
  );
  const [progressFilters, setProgressFilters] = useState<string[]>(() =>
    isGlobal ? [...new Set(searchParams.getAll("progress").filter(Boolean))] : [],
  );
  const [sortBy, setSortBy] = useState<string>("");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>(undefined);

  // 视图与列配置
  const [viewMode, setViewMode] = useState<"detail" | "contract">("detail");
  const [expandedRowKeys, setExpandedRowKeys] = useState<readonly Key[]>([]);
  const [hiddenCols, setHiddenCols] = useState<string[]>(DEFAULT_HIDDEN_COLUMNS);

  // 行内编辑状态
  const [activeEdit, setActiveEdit] = useState<ActiveEdit | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const cancelledEditRef = useRef(false);
  const savingCellRef = useRef<string | null>(null);

  // 弹窗与详情抽屉
  const loadId = useRef(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OrderRow | null>(null);
  const [initialValues, setInitialValues] = useState<Record<string, unknown>>({});
  const [detail, setDetail] = useState<OrderRow | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLUMN_SETTINGS_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
          setHiddenCols(parsed);
        }
      }
    } catch {
      // 忽略本地存储读取异常
    }
  }, []);

  const updateHiddenCols = useCallback((next: string[]) => {
    setHiddenCols(next);
    try {
      window.localStorage.setItem(COLUMN_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 忽略本地存储写入异常
    }
  }, []);

  const buildFilterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (customerId !== undefined) params.set("customerId", String(customerId));
    if (query) params.set("q", query);
    if (status) params.set("status", status);
    if (arrivingSoon) params.set("arrivingSoon", "1");
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    currencyFilters.forEach((value) => params.append("currency", value));
    natureFilters.forEach((value) => params.append("orderNature", value));
    baseFilters.forEach((value) => params.append("productionBase", value));
    classFilters.forEach((value) => params.append("className", value));
    progressFilters.forEach((value) => params.append("progress", value));
    return params;
  }, [arrivingSoon, baseFilters, classFilters, currencyFilters, customerId, dateFrom, dateTo, natureFilters, progressFilters, query, status]);

  const load = useCallback(async () => {
    const requestId = ++loadId.current;
    setLoading(true);
    try {
      const params = buildFilterParams();
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      if (sortBy && sortOrder) {
        params.set("sortBy", sortBy);
        params.set("sortOrder", sortOrder);
      }
      const response = await apiFetch(`/api/orders?${params}`);
      const payload = await response.json();
      if (requestId !== loadId.current) return;
      if (!response.ok) throw new Error(payload.error?.message || "订单加载失败");
      setRows(payload.data);
      setTotal(payload.meta?.total || 0);
      setStatusCounts(payload.meta?.statusCounts || {});
      setSummary(payload.meta?.summary || { totalQuantity: 0, amountByCurrency: [] });
      setExpandedRowKeys([]);
    } catch (error) {
      if (requestId === loadId.current) message.error(t(error instanceof Error ? error.message : "订单加载失败"));
    } finally {
      if (requestId === loadId.current) setLoading(false);
    }
  }, [buildFilterParams, message, page, pageSize, sortBy, sortOrder, t]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    (async () => {
      try {
        const response = await apiFetch("/api/lookups");
        const payload = await response.json();
        if (response.ok) {
          setCustomers(payload.data.customers || []);
          setProducts(payload.data.products || []);
          setUsers(payload.data.users || []);
          setOrderNatures(payload.data.dicts?.order_nature || []);
          setProductionBases(payload.data.dicts?.production_base || []);
          setProductClasses(payload.data.dicts?.product_class || []);
        }
      } catch {
        // 下拉数据加载失败不影响查看已有订单，静默处理
      }
    })();
  }, []);

  const exportUrl = useMemo(() => {
    const qs = buildFilterParams().toString();
    return qs ? `/api/data/orders-export?${qs}` : "/api/data/orders-export";
  }, [buildFilterParams]);

  const hasActiveFilters = Boolean(
    query || status || arrivingSoon || dateFrom || dateTo ||
    currencyFilters.length || natureFilters.length || baseFilters.length ||
    classFilters.length || progressFilters.length,
  );

  const resetFilters = () => {
    setSearchInput("");
    setQuery("");
    setStatus(undefined);
    setArrivingSoon(false);
    setDateFrom("");
    setDateTo("");
    setCurrencyFilters([]);
    setNatureFilters([]);
    setBaseFilters([]);
    setClassFilters([]);
    setProgressFilters([]);
    setSortBy("");
    setSortOrder(undefined);
    setPage(1);
  };

  const openCreate = () => {
    setEditing(null);
    setInitialValues({ status: "planned", orderDate: dayjs(), currency: "USD" });
    setModalOpen(true);
  };

  const openEdit = (row: OrderRow) => {
    setEditing(row);
    const dateOf = (key: string) => (row[key] ? dayjs(String(row[key])) : undefined);
    setInitialValues({
      ...row,
      orderDate: dateOf("orderDate"),
      lcTtDate: dateOf("lcTtDate"),
      actualShipmentDate: dateOf("actualShipmentDate"),
      expectedArrivalDate: dateOf("expectedArrivalDate"),
      shipmentMonth: row.shipmentMonth ? dayjs(`${row.shipmentMonth}-01`) : undefined,
    });
    setModalOpen(true);
  };

  const submit = async () => {
    try {
      const values = await form.validateFields();
      const payload: Record<string, unknown> = { ...values, customerId: customerId ?? values.customerId };
      for (const key of ["orderDate", "lcTtDate", "actualShipmentDate", "expectedArrivalDate"]) {
        payload[key] = values[key] ? values[key].format("YYYY-MM-DD") : null;
      }
      payload.shipmentMonth = values.shipmentMonth ? values.shipmentMonth.format("YYYY-MM") : null;
      setSaving(true);
      const response = await apiFetch(editing ? `/api/orders/${editing.id}` : "/api/orders", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.error?.fields) {
          form.setFields(Object.entries(result.error.fields).map(([name, errors]) => ({ name, errors: [t(String(errors))] })));
        }
        throw new Error(result.error?.message || "保存失败");
      }
      message.success(editing ? t("保存成功") : t("创建成功"));
      setModalOpen(false);
      await load();
      onChanged?.();
    } catch (error) {
      if (error instanceof Error && error.message) message.error(t(error.message));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: OrderRow) => {
    try {
      const response = await apiFetch(`/api/orders/${row.id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || "删除失败");
      message.success(t("记录已删除"));
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else await load();
      onChanged?.();
    } catch (error) {
      message.error(t(error instanceof Error ? error.message : "删除失败"));
    }
  };

  const saveInlineEdit = useCallback(
    async (row: OrderRow, field: EditableField, nextValue: string | null) => {
      const cellId = `${row.id}:${field}`;
      if (savingCellRef.current === cellId) return;
      const previousValue = row[field] ?? null;
      const normalizedPrev = previousValue === "" ? null : previousValue;
      const normalizedNext = nextValue === "" ? null : nextValue;
      setActiveEdit(null);
      if (String(normalizedPrev ?? "") === String(normalizedNext ?? "")) return;

      savingCellRef.current = cellId;
      // 乐观更新当前行，提升 Excel 式流畅手感
      setRows((current) =>
        current.map((item) => (item.id === row.id ? { ...item, [field]: nextValue ?? "" } : item)),
      );
      try {
        const response = await apiFetch(`/api/orders/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: nextValue }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "保存失败");
        setRows((current) =>
          current.map((item) => (item.id === row.id ? { ...item, ...result.data } : item)),
        );
        message.success(t("已更新"));
        onChanged?.();
        // 状态或参与当前筛选的字段变更时，后台刷新汇总与筛选结果
        if (field === "status" || progressFilters.length > 0 || (field === "contractNo" && viewMode === "contract")) {
          void load();
        }
      } catch (error) {
        setRows((current) =>
          current.map((item) => (item.id === row.id ? { ...item, [field]: previousValue } : item)),
        );
        message.error(t(error instanceof Error ? error.message : "保存失败"));
      } finally {
        savingCellRef.current = null;
      }
    },
    [load, message, onChanged, progressFilters.length, t, viewMode],
  );

  const startTextEdit = (row: OrderRow, field: EditableField) => {
    cancelledEditRef.current = false;
    setEditDraft(String(row[field] ?? ""));
    setActiveEdit({ id: row.id, field });
  };

  const commitTextEdit = (row: OrderRow, field: EditableField) => {
    if (cancelledEditRef.current) {
      cancelledEditRef.current = false;
      return;
    }
    void saveInlineEdit(row, field, editDraft.trim());
  };

  const orderStatuses = useMemo(
    () => [
      { label: t("待确认"), value: "planned" },
      { label: t("待出货"), value: "confirmed" },
      { label: t("已出货"), value: "shipped" },
      { label: t("已到港"), value: "arrived" },
      { label: t("已取消"), value: "cancelled" },
    ],
    [t],
  );

  const baseFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of productionBases) map.set(item.code, dictLabel(item, locale));
    for (const row of rows) {
      const code = String(row.productionBase || "").trim();
      if (code && !map.has(code)) map.set(code, code);
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }));
  }, [locale, productionBases, rows]);

  const classFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of productClasses) map.set(item.code, dictLabel(item, locale));
    for (const product of products) {
      const code = String(product.className || "").trim();
      if (code && !map.has(code)) map.set(code, code);
    }
    for (const row of rows) {
      const code = String(row.className || "").trim();
      if (code && !map.has(code)) map.set(code, code);
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }));
  }, [locale, productClasses, products, rows]);

  const sortOrderOf = (key: string): "ascend" | "descend" | null =>
    sortBy === key ? (sortOrder === "asc" ? "ascend" : "descend") : null;

  const canInlineEditRow = (row: OrderRow) => canEdit && row.canEdit !== 0 && !row.isGroupSummary;

  const renderEditableDateCell = (row: OrderRow, field: "lcTtDate" | "actualShipmentDate" | "expectedArrivalDate") => {
    if (row.isGroupSummary) {
      const val = String(row[field] || "");
      if (val) return <span className={orderStyles.dateCell}>{val}</span>;
      const count =
        field === "lcTtDate"
          ? row.paidCount || 0
          : field === "actualShipmentDate"
            ? row.shippedCount || 0
            : row.arrivedCount || 0;
      const suffix =
        field === "lcTtDate" ? t("已付") : field === "actualShipmentDate" ? t("已出") : t("已排");
      return <span className={orderStyles.progressHint}>{`${count}/${row.batchCount || 0} ${suffix}`}</span>;
    }

    const val = String(row[field] || "");
    const editable = canInlineEditRow(row);
    const isEditingCell = activeEdit?.id === row.id && activeEdit.field === field;

    if (editable && isEditingCell) {
      return (
        <div
          className={orderStyles.inlineEditor}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") setActiveEdit(null);
          }}
        >
          <DatePicker
            size="small"
            autoFocus
            defaultOpen
            allowClear
            format="YYYY-MM-DD"
            value={val ? dayjs(val) : null}
            onChange={(date) => void saveInlineEdit(row, field, date ? date.format("YYYY-MM-DD") : null)}
            onOpenChange={(open) => {
              if (!open) setActiveEdit((cur) => (cur?.id === row.id && cur.field === field ? null : cur));
            }}
          />
        </div>
      );
    }

    if (!editable) {
      return val ? <span className={orderStyles.dateCell}>{val}</span> : <span className={resStyles.muted}>-</span>;
    }

    return (
      <div
        className={`${orderStyles.editableTrigger} ${orderStyles.editableCenter}`}
        title={t("点击快速编辑")}
        onClick={() => setActiveEdit({ id: row.id, field })}
      >
        <span className={val ? orderStyles.dateCell : resStyles.muted}>{val || "-"}</span>
        <EditOutlined className={orderStyles.editCue} />
      </div>
    );
  };

  const renderEditableTextCell = (
    row: OrderRow,
    field: "contractNo" | "invoiceNo" | "notes" | "pic",
    maxLength: number,
  ) => {
    const val = String(row[field] || "");
    if (row.isGroupSummary) {
      if (field === "contractNo") {
        const key = row._rowKey || `contract-group:${val}`;
        return (
          <span
            className={orderStyles.contractCell}
            style={{ cursor: "pointer" }}
            onClick={() => {
              setExpandedRowKeys((current) =>
                current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
              );
            }}
          >
            <Tooltip title={val}>
              <span className={orderStyles.contractCode}>{val}</span>
            </Tooltip>
            <Tag color="blue" className={orderStyles.batchBadge}>
              {t("{n} 批", { n: row.batchCount || 0 })}
            </Tag>
          </span>
        );
      }
      if (field === "invoiceNo") {
        return (
          <span className={orderStyles.progressHint}>
            {`${row.invoicedCount || 0}/${row.batchCount || 0} ${t("已开票")}`}
          </span>
        );
      }
      return val ? (
        <Tooltip title={val}>
          <span className={orderStyles.editableValue}>{val}</span>
        </Tooltip>
      ) : (
        <span className={resStyles.muted}>-</span>
      );
    }

    const editable = canInlineEditRow(row);
    const isEditingCell = activeEdit?.id === row.id && activeEdit.field === field;

    if (editable && isEditingCell) {
      return (
        <div className={orderStyles.inlineEditor} onClick={(e) => e.stopPropagation()}>
          <Input
            size="small"
            autoFocus
            maxLength={maxLength}
            value={editDraft}
            onChange={(e) => setEditDraft(e.target.value)}
            onPressEnter={() => commitTextEdit(row, field)}
            onBlur={() => commitTextEdit(row, field)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                cancelledEditRef.current = true;
                setActiveEdit(null);
              }
            }}
          />
        </div>
      );
    }

    if (!editable) {
      return val ? (
        <Tooltip title={val}>
          <span className={orderStyles.editableValue}>{val}</span>
        </Tooltip>
      ) : (
        <span className={resStyles.muted}>-</span>
      );
    }

    return (
      <div
        className={`${orderStyles.editableTrigger} ${orderStyles.editableLeft}`}
        title={val ? `${val}（${t("点击快速编辑")}）` : t("点击快速编辑")}
        onClick={() => startTextEdit(row, field)}
      >
        <span className={`${orderStyles.editableValue} ${val ? "" : resStyles.muted}`}>{val || "-"}</span>
        <EditOutlined className={orderStyles.editCue} />
      </div>
    );
  };

  const renderStatusCell = (row: OrderRow) => {
    if (row.isGroupSummary) {
      return row.status ? (
        <StatusTag value={String(row.status)} />
      ) : (
        <Tag color="geekblue">{t("分批履约")}</Tag>
      );
    }

    const editable = canInlineEditRow(row);
    const isEditingCell = activeEdit?.id === row.id && activeEdit.field === "status";

    if (editable && isEditingCell) {
      return (
        <div
          className={orderStyles.inlineEditor}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") setActiveEdit(null);
          }}
        >
          <Select
            size="small"
            autoFocus
            defaultOpen
            value={String(row.status)}
            options={orderStatuses}
            onChange={(value) => void saveInlineEdit(row, "status", value)}
            onOpenChange={(open) => {
              if (!open) setActiveEdit((cur) => (cur?.id === row.id && cur.field === "status" ? null : cur));
            }}
          />
        </div>
      );
    }

    if (!editable) return <StatusTag value={String(row.status)} />;

    return (
      <div
        className={`${orderStyles.editableTrigger} ${orderStyles.editableCenter}`}
        title={t("点击切换状态")}
        onClick={() => setActiveEdit({ id: row.id, field: "status" })}
      >
        <StatusTag value={String(row.status)} />
        <EditOutlined className={orderStyles.editCue} />
      </div>
    );
  };

  const actionsColumn: NonNullable<TableProps<OrderRow>["columns"]>[number] = {
    title: t("操作"),
    key: "actions",
    fixed: isMobile ? undefined : "right",
    width: 96,
    align: "center",
    className: orderStyles.cellCenter,
    render: (_value, row) => {
      if (row.isGroupSummary) {
        const key = row._rowKey || `contract-group:${String(row.contractNo || "")}`;
        const expanded = expandedRowKeys.includes(key);
        return (
          <Button
            type="link"
            size="small"
            onClick={() =>
              setExpandedRowKeys((current) =>
                current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
              )
            }
          >
            {expanded ? t("收起") : t("展开明细")}
          </Button>
        );
      }
      return (
        <div className={resStyles.rowActions}>
          <Tooltip title={t("查看订单详情")}>
            <Button type="text" size="small" icon={<EyeOutlined />} aria-label={t("查看")} onClick={() => setDetail(row)} />
          </Tooltip>
          {canEdit && row.canEdit !== 0 ? (
            <Tooltip title={t("编辑")}>
              <Button type="text" size="small" icon={<EditOutlined />} aria-label={t("编辑")} onClick={() => openEdit(row)} />
            </Tooltip>
          ) : null}
          {canEdit && row.canEdit !== 0 ? (
            <Popconfirm
              title={t("确认删除「{name}」？", { name: String(row.contractNo || row.orderNo || row.id) })}
              okText={t("确认")}
              cancelText={t("取消")}
              onConfirm={() => void remove(row)}
            >
              <Tooltip title={t("删除")}>
                <Button danger type="text" size="small" icon={<DeleteOutlined />} aria-label={t("删除")} />
              </Tooltip>
            </Popconfirm>
          ) : null}
        </div>
      );
    },
  };

  // 客户 360 档案页内的精简 Excel 表格
  const compactColumns: TableProps<OrderRow>["columns"] = [
    {
      title: t("合同日期"),
      dataIndex: "orderDate",
      key: "orderDate",
      width: 118,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <span className={orderStyles.dateCell}>{String(value)}</span> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("供应基地"),
      dataIndex: "productionBase",
      key: "productionBase",
      width: 84,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <Tag color={baseTagColor(value)}>{dictLabelOf(productionBases, String(value), locale)}</Tag> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("合同性质"),
      dataIndex: "currency",
      key: "currency",
      width: 78,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <Tag color={currencyTagColor(value)}>{formatCurrency(value)}</Tag> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("订单性质"),
      dataIndex: "orderNature",
      key: "orderNature",
      width: 118,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <Tag color={natureTagColor(value)}>{dictLabelOf(orderNatures, String(value), locale)}</Tag> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("分类"),
      dataIndex: "className",
      key: "className",
      width: 66,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <span className={resStyles.productClass}>{String(value)}</span> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("型号"),
      dataIndex: "grade",
      key: "grade",
      width: 112,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (value, row) =>
        value ? (
          <span className={orderStyles.gradeTrigger} onClick={() => setDetail(row)} title={String(value)}>
            {String(value)}
          </span>
        ) : (
          <span className={resStyles.muted}>-</span>
        ),
    },
    {
      title: t("数量（吨）"),
      dataIndex: "quantity",
      key: "quantity",
      width: 90,
      align: "right",
      className: orderStyles.cellRight,
      render: (value) => <span className={orderStyles.numCell}>{formatQuantity(value)}</span>,
    },
    {
      title: t("单价"),
      dataIndex: "price",
      key: "price",
      width: 92,
      align: "right",
      className: orderStyles.cellRight,
      render: (value, row) => <span className={orderStyles.numCell}>{formatMoneyWithCurrency(value, row.currency)}</span>,
    },
    {
      title: t("金额"),
      dataIndex: "amount",
      key: "amount",
      width: 112,
      align: "right",
      className: orderStyles.cellRight,
      render: (value, row) => <span className={orderStyles.numBold}>{formatMoneyWithCurrency(value, row.currency)}</span>,
    },
    {
      title: t("ETD"),
      dataIndex: "actualShipmentDate",
      key: "actualShipmentDate",
      width: 116,
      align: "center",
      className: orderStyles.cellCenter,
      render: (_value, row) => renderEditableDateCell(row, "actualShipmentDate"),
    },
    {
      title: t("ETA"),
      dataIndex: "expectedArrivalDate",
      key: "expectedArrivalDate",
      width: 116,
      align: "center",
      className: orderStyles.cellCenter,
      render: (_value, row) => renderEditableDateCell(row, "expectedArrivalDate"),
    },
    {
      title: t("合同号码"),
      dataIndex: "contractNo",
      key: "contractNo",
      width: 122,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (_value, row) => renderEditableTextCell(row, "contractNo", 120),
    },
    {
      title: t("状态"),
      dataIndex: "status",
      key: "status",
      width: 92,
      align: "center",
      className: orderStyles.cellCenter,
      render: (_value, row) => renderStatusCell(row),
    },
    actionsColumn,
  ];

  // 完整模式（全局 /orders 与单客户完整子页）：严格按真实业务 Excel 追踪表列序排列并左侧冻结
  const fullDataColumns: NonNullable<TableProps<OrderRow>["columns"]> = [
    ...(isGlobal
      ? [
          {
            title: t("客户名称"),
            dataIndex: "customerName",
            key: "customerName",
            width: 155,
            fixed: isMobile ? undefined : ("left" as const),
            align: "left" as const,
            className: orderStyles.cellLeft,
            ellipsis: true,
            sorter: true,
            sortOrder: sortOrderOf("customerName"),
            render: (value: unknown, row: OrderRow) => {
              const label = String(value || "-");
              if (row.customerId) {
                return (
                  <Link href={`/customers/${row.customerId}`} className={orderStyles.customerLink} title={label}>
                    {label}
                  </Link>
                );
              }
              return (
                <Tooltip title={label}>
                  <span className={orderStyles.editableValue}>{label}</span>
                </Tooltip>
              );
            },
          },
        ]
      : []),
    {
      title: t("分类"),
      dataIndex: "className",
      key: "className",
      width: 68,
      fixed: isMobile ? undefined : "left",
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => value ? <span className={resStyles.productClass}>{String(value)}</span> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("型号"),
      dataIndex: "grade",
      key: "grade",
      width: 115,
      fixed: isMobile ? undefined : "left",
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (value, row) => {
        const label = String(value || "-");
        if (row.isGroupSummary) {
          return (
            <Tooltip title={label}>
              <span className={orderStyles.editableValue}>{label}</span>
            </Tooltip>
          );
        }
        return value ? (
          <span className={orderStyles.gradeTrigger} onClick={() => setDetail(row)} title={label}>
            {label}
          </span>
        ) : (
          <span className={resStyles.muted}>-</span>
        );
      },
    },
    {
      title: t("供应基地"),
      dataIndex: "productionBase",
      key: "productionBase",
      width: 88,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("productionBase"),
      render: (value) => value ? <Tag color={baseTagColor(value)}>{dictLabelOf(productionBases, String(value), locale)}</Tag> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("合同性质"),
      dataIndex: "currency",
      key: "currency",
      width: 82,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value, row) =>
        value ? (
          <Tag color={currencyTagColor(value)}>{formatCurrency(value)}</Tag>
        ) : row.isGroupSummary ? (
          <Tag>{t("多币种")}</Tag>
        ) : (
          <span className={resStyles.muted}>-</span>
        ),
    },
    {
      title: t("订单性质"),
      dataIndex: "orderNature",
      key: "orderNature",
      width: 118,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) =>
        value ? (
          <Tag color={natureTagColor(value)}>{dictLabelOf(orderNatures, String(value), locale)}</Tag>
        ) : (
          <span className={resStyles.muted}>-</span>
        ),
    },
    {
      title: t("合同日期"),
      dataIndex: "orderDate",
      key: "orderDate",
      width: 118,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("orderDate"),
      render: (value) =>
        value ? <span className={orderStyles.dateCell}>{String(value)}</span> : <span className={resStyles.muted}>-</span>,
    },
    {
      title: t("数量（吨）"),
      dataIndex: "quantity",
      key: "quantity",
      width: 96,
      align: "right",
      className: orderStyles.cellRight,
      sorter: true,
      sortOrder: sortOrderOf("quantity"),
      render: (value, row) => (
        <span className={row.isGroupSummary ? orderStyles.numBold : orderStyles.numCell}>{formatQuantity(value)}</span>
      ),
    },
    {
      title: t("单价"),
      dataIndex: "price",
      key: "price",
      width: 98,
      align: "right",
      className: orderStyles.cellRight,
      sorter: true,
      sortOrder: sortOrderOf("price"),
      render: (value, row) => <span className={orderStyles.numCell}>{formatMoneyWithCurrency(value, row.currency)}</span>,
    },
    {
      title: t("金额"),
      dataIndex: "amount",
      key: "amount",
      width: 118,
      align: "right",
      className: orderStyles.cellRight,
      sorter: true,
      sortOrder: sortOrderOf("amount"),
      render: (value, row) => <span className={orderStyles.numBold}>{formatMoneyWithCurrency(value, row.currency)}</span>,
    },
    {
      title: t("港口"),
      dataIndex: "destination",
      key: "destination",
      width: 112,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (value) => (value ? String(value) : <span className={resStyles.muted}>-</span>),
    },
    {
      title: t("付款条款"),
      dataIndex: "tradeTerms",
      key: "tradeTerms",
      width: 82,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => (value ? String(value) : <span className={resStyles.muted}>-</span>),
    },
    {
      title: t("付款方式"),
      dataIndex: "paymentMethod",
      key: "paymentMethod",
      width: 92,
      align: "center",
      className: orderStyles.cellCenter,
      ellipsis: true,
      render: (value) => (value ? String(value) : <span className={resStyles.muted}>-</span>),
    },
    {
      title: t("付款日期"),
      dataIndex: "lcTtDate",
      key: "lcTtDate",
      width: 126,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("lcTtDate"),
      render: (_value, row) => renderEditableDateCell(row, "lcTtDate"),
    },
    {
      title: t("ETD"),
      dataIndex: "actualShipmentDate",
      key: "actualShipmentDate",
      width: 126,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("actualShipmentDate"),
      render: (_value, row) => renderEditableDateCell(row, "actualShipmentDate"),
    },
    {
      title: t("ETA"),
      dataIndex: "expectedArrivalDate",
      key: "expectedArrivalDate",
      width: 126,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("expectedArrivalDate"),
      render: (_value, row) => renderEditableDateCell(row, "expectedArrivalDate"),
    },
    {
      title: t("合同号码"),
      dataIndex: "contractNo",
      key: "contractNo",
      width: 138,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      sorter: true,
      sortOrder: sortOrderOf("contractNo"),
      render: (_value, row) => renderEditableTextCell(row, "contractNo", 120),
    },
    {
      title: t("发票号码"),
      dataIndex: "invoiceNo",
      key: "invoiceNo",
      width: 118,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (_value, row) => renderEditableTextCell(row, "invoiceNo", 120),
    },
    {
      title: t("应用方向"),
      dataIndex: "application",
      key: "application",
      width: 128,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (value) => (value ? String(value) : <span className={resStyles.muted}>-</span>),
    },
    {
      title: t("备注"),
      dataIndex: "notes",
      key: "notes",
      width: 152,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (_value, row) => renderEditableTextCell(row, "notes", 2000),
    },
    {
      title: t("P.I.C"),
      dataIndex: "pic",
      key: "pic",
      width: 96,
      align: "left",
      className: orderStyles.cellLeft,
      ellipsis: true,
      render: (_value, row) => renderEditableTextCell(row, "pic", 60),
    },
    {
      title: t("状态"),
      dataIndex: "status",
      key: "status",
      width: 98,
      align: "center",
      className: orderStyles.cellCenter,
      sorter: true,
      sortOrder: sortOrderOf("status"),
      render: (_value, row) => renderStatusCell(row),
    },
    // 以下为次要系统列，默认在「列设置」中隐藏，可一键勾选显示
    {
      title: t("订单编号"),
      dataIndex: "orderNo",
      key: "orderNo",
      width: 96,
      align: "center",
      className: orderStyles.cellCenter,
      ellipsis: true,
      render: (value, row) =>
        row.isGroupSummary ? (
          <span className={resStyles.muted}>-</span>
        ) : (
          <span className={resStyles.primaryCell} onClick={() => setDetail(row)}>
            {String(value || "-")}
          </span>
        ),
    },
    {
      title: t("出货月份"),
      dataIndex: "shipmentMonth",
      key: "shipmentMonth",
      width: 92,
      align: "center",
      className: orderStyles.cellCenter,
      render: (value) => (value ? <span className={orderStyles.dateCell}>{String(value)}</span> : <span className={resStyles.muted}>-</span>),
    },
    {
      title: t("负责人"),
      dataIndex: "ownerName",
      key: "ownerName",
      width: 96,
      align: "center",
      className: orderStyles.cellCenter,
      ellipsis: true,
      render: (value) => (value ? String(value) : <span className={resStyles.muted}>-</span>),
    },
  ];

  const hiddenSet = useMemo(() => new Set(hiddenCols), [hiddenCols]);
  const visibleFullColumns: TableProps<OrderRow>["columns"] = [
    ...fullDataColumns.filter((col) => !hiddenSet.has(String(col.key || ""))),
    actionsColumn,
  ];

  const columns = compact ? compactColumns : visibleFullColumns;
  const scrollX = Math.max(
    (columns || []).reduce((acc, col) => acc + (typeof col.width === "number" ? col.width : 100), 0),
    compact ? 1280 : 1400,
  );

  const tableRows = useMemo(() => {
    if (isGlobal && !compact && viewMode === "contract") {
      return buildContractGroupedRows(rows);
    }
    return rows.map((row) => ({ ...row, _rowKey: String(row.id) }));
  }, [compact, isGlobal, rows, viewMode]);

  const contractGroupKeys = useMemo(
    () => tableRows.filter((row) => row.isGroupSummary && row._rowKey).map((row) => String(row._rowKey)),
    [tableRows],
  );

  const handleTableChange: TableProps<OrderRow>["onChange"] = (pagination, _filters, sorter) => {
    const nextPage = pagination.current || 1;
    const nextPageSize = pagination.pageSize || pageSize;
    const singleSorter = Array.isArray(sorter) ? sorter[0] : sorter;
    const nextSortBy = singleSorter?.order ? String(singleSorter.columnKey || singleSorter.field || "") : "";
    const nextSortOrder =
      singleSorter?.order === "ascend" ? "asc" : singleSorter?.order === "descend" ? "desc" : undefined;
    const sortChanged = nextSortBy !== sortBy || nextSortOrder !== sortOrder;
    const sizeChanged = nextPageSize !== pageSize;
    setSortBy(nextSortBy);
    setSortOrder(nextSortOrder);
    if (sizeChanged) {
      setPageSize(nextPageSize);
      setPage(1);
    } else if (sortChanged) {
      setPage(1);
    } else {
      setPage(nextPage);
    }
  };

  // 新建时只列启用中的产品；编辑历史订单时保留停用项，否则原有产品会被清空
  const productOptions = products
    .filter((item) => item.status !== "inactive" || editing)
    .map((item) => ({ value: item.id, label: item.status === "inactive" ? `${item.label}（${t("已停用")}）` : item.label }));

  const toggleInList = (setter: React.Dispatch<React.SetStateAction<string[]>>, value: string) => {
    setter((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]));
    setPage(1);
  };

  const columnSettingsContent = (
    <div className={orderStyles.colPopover}>
      <div className={orderStyles.colPopoverHead}>
        <span className={orderStyles.colPopoverTitle}>{t("自定义显示列")}</span>
        <Button type="link" size="small" onClick={() => updateHiddenCols(DEFAULT_HIDDEN_COLUMNS)}>
          {t("恢复默认")}
        </Button>
      </div>
      <div className={orderStyles.colGroupLabel}>{t("业务列")}</div>
      <div className={orderStyles.colCheckGrid}>
        {TOGGLEABLE_COLUMNS.filter((item) => item.group === "business").map((item) => (
          <Checkbox
            key={item.key}
            checked={!hiddenSet.has(item.key)}
            onChange={(e) => {
              const next = e.target.checked
                ? hiddenCols.filter((k) => k !== item.key)
                : [...new Set([...hiddenCols, item.key])];
              updateHiddenCols(next);
            }}
          >
            {t(item.label)}
          </Checkbox>
        ))}
      </div>
      <div className={orderStyles.colGroupLabel}>{t("系统列")}</div>
      <div className={orderStyles.colCheckGrid}>
        {TOGGLEABLE_COLUMNS.filter((item) => item.group === "system").map((item) => (
          <Checkbox
            key={item.key}
            checked={!hiddenSet.has(item.key)}
            onChange={(e) => {
              const next = e.target.checked
                ? hiddenCols.filter((k) => k !== item.key)
                : [...new Set([...hiddenCols, item.key])];
              updateHiddenCols(next);
            }}
          >
            {t(item.label)}
          </Checkbox>
        ))}
      </div>
    </div>
  );

  const nonZeroCurrencies = summary.amountByCurrency.filter((item) => item.amount > 0);

  return (
    <section className={styles.section}>
      <div className={orderStyles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{isGlobal ? t("订单管理") : t("订单记录")}</h2>
        <span className={styles.sectionCount}>{t("共 {n} 单", { n: total })}</span>
        <div className={orderStyles.headerControls}>
          {isGlobal && !compact ? (
            <Segmented
              size="small"
              value={viewMode}
              onChange={(value) => {
                setViewMode(value as "detail" | "contract");
                setExpandedRowKeys([]);
              }}
              options={[
                { label: t("明细列表"), value: "detail" },
                { label: t("按合同汇总"), value: "contract" },
              ]}
            />
          ) : null}
          {isGlobal && !compact && viewMode === "contract" && contractGroupKeys.length > 0 ? (
            <Button
              size="small"
              onClick={() =>
                setExpandedRowKeys(expandedRowKeys.length >= contractGroupKeys.length ? [] : contractGroupKeys)
              }
            >
              {expandedRowKeys.length >= contractGroupKeys.length ? t("全部收起") : t("全部展开")}
            </Button>
          ) : null}
          {!compact ? (
            <Popover content={columnSettingsContent} trigger="click" placement="bottomRight">
              <Button size="small" icon={<SettingOutlined />}>{t("列设置")}</Button>
            </Popover>
          ) : null}
          {!compact ? (
            <Button size="small" icon={<DownloadOutlined />} href={exportUrl}>
              {t("导出 Excel")}
            </Button>
          ) : null}
          {compact && customerId !== undefined ? (
            <Link href={`/customers/${customerId}/orders`}>
              <Button size="small" icon={<RightOutlined />} iconPlacement="end">{t("展开全部")}</Button>
            </Link>
          ) : null}
          {canEdit ? (
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openCreate}>{t("新建订单")}</Button>
          ) : null}
        </div>
      </div>

      {!compact ? (
        <div className={orderStyles.toolbarPanel}>
          <div className={orderStyles.filterRow}>
            <Input.Search
              className={orderStyles.searchInput}
              size="small"
              allowClear
              value={searchInput}
              placeholder={t("客户、型号、合同号、发票号、港口、应用方向、备注、P.I.C")}
              onChange={(event) => {
                setSearchInput(event.target.value);
                if (!event.target.value) {
                  setQuery("");
                  setPage(1);
                }
              }}
              onSearch={(value) => {
                setQuery(value.trim());
                setPage(1);
              }}
            />
            <Select
              className={orderStyles.filterSelect}
              size="small"
              mode="multiple"
              maxTagCount="responsive"
              allowClear
              placeholder={t("供应基地")}
              value={baseFilters}
              options={baseFilterOptions}
              onChange={(values) => {
                setBaseFilters(values);
                setPage(1);
              }}
            />
            <Select
              className={orderStyles.filterSelect}
              size="small"
              mode="multiple"
              maxTagCount="responsive"
              allowClear
              placeholder={t("分类")}
              value={classFilters}
              options={classFilterOptions}
              onChange={(values) => {
                setClassFilters(values);
                setPage(1);
              }}
            />
            <DatePicker.RangePicker
              className={orderStyles.dateRange}
              size="small"
              allowClear
              format="YYYY-MM-DD"
              placeholder={[t("合同开始日期"), t("合同结束日期")]}
              value={dateFrom || dateTo ? [dateFrom ? dayjs(dateFrom) : null, dateTo ? dayjs(dateTo) : null] : null}
              onChange={(range) => {
                setDateFrom(range?.[0] ? range[0].format("YYYY-MM-DD") : "");
                setDateTo(range?.[1] ? range[1].format("YYYY-MM-DD") : "");
                setPage(1);
              }}
            />
            <Select
              className={orderStyles.statusSelect}
              size="small"
              allowClear
              placeholder={t("全部状态")}
              value={status}
              options={orderStatuses}
              onChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
            />
            <Select
              className={orderStyles.filterSelect}
              size="small"
              mode="multiple"
              maxTagCount="responsive"
              allowClear
              placeholder={t("跟进进度")}
              value={progressFilters}
              options={PROGRESS_FILTER_OPTIONS.map((item) => ({ value: item.value, label: t(item.label) }))}
              onChange={(values) => {
                setProgressFilters(values);
                setPage(1);
              }}
            />
            {arrivingSoon ? (
              <Tag closable color="processing" onClose={() => { setArrivingSoon(false); setPage(1); }}>
                {t("14 天内到港")}
              </Tag>
            ) : null}
            {currencyFilters.filter((value) => value !== "USD" && value !== "CNY").map((value) => (
              <Tag key={value} closable onClose={() => { setCurrencyFilters((current) => current.filter((item) => item !== value)); setPage(1); }}>
                {t("合同性质")}：{formatCurrency(value)}
              </Tag>
            ))}
          </div>

          <div className={orderStyles.quickRow}>
            {CURRENCY_QUICK_FILTERS.map(({ value, label }) => {
              const selected = currencyFilters.includes(value);
              return (
                <Button
                  key={value}
                  size="small"
                  className={orderStyles.quickButton}
                  type={selected ? "primary" : "default"}
                  aria-pressed={selected}
                  icon={selected ? <CheckOutlined /> : undefined}
                  onClick={() => toggleInList(setCurrencyFilters, value)}
                >
                  {t(label)}
                </Button>
              );
            })}
            <span className={orderStyles.quickDivider} />
            {NATURE_QUICK_FILTERS.map(({ value, label }) => {
              const selected = natureFilters.includes(value);
              return (
                <Button
                  key={value}
                  size="small"
                  className={orderStyles.quickButton}
                  type={selected ? "primary" : "default"}
                  aria-pressed={selected}
                  icon={selected ? <CheckOutlined /> : undefined}
                  onClick={() => toggleInList(setNatureFilters, value)}
                >
                  {t(label)}
                </Button>
              );
            })}
            {hasActiveFilters ? (
              <div className={orderStyles.quickRight}>
                <Button size="small" type="link" icon={<ReloadOutlined />} onClick={resetFilters}>
                  {t("重置筛选")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 全量筛选实时汇总条（不受分页限制） */}
      {total > 0 ? (
        <div className={orderStyles.summaryBar}>
          <span className={orderStyles.summaryItem}>
            <span className={orderStyles.summaryLabel}>{t("订单数")}</span>
            <span className={orderStyles.summaryValue}>{total}</span>
            <span className={orderStyles.summaryUnit}>{t("单")}</span>
          </span>
          <span className={orderStyles.summaryDivider} />
          <span className={orderStyles.summaryItem}>
            <span className={orderStyles.summaryLabel}>{t("总数量")}</span>
            <span className={orderStyles.summaryValue}>{formatQuantity(summary.totalQuantity)}</span>
            <span className={orderStyles.summaryUnit}>{t("吨")}</span>
          </span>
          {nonZeroCurrencies.map((item) => {
            const label = formatCurrency(item.currency);
            const valueClass =
              item.currency === "USD"
                ? orderStyles.summaryValueUsd
                : item.currency === "CNY"
                  ? orderStyles.summaryValueRmb
                  : orderStyles.summaryValue;
            return (
              <span key={item.currency} style={{ display: "inline-flex", alignItems: "center", gap: 14 }}>
                <span className={orderStyles.summaryDivider} />
                <Tooltip title={`${item.count} ${t("单")} · ${formatQuantity(item.quantity)} ${t("吨")}`}>
                  <span className={orderStyles.summaryItem}>
                    <span className={orderStyles.summaryLabel}>{label}</span>
                    <span className={valueClass}>{formatMoneyWithCurrency(item.amount, item.currency)}</span>
                  </span>
                </Tooltip>
              </span>
            );
          })}
          {/* 全局订单页保持汇总条简洁（仅订单数/总吨数/分币种金额），单客户订单子页保留履约状态计数 */}
          {!isGlobal && !compact ? (
            <div className={orderStyles.summaryStatusGroup}>
              {STATUS_FLOW.map((flowStatus) => (
                <span key={flowStatus} className={orderStyles.summaryStatusPill}>
                  {t(statusLabel(flowStatus))} <b>{statusCounts[flowStatus] || 0}</b>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={orderStyles.excelFrame}>
        <Table<OrderRow>
          rowKey={(row) => String(row._rowKey ?? row.id)}
          bordered
          size="small"
          sticky={
            !compact
              ? {
                  getContainer: () =>
                    typeof window === "undefined"
                      ? (undefined as unknown as Window)
                      : (document.querySelector(".ant-layout-content") as HTMLElement | null) || window,
                }
              : false
          }
          loading={loading}
          columns={columns}
          dataSource={tableRows}
          onChange={handleTableChange}
          rowClassName={(row) =>
            row.isGroupSummary ? orderStyles.groupRow : row.isGroupChild ? orderStyles.childRow : ""
          }
          expandable={
            isGlobal && !compact && viewMode === "contract"
              ? {
                  expandedRowKeys,
                  onExpandedRowsChange: (keys) => setExpandedRowKeys(keys),
                }
              : undefined
          }
          scroll={{ x: scrollX }}
          pagination={
            !compact
              ? total > 0
                ? {
                    current: page,
                    pageSize,
                    total,
                    size: "small",
                    showSizeChanger: true,
                    pageSizeOptions: [10, 20, 50, 100],
                    showTotal: (value) => t("共 {n} 条", { n: value }),
                  }
                : false
              : total > pageSize
                ? {
                    current: page,
                    pageSize,
                    total,
                    size: "small",
                    showSizeChanger: false,
                    showTotal: (value) => t("共 {n} 条", { n: value }),
                  }
                : false
          }
          locale={{
            emptyText: (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("暂无订单")}>
                {canEdit ? <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{t("新建订单")}</Button> : null}
              </Empty>
            ),
          }}
        />
      </div>

      <Modal
        title={`${editing ? t("编辑订单") : t("新建订单")}${customerName ? ` · ${customerName}` : ""}`}
        open={modalOpen}
        centered
        width={880}
        okText={t("保存")}
        cancelText={t("取消")}
        confirmLoading={saving}
        onOk={() => void submit()}
        onCancel={() => setModalOpen(false)}
        destroyOnHidden
        styles={{ body: { maxHeight: "calc(100vh - 190px)", overflowY: "scroll", paddingRight: 4 } }}
      >
        <Form
          form={form}
          layout="horizontal"
          labelCol={{ flex: "126px" }}
          wrapperCol={{ flex: "auto" }}
          requiredMark={false}
          preserve={false}
          initialValues={initialValues}
        >
          <div className={resStyles.formGrid}>
            <div className={`${resStyles.fieldFull} ${resStyles.sectionTitle}`}>{t("订单信息")}</div>
            {isGlobal ? (
              <Form.Item name="customerId" label={t("客户名称")} rules={[{ required: true, message: t("{label}不能为空", { label: t("客户名称") }) }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={customers.map((item) => ({ value: item.id, label: item.name }))}
                  placeholder={t("请选择{label}", { label: t("客户名称") })}
                />
              </Form.Item>
            ) : null}
            <Form.Item name="orderDate" label={t("合同日期")} rules={[{ required: true, message: t("{label}不能为空", { label: t("合同日期") }) }]}>
              <DatePicker style={{ width: "100%" }} format="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="productId" label={t("产品")} rules={[{ required: true, message: t("{label}不能为空", { label: t("产品") }) }]}>
              <Select showSearch optionFilterProp="label" options={productOptions} placeholder={t("请选择{label}", { label: t("产品") })} />
            </Form.Item>
            <Form.Item name="productionBase" label={t("供应基地")}>
              <DictSelect
                dictType="production_base"
                items={productionBases}
                canCreate={isAdmin}
                allowClear
                placeholder={t("请选择{label}", { label: t("供应基地") })}
                onCreated={(item) => setProductionBases((prev) => (prev.some((existing) => existing.code === item.code) ? prev : [...prev, item]))}
              />
            </Form.Item>
            <Form.Item name="currency" label={t("合同性质(币种)")}>
              <Select options={[...CURRENCY_OPTIONS]} />
            </Form.Item>
            <Form.Item name="orderNature" label={t("订单性质")}>
              <DictSelect
                dictType="order_nature"
                items={orderNatures}
                canCreate={isAdmin}
                allowClear
                placeholder={t("请选择{label}", { label: t("订单性质") })}
                onCreated={(item) => setOrderNatures((prev) => (prev.some((existing) => existing.code === item.code) ? prev : [...prev, item]))}
              />
            </Form.Item>
            <Form.Item name="quantity" label={t("数量（吨）")} rules={[{ required: true, message: t("{label}不能为空", { label: t("数量（吨）") }) }]}>
              <InputNumber style={{ width: "100%" }} min={0} step={0.1} precision={3} />
            </Form.Item>
            <Form.Item name="price" label={t("单价")}>
              <InputNumber style={{ width: "100%" }} min={0} precision={2} />
            </Form.Item>
            <Form.Item name="status" label={t("状态")} rules={[{ required: true, message: t("{label}不能为空", { label: t("状态") }) }]}>
              <Select options={orderStatuses} />
            </Form.Item>
            <Form.Item name="pic" label={t("P.I.C")}>
              <Input maxLength={60} placeholder={t("表格里 P.I.C 那一列，填名字即可")} />
            </Form.Item>
            <Form.Item name="orderNo" label={t("订单编号")}><Input placeholder={t("留空自动生成")} /></Form.Item>
            {isAdmin ? (
              <Form.Item name="ownerId" label={t("负责人")}>
                <Select showSearch optionFilterProp="label" options={users.map((item) => ({ value: item.id, label: item.name }))} />
              </Form.Item>
            ) : null}
            <div className={`${resStyles.fieldFull} ${resStyles.sectionTitle}`}>{t("履约与单据")}</div>
            <Form.Item name="destination" label={t("港口")}><Input /></Form.Item>
            <Form.Item name="tradeTerms" label={t("付款条款")}><Input placeholder={t("如 CIF、CFR、FOB")} /></Form.Item>
            <Form.Item name="paymentMethod" label={t("付款方式")}><Input placeholder={t("如 TT AD、LC 90D")} /></Form.Item>
            <Form.Item name="lcTtDate" label={t("付款日期")}><DatePicker style={{ width: "100%" }} format="YYYY-MM-DD" /></Form.Item>
            <Form.Item name="actualShipmentDate" label={t("ETD")}><DatePicker style={{ width: "100%" }} format="YYYY-MM-DD" /></Form.Item>
            <Form.Item name="expectedArrivalDate" label={t("ETA")}><DatePicker style={{ width: "100%" }} format="YYYY-MM-DD" /></Form.Item>
            <Form.Item name="contractNo" label={t("合同号码")}><Input /></Form.Item>
            <Form.Item name="invoiceNo" label={t("发票号码")}><Input /></Form.Item>
            <Form.Item name="shipmentMonth" label={t("出货月份")}><DatePicker style={{ width: "100%" }} picker="month" format="YYYY-MM" /></Form.Item>
            <Form.Item className={resStyles.fieldFull} name="notes" label={t("备注")}>
              <Input.TextArea rows={3} showCount maxLength={2000} />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Drawer
        title={detail ? String(detail.contractNo || detail.orderNo || t("订单详情")) : t("订单详情")}
        size={720}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        extra={canEdit && detail?.canEdit !== 0 && detail ? (
          <Button icon={<EditOutlined />} onClick={() => { const row = detail; setDetail(null); openEdit(row); }}>{t("编辑")}</Button>
        ) : null}
      >
        {detail ? (
          <>
            <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
              <Descriptions.Item label={t("客户名称")}>{customerName ?? text(detail, "customerName")}</Descriptions.Item>
              <Descriptions.Item label={t("状态")}><StatusTag value={String(detail.status)} /></Descriptions.Item>
              <Descriptions.Item label={t("合同日期")}>{text(detail, "orderDate")}</Descriptions.Item>
              <Descriptions.Item label={t("产品")}>{detail.grade ? `${detail.className} / ${detail.grade}` : "-"}</Descriptions.Item>
              <Descriptions.Item label={t("供应基地")}>{detail.productionBase ? dictLabelOf(productionBases, String(detail.productionBase), locale) : "-"}</Descriptions.Item>
              <Descriptions.Item label={t("合同性质(币种)")}>{formatCurrency(detail.currency) || "-"}</Descriptions.Item>
              <Descriptions.Item label={t("订单性质")}>{detail.orderNature ? dictLabelOf(orderNatures, String(detail.orderNature), locale) : "-"}</Descriptions.Item>
              <Descriptions.Item label={t("应用方向")}>{text(detail, "application")}</Descriptions.Item>
              <Descriptions.Item label={t("数量（吨）")}>{formatQuantity(detail.quantity)}</Descriptions.Item>
              <Descriptions.Item label={t("单价")}>{formatMoneyWithCurrency(detail.price, detail.currency)}</Descriptions.Item>
              <Descriptions.Item label={t("金额")}>{formatMoneyWithCurrency(detail.amount, detail.currency)}</Descriptions.Item>
              <Descriptions.Item label={t("港口")}>{text(detail, "destination")}</Descriptions.Item>
              <Descriptions.Item label={t("付款条款")}>{text(detail, "tradeTerms")}</Descriptions.Item>
              <Descriptions.Item label={t("付款方式")}>{text(detail, "paymentMethod")}</Descriptions.Item>
              <Descriptions.Item label={t("付款日期")}>{text(detail, "lcTtDate")}</Descriptions.Item>
              <Descriptions.Item label={t("ETD")}>{text(detail, "actualShipmentDate")}</Descriptions.Item>
              <Descriptions.Item label={t("ETA")}>{text(detail, "expectedArrivalDate")}</Descriptions.Item>
              <Descriptions.Item label={t("合同号码")}>{text(detail, "contractNo")}</Descriptions.Item>
              <Descriptions.Item label={t("发票号码")}>{text(detail, "invoiceNo")}</Descriptions.Item>
              <Descriptions.Item label={t("P.I.C")}>{text(detail, "pic")}</Descriptions.Item>
              <Descriptions.Item label={t("出货月份")}>{text(detail, "shipmentMonth")}</Descriptions.Item>
              <Descriptions.Item label={t("订单编号")}>{text(detail, "orderNo")}</Descriptions.Item>
              <Descriptions.Item label={t("负责人")}>{text(detail, "ownerName")}</Descriptions.Item>
            </Descriptions>
            <h3 className={resStyles.detailSectionTitle}>{t("备注")}</h3>
            <p className={resStyles.preWrap}>{text(detail, "notes")}</p>
          </>
        ) : null}
      </Drawer>
    </section>
  );
}
