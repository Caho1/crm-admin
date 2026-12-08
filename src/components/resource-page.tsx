"use client";

import {
  AppstoreOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  TableOutlined,
} from "@ant-design/icons";
import {
  App,
  Button,
  Checkbox,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Popover,
  Segmented,
  Select,
  Table,
  Tag,
  Tooltip,
  type TableProps,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TranslateVars } from "@/lib/i18n";
import { showFormValidationError, setServerFormErrors } from "@/lib/form-errors";
import { formatMaterialModels } from "@/lib/material-models";
import { apiFetch } from "@/lib/client-fetch";
import { dictLabel, dictLabelOf, type DictItem, type DictType } from "@/lib/dicts";
import { useIsMobile } from "@/lib/use-is-mobile";
import {
  FormValuesReset,
  ResourceFormFields,
  buildCustomerFields,
  customerFormValues,
  customerStatusOptions,
  emptyLookups,
  type Field,
  type Lookups,
  type Option,
} from "./customer-form";
import { useLocale } from "./providers";
import { useCurrentUser } from "./user-context";
import { StatusTag } from "./status-tag";
import { AttachmentsField } from "./product-attachments";
import styles from "./resource-page.module.css";

export type ResourceKind = "customers" | "products";

/** 客户的两位跟进人合成一串显示：只有一位时就显示一位 */
export function picText(record: Record<string, unknown>) {
  return [record.pic, record.pic2].map((value) => String(value ?? "").trim()).filter(Boolean).join("、");
}

type RowData = Record<string, unknown> & { id: number; canEdit?: number };
type Column = {
  key: string;
  title: string;
  dataIndex?: string;
  width?: number;
  ellipsis?: boolean;
  align?: "left" | "center" | "right";
  fixed?: "left" | "right";
  sortKey?: string;
  defaultHidden?: boolean;
  locked?: boolean;
  kind?: "primary" | "status" | "product" | "money" | "date" | "number" | "quantity" | "dict" | "competitors" | "pic" | "bases";
  dictType?: DictType;
  classField?: string;
  currencyField?: string;
};
/**
 * 列表筛选下拉：选项要么来自标签字典（dictType），
 * 要么来自库里实际录入过的值（source，如手填的行业）
 */
type DictFilter = { key: string; placeholder: string; dictType?: DictType; source?: "industries" | "products"; wide?: boolean };
// 栏目名由 AppShell 顶栏统一展示，Config 不再带 title
type Config = {
  endpoint: string;
  createLabel: string;
  editLabel: string;
  searchPlaceholder: string;
  filterKey?: string;
  filterPlaceholder?: string;
  filterOptions?: Option[];
  dictFilters?: DictFilter[];
  adminWriteOnly?: boolean;
  columns: Column[];
  fields: Field[];
  defaults: (userId: number) => Record<string, unknown>;
};

type TFn = (text: string, vars?: TranslateVars) => string;

const VIEW_STORAGE_KEY = "crm_customers_view_v2";
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

const DEFAULT_VISIBLE_KEYS: Record<ResourceKind, string[]> = {
  customers: [
    "name",
    "shortName",
    "category",
    "materialModels",
    "industry",
    "location",
    "pic",
    "orderCount",
    "totalQuantity",
    "latestOrderDate",
    "latestVisitDate",
    "status",
  ],
  products: [
    "className",
    "grade",
    "application",
    "commonBases",
    "customerCount",
    "orderCount",
    "totalQuantity",
    "latestPrice",
    "competitors",
    "status",
  ],
};

const ALL_COLUMN_KEYS: Record<ResourceKind, string[]> = {
  customers: [...DEFAULT_VISIBLE_KEYS.customers, "id", "nameEn", "ownerName", "memberNames"],
  products: [...DEFAULT_VISIBLE_KEYS.products, "brand", "supplier"],
};

const LOCKED_COLUMN_KEYS: Record<ResourceKind, string[]> = {
  customers: ["name"],
  products: ["grade"],
};

