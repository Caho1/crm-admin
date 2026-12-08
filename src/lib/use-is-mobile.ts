"use client";

import { useEffect, useState } from "react";

/**
 * SSR 安全的窄屏判断：服务端和首帧统一返回 false 避免水合不一致，
 * 挂载后监听视口宽度变化，移动端表格据此取消固定列以保留横向滚动空间。
 */
export function useIsMobile(maxWidth = 767): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [maxWidth]);

  return isMobile;
}
