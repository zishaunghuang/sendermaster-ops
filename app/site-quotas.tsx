"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import type { components } from "../lib/api-types";

type Schemas = components["schemas"];
type Overview = Schemas["SiteQuotaOverview"];
type Row = Schemas["SiteQuotaRow"];
type Change = Schemas["SiteQuotaChange"];
type Preview = Schemas["SiteQuotaPreview"];
type Metric = Row["metric"];

const metrics: Record<Metric, { name: string; unit: string; basis: string }> = {
  EMAIL: { name: "邮件发送", unit: "封", basis: "按收件人" },
  CONTACTS: { name: "邮件联系人", unit: "人", basis: "有效订阅邮箱" },
  SMS: { name: "SMS", unit: "段", basis: "按实际短信段数" },
  WHATSAPP: { name: "WhatsApp", unit: "条", basis: "按出站消息" },
  PUSH: { name: "Web Push", unit: "次", basis: "按设备订阅" },
  AI_EMAIL: { name: "AI 邮件生成", unit: "次", basis: "整封邮件任务" },
};
const number = new Intl.NumberFormat("zh-CN");
const day = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  timeZone: "UTC",
});
const quantity = (value: number | null, metric: Metric) =>
  value === null ? "未设置" : number.format(value) + " " + metrics[metric].unit;
const source = { site: "站点上限", default: "平台默认", none: "未配置" };
const platform = (value: string | null) =>
  value === "shopify" ? "Shopify" : value === "custom" ? "自建站" : "";

function period(row: Row) {
  if (row.metric === "CONTACTS") return "当前存量";
  if (row.metric === "AI_EMAIL") return "滚动 24 小时";
  if (!row.startsAt || !row.endsAt) return "—";
  return (
    day.format(new Date(row.startsAt)) +
    "–" +
    day.format(new Date(+new Date(row.endsAt) - 1)) +
    " UTC"
  );
}

function status(row: Row) {
  if (!row.available) return { label: "未就绪", tone: "", attention: false };
  if (row.blocked) return { label: "已拦截", tone: "danger", attention: true };
  if (row.cap === null)
    return { label: "未设置上限", tone: "", attention: false };
  if (row.used + row.reserved >= row.cap * 0.8) {
    const reached = row.used + row.reserved >= row.cap;
    return {
      label: reached ? "已达上限" : "接近上限",
      tone: "quota-warning",
      attention: true,
    };
  }
  return {
    label: row.mode === "enforce" ? "拦截模式" : "观察模式",
    tone: row.mode === "enforce" ? "good" : "",
    attention: false,
  };
}

class QuotaRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  value?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/" + path, {
    method: value === undefined ? "GET" : "POST",
    ...(value === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(value),
        }),
    signal,
  });
  const data = await response.json();
  if (!response.ok)
    throw new QuotaRequestError(data.error ?? "请求未完成", response.status);
  return data;
}

function Meter({ row }: { row: Row }) {
  if (!row.cap) return null;
  const used = Math.min(100, (row.used / row.cap) * 100);
  const reserved = Math.min(100 - used, (row.reserved / row.cap) * 100);
  return (
    <div className="quota-meter" aria-hidden="true">
      <i style={{ width: used + "%" }} />
      <i style={{ width: reserved + "%" }} />
    </div>
  );
}

