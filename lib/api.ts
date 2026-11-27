export async function api(path: string, value?: unknown) {
  const response = await fetch(`/api/${path}`, {
    method: value === undefined ? "GET" : "POST",
    headers: value === undefined ? {} : { "content-type": "application/json" },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "请求未完成");
  return result;
}
