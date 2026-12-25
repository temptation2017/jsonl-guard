/**
 * 将嵌套对象与数组扁平化为点/下标路径映射，便于逐字段对比。
 * 例如：{ messages: [{ role: "user", content: "hi" }] }
 * -> Map { "messages[0].role" => "user", "messages[0].content" => "hi" }
 */
export function flattenRecord(value, prefix = "", out = new Map()) {
  if (value === null || typeof value !== "object") {
    out.set(prefix || "$", value);
    return out;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.set(prefix || "$", []);
      return out;
    }
    for (let i = 0; i < value.length; i++) {
      const next = prefix ? `${prefix}[${i}]` : `[${i}]`;
      flattenRecord(value[i], next, out);
    }
    return out;
  }

  const keys = Object.keys(value);
  if (keys.length === 0) {
    out.set(prefix || "$", {});
    return out;
  }

  for (const key of keys) {
    const next = prefix ? `${prefix}.${key}` : key;
    flattenRecord(value[key], next, out);
  }
  return out;
}

/**
 * 读取点路径字段（用于 --id 读取嵌套主键，如 meta.id）
 */
export function getByPath(obj, path) {
  if (obj === null || typeof obj !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (cur === null || typeof cur !== "object" || !(part in cur)) {
      return undefined;
    }
    cur = cur[part];
  }
  return cur;
}

/**
 * 简单通配符路径匹配，支持 *（匹配任意字符）和精确匹配
 */
export function matchFieldPattern(fieldPath, pattern) {
  if (fieldPath === pattern) return true;
  if (!pattern.includes("*")) {
    return fieldPath.startsWith(pattern + ".") || fieldPath.startsWith(pattern + "[");
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(fieldPath);
}