function QuotaEditor({
  row,
  organizationId,
  site,
  onClose,
  onSaved,
}: {
  row: Row;
  organizationId: string;
  site: Overview["sites"][number];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<Change["action"]>("limit");
  const [units, setUnits] = useState(
    row.override === null ? "" : String(row.override),
  );
  const [mode, setMode] = useState(row.mode);
  const endDay = row.endsAt
    ? new Date(+new Date(row.endsAt) - 1).toISOString().slice(0, 10)
    : "";
  const [expiry, setExpiry] = useState(endDay);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [verifiedUntil, setVerifiedUntil] = useState(0);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const grant = action === "grant";
  const metric = metrics[row.metric];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function selectAction(next: Change["action"]) {
    if (next === action) return;
    setAction(next);
    setUnits(
      next === "grant" || row.override === null ? "" : String(row.override),
    );
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        const body: Change = {
          organizationId,
          siteId: site.id,
          metric: row.metric,
          action,
          units: units === "" ? null : Number(units),
          ...(grant
            ? {
                expiresAt: new Date(
                  Date.parse(expiry) + 86400000,
                ).toISOString(),
              }
            : { mode }),
          reason: reason.trim(),
        };
        const [impact, auth] = await Promise.all([
          request<Preview>("core/quotas/preview", body),
          request<{ verifiedAt: string }>("auth"),
        ]);
        setVerifiedUntil(Date.parse(auth.verifiedAt) + 300000);
        setPreview(impact);
        return;
      }
      if (Date.parse(preview.validUntil) <= Date.now()) {
        setPreview(null);
        setCode("");
        setError("预览已过期，请重新预览。");
        return;
      }
      if (Date.now() >= verifiedUntil) {
        if (!code) {
          setVerifiedUntil(0);
          setError("请填写验证器验证码后确认。");
          return;
        }
        await request("auth", { action: "reauth", code });
        setCode("");
        setVerifiedUntil(Date.now() + 300000);
      }
      await request("core/quotas/confirm", { previewId: preview.previewId });
      onSaved();
    } catch (error) {
      if (error instanceof QuotaRequestError && preview) {
        if (error.status === 403) setVerifiedUntil(0);
        if (error.status === 409 || error.status === 404) {
          setPreview(null);
          setCode("");
        }
      }
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="quota-drawer"
      aria-label={metric.name + "额度"}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="quota-drawer-head">
        <div>
          <small>{site.name} · 站点额度</small>
          <h2>{metric.name}额度</h2>
        </div>
        <button
          type="button"
          className="link quota-close"
          onClick={onClose}
          disabled={busy}
          aria-label="关闭"
        >
          ×
        </button>
      </header>
      <div className="quota-current">
        <div>
          <small>当前已占用</small>
          <strong>{quantity(row.used + row.reserved, row.metric)}</strong>
        </div>
        <div>
          <small>当前上限</small>
          <strong>{quantity(row.cap, row.metric)}</strong>
        </div>
      </div>
      {!row.available ? (
        <div className="quota-drawer-body">
          <p className="muted">
            此站点渠道尚未就绪。完成渠道接入后可调整上限。
          </p>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div className="quota-drawer-body">
            {error && (
              <p role="alert" className="notice error">
                {error}
              </p>
            )}
            {!preview ? (
              <>
                {!!row.endsAt && row.limit !== null && (
                  <div
                    className="quota-switch"
                    role="group"
                    aria-label="调额操作"
                  >
                    <button
                      type="button"
                      aria-pressed={!grant}
                      disabled={busy}
                      onClick={() => selectAction("limit")}
                    >
                      设置上限
                    </button>
                    <button
                      type="button"
                      aria-pressed={grant}
                      disabled={busy}
                      onClick={() => selectAction("grant")}
                    >
                      赠送本期额度
                    </button>
                  </div>
                )}
                <div className="quota-fields">
                  <label>
                    {grant ? "赠送数量" : "站点上限"}（{metric.unit}）
                    <input
                      autoFocus
                      type="number"
                      min={grant ? 1 : 0}
                      max={100000000}
                      step={1}
                      required={grant}
                      value={units}
                      disabled={busy}
                      onChange={(e) => setUnits(e.target.value)}
                    />
                    <small>
                      {grant
                        ? "当前 UTC 月内有效"
                        : row.metric === "AI_EMAIL"
                          ? "留空使用平台默认上限"
                          : "留空移除站点上限"}
                    </small>
                  </label>
                  {grant ? (
                    <label>
                      到期日（UTC）
                      <input
                        type="date"
                        required
                        min={new Date().toISOString().slice(0, 10)}
                        max={endDay}
                        value={expiry}
                        disabled={busy}
                        onChange={(e) => setExpiry(e.target.value)}
                      />
                    </label>
                  ) : (
                    <label>
                      执行方式
                      <select
                        value={mode}
                        disabled={busy}
                        onChange={(e) => setMode(e.target.value as Row["mode"])}
                      >
                        <option value="observe">观察 · 仅告警</option>
                        <option value="enforce">拦截 · 阻止新增用量</option>
                      </select>
                    </label>
                  )}
                </div>
                <label>
                  操作原因
                  <textarea
                    required
                    minLength={5}
                    maxLength={1000}
                    rows={3}
                    value={reason}
                    disabled={busy}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <h3>生效预览</h3>
                <dl className="quota-impact">
                  <div>
                    <dt>上限</dt>
                    <dd>
                      {quantity(preview.before.cap, row.metric)} →{" "}
                      {quantity(preview.after.cap, row.metric)}
                    </dd>
                  </div>
                  <div>
                    <dt>剩余</dt>
                    <dd>
                      {preview.before.remaining === null
                        ? "—"
                        : quantity(preview.before.remaining, row.metric)}{" "}
                      →{" "}
                      {preview.after.remaining === null
                        ? "—"
                        : quantity(preview.after.remaining, row.metric)}
                    </dd>
                  </div>
                  <div>
                    <dt>执行方式</dt>
                    <dd>
                      {preview.after.mode === "enforce" ? "拦截" : "观察"}
                      {preview.expiresAt
                        ? " · 有效至 " +
                          new Date(preview.expiresAt).toLocaleString("zh-CN", {
                            timeZone: "UTC",
                          }) +
                          " UTC"
                        : " · 确认后生效"}
                    </dd>
                  </div>
                  <div>
                    <dt>操作原因</dt>
                    <dd>{reason.trim()}</dd>
                  </div>
                </dl>
                {preview.after.blocked ? (
                  <p className="notice error" role="status">
                    {row.metric === "CONTACTS"
                      ? "新增营销邮件会受阻，联系人同步和退订仍然可用。"
                      : "额度已用尽，新增用量会受阻。"}
                  </p>
                ) : (
                  <p className="notice" role="status">
                    保存会保留当前已用和预留用量。
                  </p>
                )}
                {Date.now() >= verifiedUntil && (
                  <label>
                    验证器验证码
                    <input
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      value={code}
                      disabled={busy}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
          </div>
          <footer className="quota-drawer-footer">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (preview) {
                  setPreview(null);
                  setError("");
                  setCode("");
                } else onClose();
              }}
            >
              {preview ? "返回修改" : "取消"}
            </button>
            <button disabled={busy}>
              {busy ? "处理中…" : preview ? "确认生效" : "预览变更"}
            </button>
          </footer>
        </form>
      )}
    </dialog>
  );
}

export function TenantQuotas({
  organizationId,
  role,
}: {
  organizationId: string;
  role: string;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [siteId, setSiteId] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = siteId ? "?siteId=" + encodeURIComponent(siteId) : "";
    request<Overview>(
      "core/quotas/organization/" + encodeURIComponent(organizationId) + query,
      undefined,
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [organizationId, siteId, revision]);

  const site = data?.sites.find((s) => s.id === data.selectedSiteId);
  const displayed =
    site && (!siteId || site.id === siteId) && !loading && !error ? data : null;
  const rows =
    displayed?.metrics.filter(
      (row) => !attentionOnly || status(row).attention,
    ) ?? [];
  const attention =
    displayed?.metrics.filter((row) => status(row).attention).length ?? 0;

  return (
    <section className="site-quotas" aria-label="用量与额度">
      {data && data.sites.length > 0 && (
        <div className="quota-toolbar">
          <label>
            站点
            <select
              value={siteId || data.selectedSiteId || ""}
              onChange={(e) => {
                setSiteId(e.target.value);
                setEditing(null);
                setError("");
                setNotice("");
                setLoading(true);
              }}
            >
              {data.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {platform(s.integrationPlatform)
                    ? " · " + platform(s.integrationPlatform)
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="quota-tools">
            <span className={attention ? "quota-attention" : "muted"}>
              {attention ? attention + " 项需要关注" : "暂无额度预警"}
            </span>
            <label>
              <input
                type="checkbox"
                checked={attentionOnly}
                onChange={(e) => setAttentionOnly(e.target.checked)}
              />
              仅看需要关注
            </label>
          </div>
        </div>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setError("");
              setLoading(true);
              setRevision((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      )}
      {loading && (
        <p role="status" className="empty">
          正在读取站点用量…
        </p>
      )}
      {!loading && !error && !site && <p className="empty">此商户暂无站点。</p>}
      {displayed && (
        <>
          <div className="table-wrap quota-table">
            <table>
              <thead>
                <tr>
                  <th>项目</th>
                  <th>已用 / 预留</th>
                  <th>上限 / 剩余</th>
                  <th>周期 / 来源</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const info = metrics[row.metric];
                  const state = status(row);
                  return (
                    <tr key={row.metric}>
                      <th scope="row">
                        <strong>{info.name}</strong>
                        <small>{info.basis}</small>
                      </th>
                      <td data-column="已用 / 预留">
                        <strong>{quantity(row.used, row.metric)}</strong>
                        {row.metric !== "CONTACTS" && (
                          <small>预留 {number.format(row.reserved)}</small>
                        )}
                      </td>
                      <td data-column="上限 / 剩余">
                        <strong>{quantity(row.cap, row.metric)}</strong>
                        {row.remaining !== null && (
                          <small>剩余 {number.format(row.remaining)}</small>
                        )}
                        <Meter row={row} />
                      </td>
                      <td data-column="周期 / 来源">
                        {period(row)}
                        <small>
                          {source[row.source]}
                          {row.cap !== null && row.bonus > 0
                            ? " + 本期赠送"
                            : ""}
                        </small>
                      </td>
                      <td>
                        <span className={"badge " + state.tone}>
                          {state.label}
                        </span>
                        {state.attention && !row.blocked && (
                          <small>
                            {row.mode === "enforce" ? "拦截模式" : "观察模式"}
                          </small>
                        )}
                      </td>
                      <td className="quota-row-action">
                        {role === "OWNER" ? (
                          <button
                            type="button"
                            className="secondary"
                            aria-label={
                              (row.available ? "管理" : "详情") + info.name
                            }
                            onClick={() => setEditing(row)}
                          >
                            {row.available ? "管理" : "详情"}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!rows.length && (
              <p className="empty">当前站点没有需要关注的项目。</p>
            )}
          </div>
          <div className="quota-legend">
            <span>
              <i /> 已用 <i /> 已预留
            </span>
            <span>剩余额度已扣除预留 · 套餐权益见「套餐与计费」</span>
          </div>
          <details className="quota-history">
            <summary>本站点调额记录</summary>
            {displayed.records.length ? (
              <ul>
                {displayed.records.map((entry) => (
                  <li key={entry.id}>
                    <strong>
                      {metrics[entry.result.metric].name} ·{" "}
                      {entry.result.action === "grant"
                        ? "赠送额度"
                        : "修改上限"}
                    </strong>
                    <span>
                      {quantity(entry.before.cap, entry.result.metric)} →{" "}
                      {quantity(entry.result.cap, entry.result.metric)} ·{" "}
                      {entry.reason}
                    </span>
                    <small>
                      {new Date(entry.createdAt).toLocaleString("zh-CN")}
                    </small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">此站点暂无调额记录。</p>
            )}
          </details>
        </>
      )}
      {site && editing && (
        <QuotaEditor
          row={editing}
          organizationId={organizationId}
          site={site}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice(metrics[editing.metric].name + "额度已更新。");
            setError("");
            setLoading(true);
            setRevision((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
