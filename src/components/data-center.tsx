"use client";

import { ColumnHeightOutlined, DownloadOutlined, FileExcelOutlined, InboxOutlined, TableOutlined, UploadOutlined } from "@ant-design/icons";
import { Alert, App, Button, Empty, Modal, Select, Table, Tag, Upload, type TableProps, type UploadFile } from "antd";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-fetch";
import { useLocale } from "./providers";
import styles from "./data-center.module.css";

type ImportMode = "create" | "update";
/**
 * 预检弹窗里的一行，按「文件原样」展示：
 * cells 是这行在 Excel 里的原始单元格值（与 headers 一一对应），
 * row 是 Excel 行号（勾选与提交都按它对齐），duplicate 标红，error 不为空表示这行导不了
 */
type PreviewRow = {
  row: number;
  cells: string[];
  mode: ImportMode | null;
  duplicate: boolean;
  error: string | null;
  /** 这一行只差客户/产品没建：勾上「一起新建」后它就能导 */
  fixableByCreate: boolean;
};
type ProductRef = { className: string; grade: string };
type ImportWarning = {
  row?: number;
  type: string;
  message: string;
};
type ImportResult = {
  valid: boolean;
  totalRows?: number;
  validCount?: number;
  createCount?: number;
  updateCount?: number;
  imported?: number;
  errors: Array<{ row: number; message: string }>;
  /** 非阻塞数据质量提醒（如分类不一致、币种单价异常、相似客户名、重复行），不影响勾选与导入 */
  warnings?: ImportWarning[];
  /** 上传文件自己的表头，弹窗按它动态出列 */
  headers?: string[];
  preview?: PreviewRow[];
  /** 仅订单导入才有：报错里提到的、系统里还没有的客户/产品，用来问「要不要顺手新建」 */
  missingCustomers?: string[];
  missingProducts?: ProductRef[];
  /** 报错是不是清一色「客户/产品不存在」——夹了别的错误就不提供一键新建，得先把文件改对 */
  onlyMissingReferences?: boolean;
};

/**
 * 表头认不全时接口返回的东西：文件自己的列、几行样例、自动认出来的映射，
 * 前端据此弹「列对应」让用户把剩下的列指上。字段 → 列号（1 开始，0 表示不导入）
 */
type MappingPayload = {
  needsMapping: true;
  headerRow: number;
  headers: string[];
  samples: string[][];
  sheetHead: Array<{ row: number; cells: string[] }>;
  mapping: Record<string, number>;
  fields: string[];
  requiredFields: string[];
  missingFields: string[];
};

/** 系统字段的中文名：接口只回字段 key，显示什么由前端按当前语言决定 */
function fieldLabels(t: (text: string) => string): Record<string, string> {
  return {
    orderNo: t("订单编号"),
    orderDate: t("下单日期"),
    customerName: t("客户"),
    className: t("产品大类"),
    grade: t("型号 / 牌号（Grade）"),
    application: t("用途"),
    quantity: t("数量"),
    price: t("单价"),
    currency: t("币种"),
    orderNature: t("订单性质"),
    productionBase: t("生产基地"),
    pic: t("跟进人"),
    destination: t("目的地"),
    tradeTerms: t("贸易条款"),
    paymentMethod: t("付款方式"),
    shipmentMonth: t("出货月份"),
    lcTtDate: t("LC / TT 日期"),
    actualShipmentDate: t("实际出货日期"),
    expectedArrivalDate: t("预计到港日期"),
    contractNo: t("合同号"),
    invoiceNo: t("发票号"),
    status: t("状态"),
    notes: t("备注"),
  };
}

type PanelConfig = {
  endpoint: string;
  templateHref: string;
  exportHref?: string;
  templateLabel: string;
  exportLabel?: string;
  uploadText: string;
  hint: string;
  /** 标红提示语里那个「重复」指的是什么重复——客户导入是客户名称，订单导入是订单编号 */
  duplicateLabel: string;
};

