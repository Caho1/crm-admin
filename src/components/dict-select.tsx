"use client";

import { PlusOutlined } from "@ant-design/icons";
import { App, Button, Divider, Input, Select, type SelectProps } from "antd";
import { useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-fetch";
import { dictLabel, type DictItem, type DictType } from "@/lib/dicts";
import { useLocale } from "./providers";

type DictSelectProps = Omit<SelectProps<string>, "options" | "popupRender"> & {
  dictType: DictType;
  items: DictItem[];
  canCreate?: boolean;
  onCreated?: (item: DictItem) => void;
};

/**
 * 字典下拉框：除选择既有选项外，管理员可在下拉底部直接输入新名称就地创建，
 * 无需离开当前表单去「设置 → 标签配置」里维护。
 */
export function DictSelect({
  dictType,
  items,
  canCreate = false,
  onCreated,
  onChange,
  ...rest
}: DictSelectProps) {
  const { t, locale } = useLocale();
  const { message } = App.useApp();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);

  const options = useMemo(
    () => items.map((item) => ({ value: item.code, label: dictLabel(item, locale) })),
    [items, locale],
  );

  const handleAdd = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const code = trimmed.replace(/\s+/g, "_").slice(0, 60);
    const label = trimmed.slice(0, 80);

    const existing = items.find(
      (item) =>
        item.code.toLowerCase() === code.toLowerCase() ||
        item.label.toLowerCase() === label.toLowerCase() ||
        dictLabel(item, locale).toLowerCase() === label.toLowerCase(),
    );
    if (existing) {
      const existingLabel = dictLabel(existing, locale);
      onChange?.(existing.code, { value: existing.code, label: existingLabel });
      setDraft("");
      message.info(t("该选项已存在，已自动选中"));
      return;
    }

    setAdding(true);
    try {
      const response = await apiFetch("/api/dicts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: dictType,
          code,
          label,
          labelEn: label,
          labelKo: label,
          sortOrder: 100,
          status: "active",
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || "新增选项失败");
      const createdItem: DictItem = {
        id: Number(payload.data?.id || Date.now()),
        type: dictType,
        code,
        label,
        labelEn: label,
        labelKo: label,
        sortOrder: 100,
        status: "active",
      };
      onCreated?.(createdItem);
      onChange?.(code, { value: code, label });
      setDraft("");
      message.success(t("已新增选项"));
    } catch (error) {
      message.error(t(error instanceof Error ? error.message : "新增选项失败"));
    } finally {
      setAdding(false);
    }
  };

  return (
    <Select<string>
      showSearch
      optionFilterProp="label"
      options={options}
      onChange={onChange}
      popupRender={
        canCreate
          ? (menu) => (
              <>
                {menu}
                <Divider style={{ margin: "6px 0" }} />
                <div
                  style={{ display: "flex", gap: 6, padding: "0 8px 6px" }}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <Input
                    size="small"
                    value={draft}
                    maxLength={60}
                    placeholder={t("输入新选项名称")}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleAdd();
                      }
                    }}
                  />
                  <Button
                    size="small"
                    type="link"
                    icon={<PlusOutlined />}
                    loading={adding}
                    disabled={!draft.trim()}
                    onClick={() => void handleAdd()}
                  >
                    {t("新增")}
                  </Button>
                </div>
              </>
            )
          : undefined
      }
      {...rest}
    />
  );
}