// 配置随语言重建：所有标题、列名、字段名、占位符在这里统一翻译
function buildConfigs(t: TFn): Record<ResourceKind, Config> {
  const customerStatuses = customerStatusOptions(t);

  return {
    customers: {
      endpoint: "/api/customers",
      createLabel: t("新建客户"),
      editLabel: t("编辑客户"),
      searchPlaceholder: t("材料型号、名称、简称、跟进人、负责人、联系人、地址、分类、行业"),
      filterKey: "status",
      filterPlaceholder: t("客户状态"),
      filterOptions: customerStatuses,
      dictFilters: [
        { key: "category", dictType: "customer_category", placeholder: t("全部分类") },
        { key: "industry", source: "industries", placeholder: t("全部行业") },
        // 按型号找客户：同时覆盖「买过该型号」和「客户档案里已关联在用/开发中」的潜客
        { key: "productId", source: "products", placeholder: t("按型号筛选"), wide: true },
      ],
      columns: [
        { key: "name", title: t("客户名称"), dataIndex: "name", width: 190, kind: "primary", align: "left", fixed: "left", ellipsis: true, sortKey: "name", locked: true },
        { key: "shortName", title: t("简称"), dataIndex: "shortName", width: 110, align: "left", ellipsis: true },
        { key: "category", title: t("客户分类"), dataIndex: "category", width: 96, kind: "dict", dictType: "customer_category", align: "center" },
        { key: "materialModels", title: t("使用材料型号"), dataIndex: "materialModels", width: 190, align: "left", ellipsis: true },
        { key: "industry", title: t("行业"), dataIndex: "industry", width: 110, align: "left", ellipsis: true },
        { key: "location", title: t("国家 / 地区"), width: 125, align: "left", ellipsis: true },
        // 跟进人是表里 P.I.C 那一列的名字，跟系统账号无关；负责人才是系统用户。
        // 两位跟进人合成一列显示，避免第二列大部分是空的
        { key: "pic", title: t("跟进人 (P.I.C)"), width: 110, ellipsis: true, kind: "pic", align: "left" },
        { key: "orderCount", title: t("订单数"), dataIndex: "orderCount", width: 82, kind: "number", align: "right", sortKey: "orderCount" },
        { key: "totalQuantity", title: t("累计吨数"), dataIndex: "totalQuantity", width: 96, kind: "quantity", align: "right", sortKey: "totalQuantity" },
        { key: "latestOrderDate", title: t("最近下单"), dataIndex: "latestOrderDate", width: 120, kind: "date", align: "center", sortKey: "latestOrderDate" },
        { key: "latestVisitDate", title: t("最近拜访"), dataIndex: "latestVisitDate", width: 120, kind: "date", align: "center", sortKey: "latestVisitDate" },
        { key: "status", title: t("状态"), dataIndex: "status", width: 88, kind: "status", align: "center" },
        // 默认隐藏，可在「列设置」按需勾选显示
        { key: "id", title: t("客户编号"), dataIndex: "id", width: 92, kind: "number", align: "right", sortKey: "id", defaultHidden: true },
        { key: "nameEn", title: t("英文名称"), dataIndex: "nameEn", width: 180, align: "left", ellipsis: true, defaultHidden: true },
        { key: "ownerName", title: t("负责人"), dataIndex: "ownerName", width: 100, align: "left", ellipsis: true, defaultHidden: true },
        { key: "memberNames", title: t("协作人"), dataIndex: "memberNames", width: 110, align: "left", ellipsis: true, defaultHidden: true },
      ],
      // 字段配置与客户详情页的编辑弹窗共用，见 customer-form.tsx
      fields: buildCustomerFields(t),
      defaults: (userId) => ({ status: "potential", ownerId: userId, memberIds: [], contacts: [], materials: [] }),
    },
    products: {
      endpoint: "/api/products",
      createLabel: t("新建产品"),
      editLabel: t("编辑产品"),
      searchPlaceholder: t("产品大类、型号/牌号、品牌、供应商、竞争型号"),
      filterKey: "status",
      filterPlaceholder: t("产品状态"),
      filterOptions: [{ label: t("启用"), value: "active" }, { label: t("停用"), value: "inactive" }],
      adminWriteOnly: true,
      dictFilters: [
        { key: "className", dictType: "product_class", placeholder: t("全部大类") },
        { key: "productionBase", dictType: "production_base", placeholder: t("供应基地") },
      ],
      columns: [
        { key: "className", title: t("分类"), dataIndex: "className", width: 84, kind: "dict", dictType: "product_class", align: "center", fixed: "left", sortKey: "className" },
        { key: "grade", title: t("型号"), dataIndex: "grade", width: 150, kind: "primary", align: "left", fixed: "left", sortKey: "grade", locked: true },
        { key: "application", title: t("应用方向"), dataIndex: "application", width: 180, align: "left", ellipsis: true },
        { key: "commonBases", title: t("常供基地"), dataIndex: "commonBases", width: 130, kind: "bases", align: "center" },
        { key: "customerCount", title: t("成交客户"), dataIndex: "customerCount", width: 88, kind: "number", align: "right", sortKey: "customerCount" },
        { key: "orderCount", title: t("订单数"), dataIndex: "orderCount", width: 80, kind: "number", align: "right", sortKey: "orderCount" },
        { key: "totalQuantity", title: t("累计吨数"), dataIndex: "totalQuantity", width: 100, kind: "quantity", align: "right", sortKey: "totalQuantity" },
        { key: "latestPrice", title: t("最近单价"), dataIndex: "latestPrice", width: 115, kind: "money", currencyField: "latestCurrency", align: "right", sortKey: "latestPrice" },
        { key: "competitors", title: t("竞争型号"), width: 190, kind: "competitors", align: "left" },
        { key: "status", title: t("状态"), dataIndex: "status", width: 80, kind: "status", align: "center", sortKey: "status" },
        // 默认隐藏，可在「列设置」按需勾选显示
        { key: "brand", title: t("品牌"), dataIndex: "brand", width: 120, align: "left", ellipsis: true, defaultHidden: true },
        { key: "supplier", title: t("供应商"), dataIndex: "supplier", width: 130, align: "left", ellipsis: true, defaultHidden: true },
      ],
      fields: [
        { name: "__basic", label: t("基本产品信息"), type: "section" },
        { name: "className", label: t("产品大类"), type: "select", dictType: "product_class", required: true },
        { name: "grade", label: t("型号 / 牌号（Grade）"), type: "input", required: true },
        { name: "brand", label: t("品牌"), type: "input" },
        { name: "supplier", label: t("供应商"), type: "input" },
        { name: "status", label: t("产品状态"), type: "select", required: true, options: [{ label: t("启用"), value: "active" }, { label: t("停用"), value: "inactive" }] },
        { name: "application", label: t("产品用途"), type: "textarea", rows: 3, full: true, maxLength: 500 },
        { name: "notes", label: t("备注"), type: "textarea", rows: 3, full: true, maxLength: 2000 },
        { name: "competitors", label: t("竞争型号对比"), type: "competitors", full: true },
        { name: "attachments", label: t("附件"), type: "attachments", full: true },
      ],
      defaults: () => ({ status: "active", competitors: [] }),
    },
  };
}