function ImportPanel({ config }: { config: PanelConfig }) {
  const { t } = useLocale();
  const { message } = App.useApp();
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [checking, setChecking] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  // 预检表格里勾选要导入的 Excel 行号，默认全选
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);
  // 列对应：mappingStep 有值时弹窗打开；确认后的结果存进 mapping / headerRow，
  // 之后的预检与确认导入都带着它们发，后端才不会又去猜一遍
  const [mappingStep, setMappingStep] = useState<MappingPayload | null>(null);
  const [mappingDraft, setMappingDraft] = useState<Record<string, number>>({});
  const [mapping, setMapping] = useState<Record<string, number> | null>(null);
  const [headerRow, setHeaderRow] = useState<number | null>(null);
  const labels = fieldLabels(t);

  const resetFile = (next: UploadFile[]) => {
    setUploadError(null);
    setFileList(next);
    setResult(null);
    setMappingStep(null);
    setMapping(null);
    setHeaderRow(null);
    setWarningsExpanded(false);
  };

  // 一行能不能导：表里的客户/产品系统中还没有时一律自动新建，
  // 所以「只差客户/产品」不算问题，只有真正的数据错误（日期、数量等）才导不了
  const canImportRow = useCallback((row: PreviewRow) => !row.error || row.fixableByCreate, []);

  useEffect(() => {
    setSelectedRows((result?.preview ?? []).filter((row) => !row.error || row.fixableByCreate).map((row) => row.row));
  }, [result?.preview]);

  const upload = async (
    commit: boolean,
    /** 列对应弹窗里改过的映射 / 表头行；remap 表示「不管认没认出来，都先让我对一遍列」 */
    override?: { mapping?: Record<string, number>; headerRow?: number; remap?: boolean },
  ) => {
    const file = fileList[0]?.originFileObj;
    if (!file) {
      message.warning(t("请先选择导入文件"));
      return;
    }
    setUploadError(null);
    if (commit) setImporting(true);
    else setChecking(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("commit", String(commit));
      const effectiveMapping = override?.mapping ?? mapping;
      const effectiveHeaderRow = override?.headerRow ?? headerRow;
      if (effectiveMapping) form.append("mapping", JSON.stringify(effectiveMapping));
      if (effectiveHeaderRow) form.append("headerRow", String(effectiveHeaderRow));
      if (override?.remap) form.append("remap", "true");
      // 表里的客户/产品系统中还没有就直接建 —— 导一张月度订单表，本来就意味着
      // 要把里面的客户和牌号建进系统，没必要再让用户确认一次
      if (commit) {
        if (result?.missingCustomers?.length) form.append("createCustomers", JSON.stringify(result.missingCustomers));
        if (result?.missingProducts?.length) form.append("createProducts", JSON.stringify(result.missingProducts));
      }
      // 提交时带上勾选的行号，只导这几行；预检不需要
      if (commit && selectedRows.length) form.append("selectedRows", JSON.stringify(selectedRows));
      const response = await apiFetch(config.endpoint, { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || "Excel 处理失败");
      // 表头没认全（或用户主动要求重对）：先让他把列指清楚，再回来预检
      if (payload.data?.needsMapping) {
        setResult(null);
        setMappingStep(payload.data);
        setMappingDraft(payload.data.mapping || {});
        return;
      }
      setResult(payload.data);
      setWarningsExpanded(false);
      if (commit) {
        if (payload.data.valid) {
          message.success(t("新增 {created} 条，更新 {updated} 条", { created: payload.data.createCount ?? 0, updated: payload.data.updateCount ?? 0 }));
          setFileList([]);
          setPreviewOpen(false);
        } else {
          message.warning(t("预检发现错误，请修正后重新上传"));
        }
      } else {
        // 预检完直接把明细弹窗推到面前，问题也在弹窗里逐行看，省得页面上堆一屏红字
        if (payload.data.preview?.length) setPreviewOpen(true);
        if (payload.data.valid) message.success(t("预检通过，可以确认导入"));
      }
    } catch (error) {
      const text = t(error instanceof Error ? error.message : "Excel 处理失败");
      setUploadError(text);
      message.error(text);
    } finally {
      setChecking(false);
      setImporting(false);
    }
  };

  const done = result?.imported !== undefined;
  const previewRows = result?.preview ?? [];
  const warnings = result?.warnings ?? [];
  const duplicateCount = previewRows.filter((row) => row.duplicate).length;
  const missingCustomerCount = result?.missingCustomers?.length ?? 0;
  const missingProductCount = result?.missingProducts?.length ?? 0;
  const compactWarningLimit = 3;
  const visibleWarnings = warnings.length > compactWarningLimit
    ? (warningsExpanded ? warnings : warnings.slice(0, compactWarningLimit))
    : (warningsExpanded ? [] : warnings);
  // 可导入行数按前端口径重算：缺客户/产品会自动新建，这类行不算错误，
  // 而接口返回的 validCount 是「当前库里已经能对上」的行数，会把它们算成不可导入
  const importableCount = previewRows.filter((row) => !row.error || row.fixableByCreate).length;
  const blockedCount = previewRows.length - importableCount;
  // 表格列 = 固定的「行号 / 处理方式 / 问题」+ 上传文件自己的每一列，原样展示
  const previewColumns: TableProps<PreviewRow>["columns"] = [
    { title: t("行号"), dataIndex: "row", width: 76, fixed: "left", render: (value: number) => t("第 {row} 行", { row: value }) },
    {
      title: t("处理方式"),
      dataIndex: "mode",
      width: 90,
      fixed: "left",
      render: (value: ImportMode | null, record) => (canImportRow(record)
        ? <Tag color={value === "update" ? "gold" : "blue"}>{value === "update" ? t("更新") : t("新增")}</Tag>
        : <Tag color="red">{t("不可导入")}</Tag>),
    },
    ...(result?.headers ?? []).map((header, index) => ({
      title: header || `#${index + 1}`,
      key: `cell-${index}`,
      width: 150,
      ellipsis: true,
      render: (_: unknown, record: PreviewRow) => record.cells[index] || <span className={styles.muted}>-</span>,
    })),
    {
      title: t("问题"),
      dataIndex: "error",
      width: 220,
      render: (value: string | null, record) => {
        if (!value) return <span className={styles.muted}>-</span>;
        // 只差客户/产品不算错误，导入时会顺手建好
        return record.fixableByCreate
          ? <span className={styles.softText}>{t("将随导入一起新建")}</span>
          : <span className={styles.errorText}>{value}</span>;
      },
    },
  ];

  // 列对应弹窗用：必填字段排前面；还没指定的必填字段决定「确定」能不能点
  const mappingFields = mappingStep
    ? [...mappingStep.fields].sort((a, b) =>
        Number(mappingStep.requiredFields.includes(b)) - Number(mappingStep.requiredFields.includes(a)))
    : [];
  const unmappedRequired = mappingStep ? mappingStep.requiredFields.filter((field) => !mappingDraft[field]) : [];

  return (
    <div>
      <div className={styles.header}>
        <div className={styles.headerActions}>
          <Button icon={<FileExcelOutlined />} href={config.templateHref}>{config.templateLabel}</Button>
          {config.exportHref ? (
            <Button icon={<DownloadOutlined />} href={config.exportHref}>{config.exportLabel}</Button>
          ) : null}
        </div>
      </div>
      {uploadError ? <Alert type="error" showIcon title={uploadError} /> : null}
      <section className={styles.section}>
        <div className={styles.sectionBody}>
          <Upload.Dragger
            className={styles.upload}
            accept=".xlsx,.csv"
            maxCount={1}
            fileList={fileList}
            disabled={checking || importing}
            beforeUpload={(file) => {
              const error = !/\.(xlsx|csv)$/i.test(file.name) ? t("仅支持 .xlsx 或 .csv 文件")
                : file.size > 5 * 1024 * 1024 ? t("导入文件不能超过 5MB") : null;
              if (error) { setUploadError(error); message.error(error); return Upload.LIST_IGNORE; }
              return false;
            }}
            onChange={({ fileList: next }) => resetFile(next.slice(-1))}
            onRemove={() => resetFile([])}
          >
            <p className="ant-upload-drag-icon"><InboxOutlined /></p>
            <p className="ant-upload-text">{config.uploadText}</p>
            <p className="ant-upload-hint">{config.hint}</p>
            <p className="ant-upload-hint">{t("客户名称必填；单价可留空。日期支持年/月/日、日/月/年、英文月份和 Excel 日期；歧义日期如 03/04/2026 按日/月/年识别")}</p>
          </Upload.Dragger>
          <div className={styles.actions}>
            <Button icon={<UploadOutlined />} loading={checking} disabled={!fileList.length} onClick={() => void upload(false)}>{t("开始预检")}</Button>
            {/* 自动认出来的列对不对，用户想自己确认一遍时走这里 */}
            <Button icon={<ColumnHeightOutlined />} disabled={!fileList.length || checking} onClick={() => void upload(false, { mapping: mapping ?? {}, remap: true })}>
              {t("手动对应列")}
            </Button>
            {/* 勾选为空时不让点：避免一次什么都没导还提示成功 */}
            <Button type="primary" loading={importing} disabled={!fileList.length || !selectedRows.length || done} onClick={() => void upload(true)}>{t("确认导入")}</Button>
          </div>
        </div>
      </section>
      {result ? (
        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>{done ? t("导入结果") : t("预检结果")}</h2></div>
          <div className={styles.sectionBody}>
            {/* 导入完成后只留一条结果提示，不再把同样的数字用标签重复一遍 */}
            {!done ? (
              <div className={styles.resultSummary}>
                <Tag color={blockedCount ? "red" : "green"}>{blockedCount ? t("存在错误") : t("预检通过")}</Tag>
                <span>{t("共 {total} 行，可导入 {valid} 行", { total: previewRows.length, valid: importableCount })}</span>
                {missingCustomerCount || missingProductCount ? (
                  <span className={styles.missingHint}>
                    {t("将新建 {customers} 个客户、{products} 个产品", { customers: missingCustomerCount, products: missingProductCount })}
                  </span>
                ) : null}
                {duplicateCount ? (
                  <Tag color="red">{t("{label}重复 {n} 行", { label: config.duplicateLabel, n: duplicateCount })}</Tag>
                ) : null}
                {warnings.length ? (
                  <Tag color="orange">{t("数据提醒 {n} 项", { n: warnings.length })}</Tag>
                ) : null}
              </div>
            ) : null}
            {done ? (
              <Alert
                showIcon
                type="success"
                title={t("导入成功")}
                description={t("新增 {created} 条，更新 {updated} 条", { created: result.createCount ?? 0, updated: result.updateCount ?? 0 })}
                action={
                  <div className={styles.resultActions}>
                    <Button size="small" href="/orders">{t("查看订单")}</Button>
                    <Button size="small" type="link" href="/customers">{t("查看客户")}</Button>
                  </div>
                }
              />
            ) : result.preview?.length ? (
              // 明细、问题、缺失项处理全都收在弹窗里，页面上不再堆红字
              <Button type="primary" ghost icon={<TableOutlined />} onClick={() => setPreviewOpen(true)}>
                {t("查看并勾选导入明细（{n} 行）", { n: result.preview.length })}
              </Button>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("没有可预览的数据")} />
            )}
          </div>
        </section>
      ) : null}

      {/* 列对应弹窗：左边是系统字段，右边挑这份文件里的哪一列喂给它。
          自动认出来的已经预先填好，用户只要补上没认出来的那几个 */}
      {mappingStep ? (
        <Modal
          title={t("对应表格的列")}
          open
          onCancel={() => setMappingStep(null)}
          width={820}
          centered
          okText={t("确定并预检")}
          cancelText={t("取消")}
          okButtonProps={{ loading: checking, disabled: unmappedRequired.length > 0 }}
          onOk={() => {
            const next = { ...mappingDraft };
            const row = mappingStep.headerRow;
            setMapping(next);
            setHeaderRow(row);
            setMappingStep(null);
            void upload(false, { mapping: next, headerRow: row });
          }}
          styles={{ body: { maxHeight: "calc(100vh - 260px)", overflowY: "scroll" } }}
        >
          <Alert
            showIcon
            type={unmappedRequired.length ? "warning" : "info"}
            className={styles.mappingAlert}
            title={unmappedRequired.length
              ? t("还有 {n} 个必填字段没指定：{fields}", {
                  n: unmappedRequired.length,
                  fields: unmappedRequired.map((field) => labels[field] || field).join("、"),
                })
              : t("已自动认出 {n} 列，确认无误即可继续", { n: Object.values(mappingDraft).filter(Boolean).length })}
            description={t("列的顺序不影响识别；客户为必填。单价留空会保存为空；其他可选字段留空时更新保留原值")}
          />
          <div className={styles.mappingHeaderRow}>
            <span className={styles.mappingHeaderLabel}>{t("表头在第几行")}</span>
            <Select
              className={styles.mappingHeaderSelect}
              value={mappingStep.headerRow}
              disabled={checking}
              // 换一行当表头要重新读这份文件：重新发一次请求，让后端按新行认一遍
              onChange={(row) => void upload(false, { headerRow: row, mapping: {}, remap: true })}
              options={mappingStep.sheetHead.map((item) => ({
                value: item.row,
                label: `${t("第 {row} 行", { row: item.row })}：${item.cells.filter(Boolean).slice(0, 5).join(" | ").slice(0, 60) || t("（空行）")}`,
              }))}
            />
          </div>
          <Table<string>
            rowKey={(field) => field}
            size="small"
            dataSource={mappingFields}
            pagination={false}
            columns={[
              {
                title: t("系统字段"),
                key: "field",
                width: 190,
                render: (_: unknown, field: string) => (
                  <span className={styles.mappingField}>
                    {labels[field] || field}
                    {mappingStep.requiredFields.includes(field) ? <Tag color="red">{t("必填")}</Tag> : null}
                  </span>
                ),
              },
              {
                title: t("对应文件里的列"),
                key: "column",
                render: (_: unknown, field: string) => (
                  <Select
                    className={styles.mappingSelect}
                    showSearch
                    optionFilterProp="label"
                    value={mappingDraft[field] || 0}
                    status={mappingStep.requiredFields.includes(field) && !mappingDraft[field] ? "error" : undefined}
                    onChange={(column) => setMappingDraft((prev) => {
                      const next = { ...prev, [field]: column };
                      // 一列只能喂一个字段：选中的列若已被别的字段占用，把那个字段让出来
                      if (column) {
                        for (const [other, value] of Object.entries(next)) {
                          if (other !== field && value === column) next[other] = 0;
                        }
                      }
                      return next;
                    })}
                    options={[
                      { value: 0, label: t("不导入") },
                      ...mappingStep.headers.map((header, index) => ({
                        value: index + 1,
                        label: header || t("第 {n} 列", { n: index + 1 }),
                      })),
                    ]}
                  />
                ),
              },
              {
                title: t("样例"),
                key: "sample",
                width: 220,
                ellipsis: true,
                render: (_: unknown, field: string) => {
                  const column = mappingDraft[field];
                  if (!column) return <span className={styles.muted}>-</span>;
                  const values = mappingStep.samples.map((row) => row[column - 1]).filter(Boolean).slice(0, 2);
                  return values.length ? <span className={styles.softText}>{values.join(" / ")}</span> : <span className={styles.muted}>-</span>;
                },
              },
            ]}
          />
        </Modal>
      ) : null}

      {/* 导入明细弹窗：整份文件逐行列出，重复行标红，勾掉的行不导入 */}
      <Modal
        title={t("导入明细")}
        open={previewOpen}
        onCancel={() => setPreviewOpen(false)}
        width={1080}
        centered
        okText={t("确认导入")}
        cancelText={t("取消")}
        okButtonProps={{ loading: importing, disabled: !selectedRows.length }}
        onOk={() => void upload(true)}
        styles={{ body: { maxHeight: "calc(100vh - 260px)", overflowY: "scroll" } }}
      >
        {uploadError ? <Alert type="error" showIcon title={uploadError} /> : null}
        <div className={styles.modalSummary}>
          <span>{t("共 {n} 行", { n: result?.preview?.length ?? 0 })}</span>
          {duplicateCount ? (
            <Tag color="red">{t("{label}重复 {n} 行", { label: config.duplicateLabel, n: duplicateCount })}</Tag>
          ) : null}
          {warnings.length ? (
            <Tag color="orange">{t("数据提醒 {n} 项", { n: warnings.length })}</Tag>
          ) : null}
          <span className={styles.selectedHint}>{t("已勾选 {n} 行导入", { n: selectedRows.length })}</span>
          {/* 表里的客户/产品系统中没有就直接建，不再让用户确认 —— 这里只把会建多少告诉他 */}
          {missingCustomerCount || missingProductCount ? (
            <span className={styles.missingHint}>
              {t("将新建 {customers} 个客户、{products} 个产品", { customers: missingCustomerCount, products: missingProductCount })}
            </span>
          ) : null}
        </div>
        {warnings.length ? (
          <Alert
            type="warning"
            showIcon
            className={styles.warningAlert}
            title={t("发现 {n} 条数据提醒（不阻塞导入，请按需核对）", { n: warnings.length })}
            action={(
              <Button
                size="small"
                type="link"
                className={styles.warningToggle}
                onClick={() => setWarningsExpanded((prev) => !prev)}
              >
                {warnings.length > compactWarningLimit
                  ? (warningsExpanded ? t("收起") : t("展开全部（{n}）", { n: warnings.length }))
                  : (warningsExpanded ? t("查看详情") : t("收起"))}
              </Button>
            )}
            description={visibleWarnings.length ? (
              <div className={styles.warningBody}>
                <ul className={styles.warningList}>
                  {visibleWarnings.map((warning, index) => (
                    <li key={`${warning.type}-${warning.row ?? "all"}-${index}`} className={styles.warningItem}>
                      {warning.row ? <Tag className={styles.warningRowTag}>{t("第 {row} 行", { row: warning.row })}</Tag> : null}
                      <span>{warning.message}</span>
                    </li>
                  ))}
                </ul>
                {warnings.length > compactWarningLimit && !warningsExpanded ? (
                  <div className={styles.warningMore}>
                    {t("其余 {n} 条提醒已折叠，可点击展开查看", { n: warnings.length - compactWarningLimit })}
                  </div>
                ) : null}
              </div>
            ) : undefined}
          />
        ) : null}
        <Table<PreviewRow>
          rowKey={(row) => String(row.row)}
          size="small"
          columns={previewColumns}
          dataSource={result?.preview ?? []}
          // 重复的行整行标红，一眼看出哪几行是同一个客户/同一个编号
          rowClassName={(row) => (row.duplicate ? styles.duplicateRow : "")}
          rowSelection={{
            selectedRowKeys: selectedRows.map(String),
            onChange: (keys) => setSelectedRows(keys.map((key) => Number(key))),
            // 只有真正有数据错误的行禁掉勾选；只差客户/产品的行会自动新建，可以导
            getCheckboxProps: (row) => ({ disabled: !canImportRow(row) }),
          }}
          pagination={{ pageSize: 10, showSizeChanger: false, showTotal: (total) => t("共 {n} 条", { n: total }) }}
          scroll={{ x: "max-content" }}
        />
      </Modal>
    </div>
  );
}

export function DataCenter() {
  const { t } = useLocale();

  // 只有一个导入入口：每月那张订单记录表。表里的客户/产品在系统中不存在时，
  // 预检会问「要不要顺手新建」，不需要再单独走一遍客户名单导入
  const orders: PanelConfig = {
    endpoint: "/api/data/orders-import",
    templateHref: "/api/data/orders-template",
    exportHref: "/api/data/orders-export",
    templateLabel: t("下载导入模板"),
    exportLabel: t("导出全部订单"),
    uploadText: t("选择或拖入订单记录表 Excel / CSV"),
    hint: t("支持 .xlsx / .csv，单个文件不超过 5MB；按行导入，表里的客户与产品如果系统中还没有，预检时可以一起新建"),
    duplicateLabel: t("订单编号"),
  };

  return <ImportPanel config={orders} />;
}