/** 列表筛选下拉的选项：标签字典 / 产品型号 / 库里录过的行业，三种来源各自成型 */
function filterOptionsFor(item: DictFilter, lookups: Lookups, t: TFn, locale: string): Option[] {
  if (item.dictType) {
    return (lookups.dicts?.[item.dictType] || []).map((option) => ({ value: option.code, label: dictLabel(option, locale) }));
  }
  // 型号筛选存产品 id（统一按字符串放进 dictFilter）；停用型号也留着，历史订单还挂在上面
  if (item.source === "products") {
    return (lookups.products || []).map((product) => ({
      value: String(product.id),
      label: (product.label || `${product.className} / ${product.grade}`) + (product.status === "inactive" ? `（${t("已停用")}）` : ""),
    }));
  }
  return (lookups.industries || []).map((value) => ({ value, label: value }));
}

function formatNumber(value: unknown, maxDecimals = 2) {
  if (value === null || value === undefined || value === "") return "-";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "-";
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: maxDecimals }).format(numeric);
}

function formatQuantity(value: unknown) {
  return formatNumber(value, 3);
}

function formatCurrency(value: unknown) {
  const code = String(value || "").trim().toUpperCase();
  if (!code) return "";
  return code === "CNY" ? "RMB" : code;
}

function formatMoney(value: unknown, currency: unknown) {
  if (value === null || value === undefined || value === "") return "-";
  const numeric = formatNumber(value, 2);
  if (numeric === "-") return "-";
  const unit = formatCurrency(currency);
  return unit ? `${numeric} ${unit}` : numeric;
}

function normalizeBases(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/[,，、]/).map((item) => item.trim()).filter(Boolean);
  return [];
}

function getStickyContainer(): HTMLElement | Window {
  if (typeof window === "undefined") return undefined as unknown as Window;
  return (document.querySelector(".ant-layout-content") as HTMLElement | null) || window;
}

export function ResourcePage({ resource }: { resource: ResourceKind }) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const configs = useMemo(() => buildConfigs(t), [t]);
  const config = configs[resource];
  const user = useCurrentUser();
  const isMobile = useIsMobile();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [rows, setRows] = useState<RowData[]>([]);
  const [lookups, setLookups] = useState<Lookups>(emptyLookups);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string | undefined>();
  // 标签筛选统一放一个 map 里：新增一类标签筛选不用再加一个 useState
  const [dictFilter, setDictFilter] = useState<Record<string, string | undefined>>({});
  const [sortBy, setSortBy] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();
  // 表格 / 卡片视图切换：只有客户列表提供卡片视图，默认类 Excel 表格视图，切换后的选择记在 localStorage
  const supportsCards = resource === "customers";
  const [view, setView] = useState<"list" | "card">("list");
  useEffect(() => {
    if (!supportsCards) return;
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "card" || saved === "list") setView(saved);
    } catch {
      // 忽略受限存储环境
    }
  }, [supportsCards]);
  const changeView = (next: "list" | "card") => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // 忽略受限存储环境
    }
  };

  // 「列设置」显隐配置，按资源持久化在 localStorage
  const columnStorageKey = `crm_table_columns_v1_${resource}`;
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<string[]>(() => DEFAULT_VISIBLE_KEYS[resource]);
  useEffect(() => {
    const defaults = DEFAULT_VISIBLE_KEYS[resource];
    const allowed = new Set(ALL_COLUMN_KEYS[resource]);
    const locked = LOCKED_COLUMN_KEYS[resource];
    try {
      const raw = window.localStorage.getItem(columnStorageKey);
      if (!raw) {
        setVisibleColumnKeys(defaults);
        return;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        setVisibleColumnKeys(defaults);
        return;
      }
      const next = new Set(parsed.filter((item): item is string => typeof item === "string" && allowed.has(item)));
      for (const key of locked) next.add(key);
      setVisibleColumnKeys(ALL_COLUMN_KEYS[resource].filter((key) => next.has(key)));
    } catch {
      setVisibleColumnKeys(defaults);
    }
  }, [columnStorageKey, resource]);

  const toggleColumn = (key: string, checked: boolean) => {
    if (LOCKED_COLUMN_KEYS[resource].includes(key)) return;
    setVisibleColumnKeys((prev) => {
      const nextSet = new Set(prev);
      if (checked) nextSet.add(key);
      else nextSet.delete(key);
      const next = ALL_COLUMN_KEYS[resource].filter((item) => nextSet.has(item));
      try {
        window.localStorage.setItem(columnStorageKey, JSON.stringify(next));
      } catch {
        // 忽略受限存储环境
      }
      return next;
    });
  };

  const resetColumns = () => {
    setVisibleColumnKeys(DEFAULT_VISIBLE_KEYS[resource]);
    try {
      window.localStorage.removeItem(columnStorageKey);
    } catch {
      // 忽略受限存储环境
    }
  };

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RowData | null>(null);
  const [viewingProduct, setViewingProduct] = useState<RowData | null>(null);
  const [initialValues, setInitialValues] = useState<Record<string, unknown>>({});
  const createHandled = useRef(false);
  const loadSeq = useRef(0);
  const canWrite = !config.adminWriteOnly || user.role === "admin";

  const loadLookups = useCallback(async () => {
    try {
      const response = await apiFetch("/api/lookups");
      const payload = await response.json();
      if (response.ok) setLookups(payload.data);
    } catch {
      message.error(t("基础数据加载失败"));
    }
  }, [message, t]);

  const loadRows = useCallback(async () => {
    // 序号防竞态：筛选连续变化时只采纳最后一次请求的结果
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (query) params.set("q", query);
      if (filter && config.filterKey) params.set(config.filterKey, filter);
      for (const [key, value] of Object.entries(dictFilter)) if (value) params.set(key, value);
      if (sortBy && sortOrder) {
        params.set("sortBy", sortBy);
        params.set("sortOrder", sortOrder);
      }
      const response = await apiFetch(`${config.endpoint}?${params}`);
      const payload = await response.json();
      if (seq !== loadSeq.current) return;
      if (!response.ok) throw new Error(payload.error?.message || "数据加载失败");
      setRows(payload.data);
      setTotal(payload.meta?.total || 0);
    } catch (error) {
      if (seq === loadSeq.current) message.error(t(error instanceof Error ? error.message : "数据加载失败"));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [config.endpoint, config.filterKey, dictFilter, filter, message, page, pageSize, query, sortBy, sortOrder, t]);

  useEffect(() => {
    void loadLookups();
  }, [loadLookups]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  // 搜索输入 350ms 防抖自动触发；Enter / 搜索按钮仍可立即搜索
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim();
      if (next !== query) {
        setQuery(next);
        setPage(1);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput, query]);

  const customersExportHref = useMemo(() => {
    if (resource !== "customers") return "";
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (filter && config.filterKey) params.set(config.filterKey, filter);
    for (const [key, value] of Object.entries(dictFilter)) if (value) params.set(key, value);
    const qs = params.toString();
    return qs ? `/api/data/customers-export?${qs}` : "/api/data/customers-export";
  }, [config.filterKey, dictFilter, filter, query, resource]);

  const openCreate = useCallback(() => {
    if (config.adminWriteOnly && user.role !== "admin") return;
    setEditing(null);
    setInitialValues(config.defaults(user.id));
    setModalOpen(true);
  }, [config, user.id, user.role]);

  useEffect(() => {
    if (!createHandled.current && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("create") === "1") {
      createHandled.current = true;
      // 清掉 create=1，避免刷新页面时再次弹出新建框
      window.history.replaceState(null, "", window.location.pathname);
      openCreate();
    }
  }, [openCreate]);

  const normalizeForForm = (record: RowData) => {
    const values = { ...record };
    for (const field of config.fields) {
      if (field.type === "date" && values[field.name]) values[field.name] = dayjs(String(values[field.name]));
      if (field.type === "month" && values[field.name]) values[field.name] = dayjs(`${values[field.name]}-01`);
    }
    return values;
  };

  const openEdit = async (record: RowData) => {
    if (!canWrite) return;
    let values: RowData = record;
    if (resource === "customers") {
      try {
        const response = await apiFetch(`/api/customers/${record.id}`);
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error?.message || "客户详情加载失败");
        values = customerFormValues(payload.data) as RowData;
      } catch (error) {
        message.error(t(error instanceof Error ? error.message : "客户详情加载失败"));
        return;
      }
    }
    setEditing(record);
    setInitialValues(normalizeForForm(values));
    setModalOpen(true);
  };

  // 客户详情改为独立子页，点击客户名 / 查看均跳转 /customers/[id]
  const viewCustomer = (record: RowData) => {
    router.push(`/customers/${record.id}`);
  };

  const submit = async () => {
    if (!canWrite) return;
    try {
      const values = await form.validateFields();
      const payload = { ...values };
      for (const field of config.fields) {
        const value = payload[field.name] as Dayjs | undefined;
        if (field.type === "date") payload[field.name] = value ? value.format("YYYY-MM-DD") : null;
        if (field.type === "month") payload[field.name] = value ? value.format("YYYY-MM") : null;
      }
      setSaving(true);
      const response = await apiFetch(editing ? `${config.endpoint}/${editing.id}` : config.endpoint, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.error?.fields) {
          setServerFormErrors(form, result.error.fields, t);
        }
        throw new Error(result.error?.message || "保存失败");
      }
      message.success(editing ? t("保存成功") : t("创建成功"));
      setModalOpen(false);
      await Promise.all([loadRows(), loadLookups()]);
    } catch (error) {
      if (showFormValidationError(form, error)) message.error(t("请检查红色提示的必填项或输入格式"));
      else if (error instanceof Error && error.message) message.error(t(error.message));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (record: RowData) => {
    try {
      const response = await apiFetch(`${config.endpoint}/${record.id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || "删除失败");
      message.success(resource === "products" ? t("产品已停用") : t("记录已删除"));
      // 删掉当前页最后一条时自动回退一页，避免停留在空白页
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else await loadRows();
    } catch (error) {
      message.error(t(error instanceof Error ? error.message : "删除失败"));
    }
  };

  // 删除确认里带上业务标识（订单号 / 报告编号 / 名称），防止误删
  const recordLabel = (record: RowData) => {
    if (resource === "products") return [record.className, record.grade].filter(Boolean).join(" / ");
    return String(record.name || record.id);
  };

  // 选中型号筛选后，接口会额外下发该型号的订单笔数 / 数量 / 最近下单日期，
  // 列表和卡片都把它显出来，省得再点进客户订单页数一遍
  const productFilterId = resource === "customers" ? dictFilter.productId : undefined;
  const productUsageText = (record: RowData) => {
    const count = Number(record.productOrderCount || 0);
    if (!count) return "";
    const quantity = Number(record.productQuantity || 0);
    return `${t("{n} 笔", { n: count })} · ${t("{n} MT", { n: formatQuantity(quantity) })}`;
  };

  const visibleKeySet = useMemo(() => new Set(visibleColumnKeys), [visibleColumnKeys]);
  const activeColumns = useMemo(
    () => config.columns.filter((column) => visibleKeySet.has(column.key)),
    [config.columns, visibleKeySet],
  );

  const handleTableChange: TableProps<RowData>["onChange"] = (pagination, _filters, sorter) => {
    const singleSorter = Array.isArray(sorter) ? sorter[0] : sorter;
    let nextSortBy = sortBy;
    let nextSortOrder = sortOrder;
    if (singleSorter) {
      if (singleSorter.order === "ascend" || singleSorter.order === "descend") {
        const candidate = String(singleSorter.columnKey || singleSorter.field || "");
        const matched = config.columns.find((column) => column.key === candidate || column.dataIndex === candidate);
        nextSortBy = matched?.sortKey;
        nextSortOrder = nextSortBy ? (singleSorter.order === "ascend" ? "asc" : "desc") : undefined;
      } else {
        nextSortBy = undefined;
        nextSortOrder = undefined;
      }
    }
    const sortChanged = nextSortBy !== sortBy || nextSortOrder !== sortOrder;
    const nextPageSize = pagination.pageSize || pageSize;
    const sizeChanged = nextPageSize !== pageSize;
    const nextPage = pagination.current || 1;
    if (sortChanged) {
      setSortBy(nextSortBy);
      setSortOrder(nextSortOrder);
      setPage(1);
      if (sizeChanged) setPageSize(nextPageSize);
      return;
    }
    if (sizeChanged) {
      setPageSize(nextPageSize);
      setPage(1);
      return;
    }
    if (nextPage !== page) setPage(nextPage);
  };

  const handleDictCreated = useCallback((type: DictType, item: DictItem) => {
    setLookups((prev) => {
      const current = prev.dicts?.[type] || [];
      if (current.some((existing) => existing.code === item.code)) return prev;
      return {
        ...prev,
        dicts: {
          ...prev.dicts,
          [type]: [...current, item],
        },
      };
    });
  }, []);

  const tableColumns: TableProps<RowData>["columns"] = (() => {
    const columns: TableProps<RowData>["columns"] = activeColumns.map((column) => ({
      title: column.title,
      dataIndex: column.dataIndex,
      key: column.key,
      width: column.width,
      ellipsis: column.ellipsis,
      align: column.align ?? (column.kind === "money" || column.kind === "number" || column.kind === "quantity" ? "right" : "left"),
      fixed: isMobile ? undefined : column.fixed,
      sorter: Boolean(column.sortKey),
      sortOrder: column.sortKey && sortBy === column.sortKey ? (sortOrder === "asc" ? "ascend" : "descend") : null,
      render: (value: unknown, record: RowData) => {
        if (column.dataIndex === "materialModels") {
          const text = formatMaterialModels([record.linkedMaterialModels, value].filter(Boolean).join(", "));
          return text || <span className={styles.muted}>-</span>;
        }
        if (column.kind === "pic") {
          const text = picText(record);
          return text || <span className={styles.muted}>-</span>;
        }
        if (column.key === "location") {
          const location = [record.country, record.region].filter(Boolean).join(" / ");
          return location || <span className={styles.muted}>-</span>;
        }
        if (column.kind === "primary") {
          if (resource === "customers") {
            const label = String(value || "-");
            return (
              <span className={styles.primaryCell} title={label} onClick={() => viewCustomer(record)}>
                {label}
              </span>
            );
          }
          return (
            <Button type="link" className={styles.primaryCell} onClick={() => setViewingProduct(record)}>
              {String(value || "-")}
            </Button>
          );
        }
        if (column.kind === "status") {
          const statusValue = String(value || "");
          const label = config.filterOptions?.find((option) => option.value === statusValue)?.label;
          return <StatusTag value={statusValue} label={label} />;
        }
        if (column.kind === "dict") {
          const code = String(value || "");
          if (!code) return <span className={styles.muted}>-</span>;
          return <Tag>{dictLabelOf(column.dictType ? lookups.dicts?.[column.dictType] : undefined, code, locale)}</Tag>;
        }
        if (column.kind === "bases") {
          const bases = normalizeBases(value);
          if (!bases.length) return <span className={styles.muted}>-</span>;
          const labels = bases.map((code) => ({
            code,
            label: dictLabelOf(lookups.dicts?.production_base, code, locale),
          }));
          return (
            <Tooltip title={labels.map((item) => item.label).join("、")}>
              <span className={styles.bases}>
                {labels.slice(0, 2).map((item) => <Tag key={item.code} color="blue">{item.label}</Tag>)}
                {labels.length > 2 ? <span className={styles.muted}>+{labels.length - 2}</span> : null}
              </span>
            </Tooltip>
          );
        }
        if (column.kind === "competitors") {
          // 竞品可能有几十条，列表只出前 3 条，其余折成「+N」，完整清单在编辑弹窗里
          const items = (record.competitors as Array<{ id: number; grade: string; manufacturer: string }> | undefined) || [];
          if (!items.length) return <span className={styles.muted}>-</span>;
          const label = (item: { grade: string; manufacturer: string }) =>
            item.manufacturer ? `${item.grade}（${item.manufacturer}）` : item.grade;
          return (
            <Tooltip title={items.map(label).join("、")}>
              <span className={styles.competitors}>
                {items.slice(0, 3).map((item) => <Tag key={item.id}>{label(item)}</Tag>)}
                {items.length > 3 ? <span className={styles.muted}>+{items.length - 3}</span> : null}
              </span>
            </Tooltip>
          );
        }
        if (column.kind === "product") {
          if (!record.grade) return <span className={styles.muted}>-</span>;
          return <span className={styles.product}><span className={styles.productClass}>{String(record.className)}</span>{String(record.grade)}</span>;
        }
        if (column.kind === "money") {
          const formatted = formatMoney(value, column.currencyField ? record[column.currencyField] : undefined);
          return formatted === "-" ? <span className={styles.muted}>-</span> : <span className={styles.money}>{formatted}</span>;
        }
        if (column.kind === "quantity") {
          const formatted = formatQuantity(value);
          if (formatted === "-") return <span className={styles.muted}>-</span>;
          return <span className={Number(value) === 0 ? `${styles.money} ${styles.muted}` : styles.money}>{formatted}</span>;
        }
        if (column.kind === "number") {
          const formatted = formatNumber(value);
          if (formatted === "-") return <span className={styles.muted}>-</span>;
          return <span className={Number(value) === 0 ? `${styles.money} ${styles.muted}` : styles.money}>{formatted}</span>;
        }
        if (column.kind === "date") return value ? <span className={styles.nowrap}>{String(value)}</span> : <span className={styles.muted}>-</span>;
        return value === null || value === undefined || value === "" ? <span className={styles.muted}>-</span> : String(value);
      },
    }));
    if (productFilterId) {
      columns.push({
        title: t("该型号"),
        key: "productUsage",
        width: 210,
        align: "center",
        render: (_value, record) => {
          const text = productUsageText(record);
          if (!text) return <Tag color="cyan">{t("在用 / 开发中")}</Tag>;
          return (
            <span className={styles.nowrap}>
              <Tag color="blue">{text}</Tag>
              {record.productLastOrderDate ? <span className={styles.muted}>{String(record.productLastOrderDate)}</span> : null}
            </span>
          );
        },
      });
    }
    if (canWrite || resource === "customers" || resource === "products") {
      columns.push({
        title: t("操作"),
        key: "actions",
        fixed: isMobile ? undefined : "right",
        align: "center",
        width: 104,
        render: (_value, record) => (
          <div className={styles.rowActions}>
            {resource === "customers" ? (
              <Tooltip title={t("查看客户 360")}><Button type="text" size="small" icon={<EyeOutlined />} aria-label={t("查看")} onClick={() => viewCustomer(record)} /></Tooltip>
            ) : resource === "products" ? (
              <Tooltip title={t("查看")}><Button type="text" size="small" icon={<EyeOutlined />} aria-label={t("查看")} onClick={() => setViewingProduct(record)} /></Tooltip>
            ) : null}
            {canWrite && record.canEdit !== 0 ? (
              <Tooltip title={t("编辑")}><Button type="text" size="small" icon={<EditOutlined />} aria-label={t("编辑")} onClick={() => void openEdit(record)} /></Tooltip>
            ) : null}
            {canWrite && record.canEdit !== 0 ? (
              <Popconfirm title={resource === "products" ? t("确认停用该产品？") : t("确认删除「{name}」？", { name: recordLabel(record) })} okText={t("确认")} cancelText={t("取消")} onConfirm={() => void remove(record)}>
                <Tooltip title={resource === "products" ? t("停用") : t("删除")}><Button danger type="text" size="small" icon={<DeleteOutlined />} aria-label={t("删除")} /></Tooltip>
              </Popconfirm>
            ) : null}
          </div>
        ),
      });
    }
    return columns;
  })();

  const tableScrollX = useMemo(
    () => Math.max(900, activeColumns.reduce((sum, column) => sum + (column.width || 120), 0) + 110 + (productFilterId ? 210 : 0)),
    [activeColumns, productFilterId],
  );

  const columnSettingsContent = (
    <div className={styles.columnSettings}>
      <div className={styles.columnSettingsHeader}>
        <span>{t("显示列")}</span>
        <Button type="link" size="small" onClick={resetColumns} style={{ padding: 0, height: "auto" }}>
          {t("恢复默认")}
        </Button>
      </div>
      <div className={styles.columnSettingsList}>
        {config.columns.map((column) => (
          <div key={column.key} className={styles.columnSettingsItem}>
            <Checkbox
              checked={visibleKeySet.has(column.key)}
              disabled={Boolean(column.locked)}
              onChange={(event) => toggleColumn(column.key, event.target.checked)}
            >
              {column.title}
            </Checkbox>
          </div>
        ))}
      </div>
    </div>
  );

  const viewingProductBases = viewingProduct ? normalizeBases(viewingProduct.commonBases) : [];

  return (
    <div className={styles.page}>
      {/* 栏目名已由顶栏展示，这里只保留条数、导出与新建入口 */}
      <div className={styles.pageHeader}>
        <div className={styles.titleGroup}>
          <span className={styles.total}>{t("{n} 条", { n: total })}</span>
        </div>
        <div className={styles.actions}>
          {resource === "customers" ? (
            <Button icon={<DownloadOutlined />} href={customersExportHref}>
              {t("导出 Excel")}
            </Button>
          ) : null}
          {canWrite ? <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{config.createLabel}</Button> : null}
        </div>
      </div>
      <div className={styles.toolbar}>
        <Input.Search
          className={styles.search}
          allowClear
          value={searchInput}
          placeholder={config.searchPlaceholder}
          onChange={(event) => setSearchInput(event.target.value)}
          onSearch={(value) => { setQuery(value.trim()); setPage(1); }}
        />
        {config.filterOptions ? (
          <Select className={styles.filter} allowClear placeholder={config.filterPlaceholder} options={config.filterOptions} value={filter} onChange={(value) => { setFilter(value); setPage(1); }} />
        ) : null}
        {config.dictFilters?.map((item) => (
          <Select
            key={item.key}
            className={item.wide ? styles.filterWide : styles.filter}
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={item.placeholder}
            value={dictFilter[item.key]}
            options={filterOptionsFor(item, lookups, t, locale)}
            onChange={(value) => { setDictFilter((prev) => ({ ...prev, [item.key]: value })); setPage(1); }}
          />
        ))}
        <div className={styles.toolbarRight}>
          {!supportsCards || view === "list" ? (
            <Popover content={columnSettingsContent} trigger="click" placement="bottomRight">
              <Button icon={<SettingOutlined />}>{t("列设置")}</Button>
            </Popover>
          ) : null}
          <Tooltip title={t("刷新")}><Button icon={<ReloadOutlined />} aria-label={t("刷新")} onClick={() => void loadRows()} /></Tooltip>
          {supportsCards ? (
            <Segmented
              className={styles.viewSwitch}
              value={view}
              onChange={(value) => changeView(value as "list" | "card")}
              options={[
                { value: "list", icon: <TableOutlined />, label: t("表格"), title: t("列表视图") },
                { value: "card", icon: <AppstoreOutlined />, label: t("卡片"), title: t("卡片视图") },
              ]}
            />
          ) : null}
        </div>
      </div>
      {supportsCards && view === "card" ? (
        <section className={styles.cardGrid}>
          {loading && !rows.length ? null : rows.length ? rows.map((record) => {
            const location = [record.country, record.region].filter(Boolean).join(" / ");
            const category = dictLabelOf(lookups.dicts?.customer_category, String(record.category || ""), locale);
            const industry = String(record.industry || "");
            const statusLabelText = config.filterOptions?.find((option) => option.value === record.status)?.label;
            return (
              <article key={record.id} className={styles.customerCard}>
                <div className={styles.cardTop}>
                  <div className={styles.cardTitleGroup}>
                    <button type="button" className={styles.cardName} onClick={() => viewCustomer(record)}>
                      {String(record.name || "-")}
                    </button>
                    {/* 简称与英文名共用一行副标题，简称在前，便于按日常叫法认人 */}
                    {record.shortName || record.nameEn ? (
                      <div className={styles.cardNameEn}>{[record.shortName, record.nameEn].filter(Boolean).join(" · ")}</div>
                    ) : null}
                  </div>
                  <StatusTag value={String(record.status || "")} label={statusLabelText} />
                </div>
                <div className={styles.cardTags}>
                  {category ? <Tag color="blue">{category}</Tag> : null}
                  {industry ? <Tag>{industry}</Tag> : null}
                  {productFilterId
                    ? productUsageText(record)
                      ? <Tag color="gold">{t("该型号")} {productUsageText(record)}</Tag>
                      : <Tag color="cyan">{t("该型号")} {t("在用 / 开发中")}</Tag>
                    : null}
                </div>
                <dl className={styles.cardMeta}>
                  <div><dt>{t("使用材料型号")}</dt><dd className={styles.preWrap}>{formatMaterialModels([record.linkedMaterialModels, record.materialModels].filter(Boolean).join(", ")) || "-"}</dd></div>
                  <div><dt>{t("客户编号")}</dt><dd>{record.id as number}</dd></div>
                  <div><dt>{t("国家 / 地区")}</dt><dd>{location || "-"}</dd></div>
                  <div><dt>{t("跟进人")}</dt><dd>{picText(record) || "-"}</dd></div>
                  <div><dt>{t("负责人")}</dt><dd>{String(record.ownerName || "-")}</dd></div>
                  <div><dt>{t("最近下单")}</dt><dd>{String(record.latestOrderDate || "-")}</dd></div>
                  <div><dt>{t("最近拜访")}</dt><dd>{String(record.latestVisitDate || "-")}</dd></div>
                  <div>
                    <dt>{t("订单数")}</dt>
                    <dd>
                      {formatNumber(record.orderCount)}
                      {Number(record.totalQuantity || 0) > 0 ? ` · ${formatQuantity(record.totalQuantity)} MT` : ""}
                    </dd>
                  </div>
                </dl>
                {/* 地址不在卡片上出：一行灰字挂在底部太散，完整地址在客户档案页看。
                    搜索仍然照常匹配地址关键词 */}
                {/* 卡片不再挂操作按钮：点客户名进详情，编辑与删除都在详情页里 */}
              </article>
            );
          }) : (
            <div className={styles.cardEmpty}>
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("暂无数据")}>
                {canWrite ? <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{config.createLabel}</Button> : null}
              </Empty>
            </div>
          )}
        </section>
      ) : (
        <section className={styles.tableFrame}>
          <Table<RowData>
            rowKey="id"
            bordered
            size="small"
            loading={loading}
            columns={tableColumns}
            dataSource={rows}
            sticky={{ getContainer: getStickyContainer }}
            scroll={{ x: tableScrollX }}
            onChange={handleTableChange}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: PAGE_SIZE_OPTIONS,
              showTotal: (value) => t("共 {n} 条", { n: value }),
            }}
            locale={{
              emptyText: (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("暂无数据")}>
                  {canWrite ? <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{config.createLabel}</Button> : null}
                </Empty>
              ),
            }}
          />
        </section>
      )}
      {/* 卡片视图的分页要自己出，Table 自带的那套用不上 */}
      {supportsCards && view === "card" && total > 0 ? (
        <div className={styles.cardPagination}>
          <Pagination
            current={page}
            pageSize={pageSize}
            total={total}
            showSizeChanger
            pageSizeOptions={PAGE_SIZE_OPTIONS}
            showTotal={(value) => t("共 {n} 条", { n: value })}
            onChange={(nextPage, nextPageSize) => {
              if (nextPageSize !== pageSize) {
                setPageSize(nextPageSize);
                setPage(1);
              } else {
                setPage(nextPage);
              }
            }}
          />
        </div>
      ) : null}
      <Modal
        title={t("产品详情")}
        open={Boolean(viewingProduct)}
        centered
        width={860}
        footer={null}
        onCancel={() => setViewingProduct(null)}
        destroyOnHidden
      >
        {viewingProduct ? (
          <>
            <Descriptions column={2} items={[
              { key: "className", label: t("产品大类"), children: dictLabelOf(lookups.dicts?.product_class, String(viewingProduct.className || ""), locale) },
              { key: "grade", label: t("型号 / 牌号（Grade）"), children: String(viewingProduct.grade || "-") },
              { key: "brand", label: t("品牌"), children: String(viewingProduct.brand || "-") },
              { key: "supplier", label: t("供应商"), children: String(viewingProduct.supplier || "-") },
              {
                key: "commonBases",
                label: t("常供基地"),
                children: viewingProductBases.length
                  ? viewingProductBases.map((code) => (
                    <Tag key={code} color="blue">
                      {dictLabelOf(lookups.dicts?.production_base, code, locale)}
                    </Tag>
                  ))
                  : "-",
              },
              {
                key: "status",
                label: t("产品状态"),
                children: (
                  <StatusTag
                    value={String(viewingProduct.status || "")}
                    label={config.filterOptions?.find((option) => option.value === String(viewingProduct.status || ""))?.label}
                  />
                ),
              },
              { key: "customerCount", label: t("成交客户"), children: formatNumber(viewingProduct.customerCount) },
              { key: "orderCount", label: t("订单数"), children: formatNumber(viewingProduct.orderCount) },
              {
                key: "totalQuantity",
                label: t("累计吨数"),
                children: viewingProduct.totalQuantity !== undefined && viewingProduct.totalQuantity !== null
                  ? `${formatQuantity(viewingProduct.totalQuantity)} MT`
                  : "-",
              },
              {
                key: "latestPrice",
                label: t("最近单价"),
                children: formatMoney(viewingProduct.latestPrice, viewingProduct.latestCurrency),
              },
              { key: "application", label: t("产品用途"), children: String(viewingProduct.application || "-"), span: 2 },
              { key: "notes", label: t("备注"), children: String(viewingProduct.notes || "-"), span: 2 },
              {
                key: "competitors",
                label: t("竞争型号对比"),
                span: 2,
                children: (viewingProduct.competitors as Array<{ id: number; grade: string; manufacturer: string }> | undefined)?.length
                  ? (viewingProduct.competitors as Array<{ id: number; grade: string; manufacturer: string }>).map((item) => (
                    <Tag key={item.id}>{item.grade}{item.manufacturer ? `（${item.manufacturer}）` : ""}</Tag>
                  ))
                  : "-",
              },
            ]} />
            <AttachmentsField label={t("附件")} productId={viewingProduct.id} readOnly />
          </>
        ) : null}
      </Modal>
      <Modal
        title={editing ? config.editLabel : config.createLabel}
        open={modalOpen}
        centered
        width={860}
        okText={t("保存")}
        cancelText={t("取消")}
        confirmLoading={saving}
        onOk={() => void submit()}
        onCancel={() => setModalOpen(false)}
        destroyOnHidden
        styles={{ body: { maxHeight: "calc(100vh - 190px)", overflowY: "scroll", paddingRight: 4 } }}
      >
        {/* destroyOnHidden 保证每次打开重新挂载，initialValues 在首帧即生效，避免先空后填的闪烁。
            这里不能用 preserve={false}：它会把 Form.List（客户联系人）里的初始值清掉，
            连续编辑多条记录时的残留值改由打开时的 resetFields 处理 */}
        <Form form={form} layout="vertical" requiredMark={true} initialValues={initialValues}>
          <FormValuesReset values={initialValues} />
          <ResourceFormFields fields={config.fields} lookups={lookups} editing={Boolean(editing)} recordId={editing?.id} onDictCreated={handleDictCreated} />
        </Form>
      </Modal>
    </div>
  );
}
