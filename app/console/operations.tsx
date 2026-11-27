"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { TenantBilling, PricingManager } from "../billing";
import { TenantQuotas } from "../site-quotas";
import {
  Brand,
  Button,
  Card,
  DataTable,
  Dialog,
  Empty,
  FilterBar,
  Notice,
  PageHeader,
  StatusBadge,
  Tabs,
} from "../ui";

export type Actor = { id: string; email: string; role: string };
type Tenant = {
  id: string;
  version: number;
  tenantName: string;
  provisionStatus: string;
  enforcementEnabled: boolean;
  awsStatus: string;
  localPaused: boolean;
  pauseReason: string | null;
  syncError: string | null;
  limitMode: string;
  ratePerSecond: number | null;
  rollingDayLimit: number | null;
  lastSyncedAt: string | null;
  findings?: { Description?: string; Impact?: string }[];
};
type Merchant = {
  id: string;
  name: string;
  sendingTenants: Tenant[];
  sites: {
    id: string;
    name: string;
    emailProvider: {
      provider: string;
      brandDomain: string;
      configurationSetName?: string;
      connectionStatus: string;
    } | null;
  }[];
  events?: { type: string; _count: number }[];
};
type Row = Record<string, any>;
const sections = [
  "运营概览",
  "商户管理",
  "套餐与定价",
  "积压审核",
  "告警中心",
  "操作记录",
  "管理员管理",
];
const merchantTabs = [
  "套餐与计费",
  "用量与额度",
  "发送管理",
  "概览",
  "操作记录",
];
const listSearches: Record<string, { label: string; fields: string[] }> = {
  告警中心: {
    label: "搜索告警或商户",
    fields: ["kind", "message", "organizationId", "status"],
  },
  操作记录: {
    label: "搜索操作、原因或请求 ID",
    fields: ["action", "reason", "id", "actorId", "status"],
  },
  管理员管理: { label: "搜索邮箱或角色", fields: ["email", "role"] },
};
const statusNames: Record<string, string> = {
  SENT: "发送",
  DELIVERED: "送达",
  BOUNCED: "退信",
  COMPLAINED: "投诉",
  OPENED: "打开",
  CLICKED: "点击",
  DELIVERY_DELAYED: "延迟",
  SUPPRESSED: "已抑制",
  ACTIVE: "订阅有效",
  NONE: "未订阅",
  PAST_DUE: "付款失败",
  CANCELED: "已结束",
  EXPIRED: "已到期",
  PAUSED: "已暂停",
  ENABLED: "允许发送",
  REINSTATED: "允许发送",
  DISABLED: "AWS 暂停",
  UNKNOWN: "待确认",
  READY: "已就绪",
  PENDING: "等待处理",
  RUNNING: "执行中",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  HELD: "待审核",
  OPEN: "未处理",
  RESOLVED: "已处理",
  observe: "观察",
  enforce: "拦截",
  OWNER: "平台所有者",
  OPERATOR: "平台运营",
  VIEWER: "只读人员",
};
const label = (x: string) => statusNames[x] ?? x;
const time = (value: string | null) =>
  value ? new Date(value).toLocaleString("zh-CN") : "尚未同步";
function Badge({ value }: { value: string }) {
  const tone = ["DISABLED", "FAILED", "暂停"].includes(value)
    ? "critical"
    : ["HELD", "OPEN", "PAST_DUE", "PENDING"].includes(value)
      ? "warning"
      : [
            "ENABLED",
            "REINSTATED",
            "SUCCEEDED",
            "READY",
            "RESOLVED",
            "ACTIVE",
          ].includes(value)
        ? "success"
        : "neutral";
  return <StatusBadge tone={tone}>{label(value)}</StatusBadge>;
}

export default function Operations({ actor }: { actor: Actor }) {
  const commandIds = useRef(new Map<string, string>());
  const [section, setSection] = useState("运营概览");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<Row>({});
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [billingRows, setBillingRows] = useState<Row[]>([]);
  const [detailTab, setDetailTab] = useState("套餐与计费");
  const [billingFilter, setBillingFilter] = useState("all");
  const [detail, setDetail] = useState<Merchant | null>(null);
  const [sectionRows, setSectionRows] = useState<Record<string, Row[]>>({});
  const rows = sectionRows[section] ?? [];
  const [listQueries, setListQueries] = useState<Record<string, string>>({});
  const search = listSearches[section];
  const listQuery = listQueries[section] ?? "";
  const term = listQuery.trim().toLowerCase();
  const filteredRows =
    search && term
      ? rows.filter((row) =>
          search.fields.some((field) => {
            const value = String(row[field] ?? "");
            return (
              value.toLowerCase().includes(term) ||
              label(value).toLowerCase().includes(term)
            );
          }),
        )
      : rows;
  const listSearch = search && (
    <div className="toolbar">
      <input
        className="list-search"
        type="search"
        aria-label={search.label}
        placeholder={search.label}
        value={listQuery}
        onChange={(event) => {
          const value = event.target.value;
          setListQueries((previous) => ({ ...previous, [section]: value }));
        }}
      />
    </div>
  );

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Row | null>(null);
  const [pending, setPending] = useState<{
    action: string;
    tenant: Tenant;
    org: string;
  } | null>(null);
  const [taskFilter, setTaskFilter] = useState({
    org: "",
    campaign: "",
    from: "",
    to: "",
  });
  const [reauth, setReauth] = useState(false);
  const [quotaRefresh, setQuotaRefresh] = useState(0);
  const [authAudit, setAuthAudit] = useState<Row[]>([]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const setRows = (items: Row[]) =>
      setSectionRows((previous) => ({ ...previous, [section]: items }));
    if (section === "运营概览") setOverview(await api("core/overview"));
    if (section === "商户管理") {
      const data = await api(
        `core/organizations?q=${encodeURIComponent(query)}&page=${page}&status=${filter}&billingStatus=${billingFilter}`,
      );
      setMerchants(data.items);
      setBillingRows(data.billing ?? []);
      setTotal(data.total);
    }
    if (section === "积压审核") {
      setRows(
        await api(
          `core/tasks?organizationId=${encodeURIComponent(taskFilter.org)}&campaignId=${encodeURIComponent(taskFilter.campaign)}&from=${encodeURIComponent(taskFilter.from)}&to=${encodeURIComponent(taskFilter.to)}`,
        ),
      );
      setSelected([]);
    }
    if (section === "告警中心") setRows(await api("core/alerts"));
    if (section === "操作记录") setRows(await api("core/operations"));
    if (section === "管理员管理") {
      const data = await api("admins");
      setRows(data.admins);
      setAuthAudit(data.audit);
    }
  }
  useEffect(() => {
    void run(load);
  }, [actor, section, page, filter, billingFilter]);
  async function open(id: string) {
    if (id !== detail?.id) setDetailTab("套餐与计费");
    setDetail(await api(`core/organizations/${id}`));
  }
  async function command(input: Row) {
    const key = JSON.stringify({ actorId: actor.id, ...input });
    const operationId = commandIds.current.get(key) ?? crypto.randomUUID();
    commandIds.current.set(key, operationId);
    let result;
    try {
      result = await api("core/commands", { ...input, operationId });
    } catch (error) {
      setNotice(
        `操作 ID：${operationId}。请先在操作记录确认结果；再次提交相同内容将复用此 ID。`,
      );
      throw error;
    }
    setNotice(
      `操作 ${result.id}：${label(result.status)}。异步操作可在操作记录中查询。`,
    );
    setPending(null);
    setReview(null);
    if (detail) await open(detail.id);
    await load();
  }
  const tenant = detail?.sendingTenants[0];
  const dialogTitle = reauth
    ? "再次验证身份"
    : review
      ? "审核选定邮件"
      : pending?.action === "resume"
        ? "恢复商户发送权限"
        : pending?.action === "pause"
          ? "暂停商户发送"
          : "处理告警";
  function closeDialog() {
    setPending(null);
    setReauth(false);
    setReview(null);
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand />
        <nav aria-label="主导航">
          {sections
            .filter((x) => x !== "管理员管理" || actor.role === "OWNER")
            .map((name) => (
              <button
                type="button"
                key={name}
                aria-current={section === name ? "page" : undefined}
                onClick={() => {
                  setSection(name);
                  setDetail(null);
                  setPage(1);
                }}
              >
                {name}
              </button>
            ))}
        </nav>
        <div className="account">
          <Badge value={actor.role} />
          <p>{actor.email}</p>
          <Button className="link" onClick={() => setReauth(true)}>
            再次验证
          </Button>
          <Button
            className="link"
            onClick={() =>
              run(async () => {
                await api("auth", { action: "logout" });
                location.replace("/");
              })
            }
          >
            退出
          </Button>
        </div>
      </aside>
      <main className="workspace">
        <PageHeader
          title={detail ? detail.name : section}
          breadcrumb={
            detail && (
              <Button className="link" onClick={() => setDetail(null)}>
                ← 商户管理
              </Button>
            )
          }
          action={
            <Button
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await load();
                  if (detail) {
                    await open(detail.id);
                    setQuotaRefresh((count) => count + 1);
                  }
                })
              }
            >
              {busy ? "更新中…" : "刷新状态"}
            </Button>
          }
        />
        {error && <Notice tone="critical">{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
        {section === "运营概览" && (
          <>
            <div className="section-heading">
              <h2>发送运行状况</h2>
              <span className="muted">已接入租户 · 滚动 24 小时</span>
            </div>
            <div className="metrics">
              {[
                ["商户总数", "organizations"],
                ["已接入租户", "tenants"],
                ["发送提交成功", "sent"],
                ["暂停商户", "paused"],
                ["待审任务", "held"],
                ["未处理告警", "alerts"],
              ].map(([name, key]) => (
                <Card className="summary-card" key={key}>
                  <span>{name}</span>
                  <strong>{overview[key] ?? "—"}</strong>
                </Card>
              ))}
            </div>
            <Card className="callout">
              <div>
                <h2>恢复发送前，先检查积压任务</h2>
                <p>
                  恢复商户发送权限后，历史待审邮件仍会保留。审核具体任务并释放，才能继续发送。
                </p>
              </div>
              <Button onClick={() => setSection("积压审核")}>
                查看待审任务
              </Button>
            </Card>
            <div className="two-col">
              <Card>
                <h2>逐商户启用额度</h2>
                <p>
                  先观察发送量，再设置每秒速率和滚动 24
                  小时上限。切换到拦截模式后，超额任务会等待额度恢复。
                </p>
                <Button
                  className="secondary"
                  onClick={() => setSection("商户管理")}
                >
                  查看商户
                </Button>
              </Card>
              <Card>
                <h2>先处理影响发送的异常</h2>
                <p>
                  信誉暂停和状态同步失败会阻止或暂缓发送。进入告警中心查看原因与处理状态。
                </p>
                <Button
                  className="secondary"
                  onClick={() => setSection("告警中心")}
                >
                  查看告警
                </Button>
              </Card>
            </div>
          </>
        )}
        {section === "商户管理" && !detail && (
          <Card className="list-card">
            <FilterBar
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                void run(load);
              }}
            >
              <input
                aria-label="搜索商户或域名"
                placeholder="搜索商户名称或发送域名"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button>查询</Button>
              <select
                aria-label="商户状态筛选"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">全部发送状态</option>
                <option value="paused">暂停发送</option>
                <option value="connected">已接入租户</option>
                <option value="pending">未接入租户</option>
              </select>
              <select
                aria-label="计费状态筛选"
                value={billingFilter}
                onChange={(e) => {
                  setBillingFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">全部计费状态</option>
                <option value="paid">付费用户</option>
                <option value="free">免费 / 未订阅</option>
                <option value="overdue">付款失败</option>
                <option value="expiring">七天内结束订阅</option>
                <option value="warning">发送额度达 80%</option>
              </select>
            </FilterBar>
            <DataTable label="商户与站点列表">
              <table>
                <thead>
                  <tr>
                    <th>商户 / 站点</th>
                    <th>发送域名</th>
                    <th>租户接入</th>
                    <th>发送状态</th>
                    <th>额度模式</th>
                    <th>套餐与月费</th>
                  </tr>
                </thead>
                <tbody>
                  {merchants
                    .filter(
                      (m) =>
                        filter === "all" ||
                        (filter === "paused"
                          ? m.sendingTenants.some((t) => t.localPaused)
                          : filter === "connected"
                            ? m.sendingTenants.some((t) => t.enforcementEnabled)
                            : !m.sendingTenants.some(
                                (t) => t.enforcementEnabled,
                              )),
                    )
                    .map((m) => (
                      <tr key={m.id}>
                        <td>
                          <Button
                            className="link name"
                            onClick={() => run(() => open(m.id))}
                          >
                            {m.name}
                          </Button>
                          <small>
                            {m.sites.map((s) => s.name).join(" · ") ||
                              "暂无站点"}
                          </small>
                        </td>
                        <td>
                          {m.sites
                            .map((s) => s.emailProvider?.brandDomain)
                            .filter(Boolean)
                            .join("、") || "未绑定"}
                        </td>
                        <td>
                          {m.sendingTenants[0]?.enforcementEnabled ? (
                            <Badge
                              value={m.sendingTenants[0].provisionStatus}
                            />
                          ) : (
                            "未接入"
                          )}
                        </td>
                        <td>
                          {m.sendingTenants[0] ? (
                            <Badge
                              value={
                                m.sendingTenants[0].localPaused
                                  ? "暂停"
                                  : m.sendingTenants[0].awsStatus
                              }
                            />
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {label(m.sendingTenants[0]?.limitMode ?? "observe")}
                        </td>
                        <td>
                          {billingRows
                            .filter((b) => b.organizationId === m.id)
                            .map((b) => (
                              <div key={b.id}>
                                <strong>
                                  {b.name} ·{" "}
                                  {b.monthlyCents == null
                                    ? "待核实"
                                    : `$${(b.monthlyCents / 100).toFixed(2)}/月`}
                                </strong>
                                <small>
                                  {b.provider} ·{" "}
                                  {b.environment === "TEST" ? "测试" : "正式"}
                                </small>
                                {b.plans.length ? (
                                  b.plans.map((p: Row) => (
                                    <small key={p.channel}>
                                      {(
                                        {
                                          EMAIL: "邮件",
                                          SMS: "SMS",
                                          WHATSAPP: "WhatsApp",
                                        } as Record<string, string>
                                      )[p.channel] ?? p.channel}{" "}
                                      · {p.name ?? "待核实"} · {label(p.status)}{" "}
                                      ·{" "}
                                      {p.currentPeriodEnd
                                        ? time(p.currentPeriodEnd)
                                        : "—"}
                                    </small>
                                  ))
                                ) : (
                                  <small>免费 / 未订阅</small>
                                )}
                              </div>
                            ))}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!merchants.length && (
                <Empty>暂无匹配商户。请调整查询条件。</Empty>
              )}
            </DataTable>
            <div className="pagination">
              <span>
                共 {total} 个商户 · 第 {page} 页
              </span>
              <Button
                className="secondary"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </Button>
              <Button
                className="secondary"
                disabled={page * 30 >= total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </Button>
            </div>
          </Card>
        )}
        {detail && (
          <>
            <Tabs
              label="商户详情"
              tabs={merchantTabs}
              selected={detailTab}
              onChange={setDetailTab}
            />
            <div
              role="tabpanel"
              id="merchant-tab-panel"
              aria-labelledby={`merchant-tab-${merchantTabs.indexOf(detailTab)}`}
            >
              {detailTab === "套餐与计费" && (
                <TenantBilling
                  key={detail.id}
                  organizationId={detail.id}
                  role={actor.role}
                />
              )}
              {detailTab === "用量与额度" && (
                <TenantQuotas
                  key={detail.id}
                  organizationId={detail.id}
                  role={actor.role}
                  refresh={quotaRefresh}
                />
              )}
              {detailTab === "发送管理" && (
                <div className="detail-grid">
                  <Card>
                    <h2>发送健康状态</h2>
                    {tenant ? (
                      <>
                        <Badge
                          value={tenant.localPaused ? "暂停" : tenant.awsStatus}
                        />
                        <dl>
                          <dt>SES 租户</dt>
                          <dd className="mono">{tenant.tenantName}</dd>
                          <dt>最新同步</dt>
                          <dd>{time(tenant.lastSyncedAt)}</dd>
                          <dt>受阻原因</dt>
                          <dd>
                            {tenant.pauseReason || tenant.syncError || "无"}
                          </dd>
                        </dl>
                        {tenant.findings?.map((f, i) => (
                          <Notice tone="critical">
                            {f.Impact} · {f.Description}
                          </Notice>
                        ))}
                        {actor.role !== "VIEWER" && (
                          <div className="actions">
                            <Button
                              className="danger-button"
                              disabled={busy}
                              onClick={() =>
                                setPending({
                                  action: "pause",
                                  tenant,
                                  org: detail.id,
                                })
                              }
                            >
                              暂停发送
                            </Button>
                            {actor.role === "OWNER" && (
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  setPending({
                                    action: "resume",
                                    tenant,
                                    org: detail.id,
                                  })
                                }
                              >
                                恢复发送权限
                              </Button>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <Empty>
                        该商户尚未接入 SES 租户。完成迁移后可设置发送策略。
                      </Empty>
                    )}
                  </Card>
                  <Card>
                    <h2>商户发送额度</h2>
                    {tenant && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          void run(() =>
                            command({
                              organizationId: detail.id,
                              version: tenant.version,
                              action: "policy",
                              limitMode: f.get("mode"),
                              ratePerSecond: f.get("rate")
                                ? Number(f.get("rate"))
                                : null,
                              rollingDayLimit: f.get("day")
                                ? Number(f.get("day"))
                                : null,
                              reason: f.get("reason"),
                            }),
                          );
                        }}
                        key={tenant.version}
                      >
                        <label>
                          每秒速率
                          <input
                            disabled={actor.role === "VIEWER"}
                            type="number"
                            name="rate"
                            min="0.01"
                            step="0.01"
                            defaultValue={tenant.ratePerSecond ?? ""}
                            placeholder="不限制"
                          />
                        </label>
                        <label>
                          滚动 24 小时上限
                          <input
                            disabled={actor.role === "VIEWER"}
                            type="number"
                            name="day"
                            min="1"
                            defaultValue={tenant.rollingDayLimit ?? ""}
                            placeholder="不限制"
                          />
                        </label>
                        <label>
                          执行方式
                          <select
                            name="mode"
                            defaultValue={tenant.limitMode}
                            disabled={actor.role === "VIEWER"}
                          >
                            <option value="observe">观察：统计并告警</option>
                            <option value="enforce">拦截：超额等待</option>
                          </select>
                        </label>
                        {actor.role !== "VIEWER" && (
                          <>
                            <label>
                              修改原因
                              <input
                                name="reason"
                                minLength={5}
                                maxLength={1000}
                                required
                              />
                            </label>
                            <Button disabled={busy}>保存发送设置</Button>
                          </>
                        )}
                      </form>
                    )}
                  </Card>
                </div>
              )}
              {detailTab === "操作记录" && (
                <Card>
                  <h2>商户操作记录</h2>
                  {((detail as unknown as Row).operations ?? []).map(
                    (r: Row) => (
                      <p key={r.id}>
                        {time(r.createdAt)} · {r.action} · {r.reason} ·{" "}
                        {r.status}
                      </p>
                    ),
                  )}
                  <p className="muted">
                    计费变更与赠送记录在“套餐与计费”内按站点展示。
                  </p>
                </Card>
              )}
              {detailTab === "概览" && (
                <Card>
                  <h2>站点与域名</h2>
                  <DataTable label="站点与域名">
                    <table>
                      <thead>
                        <tr>
                          <th>站点</th>
                          <th>服务商</th>
                          <th>域名</th>
                          <th>配置集</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.sites.map((s) => (
                          <tr key={s.id}>
                            <td>{s.name}</td>
                            <td>{s.emailProvider?.provider || "—"}</td>
                            <td>{s.emailProvider?.brandDomain || "—"}</td>
                            <td className="mono">
                              {s.emailProvider?.configurationSetName || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </DataTable>
                  <h2>近 30 天邮件事件</h2>
                  <div className="event-strip">
                    {detail.events?.length ? (
                      detail.events.map((e) => (
                        <span key={e.type}>
                          {label(e.type)}
                          <b>{e._count}</b>
                        </span>
                      ))
                    ) : (
                      <p className="muted">暂无邮件事件。</p>
                    )}
                  </div>
                </Card>
              )}
            </div>
          </>
        )}
        {section === "套餐与定价" && <PricingManager role={actor.role} />}
        {section === "积压审核" && (
          <Card className="list-card">
            <FilterBar
              onSubmit={(e) => {
                e.preventDefault();
                void run(load);
              }}
            >
              <input
                aria-label="商户 ID"
                placeholder="商户 ID（可选）"
                value={taskFilter.org}
                onChange={(e) =>
                  setTaskFilter({ ...taskFilter, org: e.target.value })
                }
              />
              <input
                aria-label="活动 ID"
                placeholder="活动 ID（可选）"
                value={taskFilter.campaign}
                onChange={(e) =>
                  setTaskFilter({ ...taskFilter, campaign: e.target.value })
                }
              />
              <label>
                开始时间
                <input
                  type="datetime-local"
                  value={taskFilter.from}
                  onChange={(e) =>
                    setTaskFilter({ ...taskFilter, from: e.target.value })
                  }
                />
              </label>
              <label>
                结束时间
                <input
                  type="datetime-local"
                  value={taskFilter.to}
                  onChange={(e) =>
                    setTaskFilter({ ...taskFilter, to: e.target.value })
                  }
                />
              </label>
              <Button disabled={busy}>筛选任务</Button>
            </FilterBar>
            <p className="muted">
              每次最多展示最早的 100
              条待审任务。请按同一商户选择；预览后批准的批次不会包含新增任务。
            </p>
            <div className="toolbar">
              <span>已选择 {selected.length} 条</span>
              {actor.role === "OWNER" && (
                <Button
                  disabled={!selected.length || busy}
                  onClick={() =>
                    run(async () => {
                      const chosen = rows.filter((r) =>
                        selected.includes(r.id),
                      );
                      if (
                        new Set(chosen.map((r) => r.organizationId)).size !== 1
                      )
                        throw new Error("一次只能审核同一商户的任务");
                      setReview(
                        await api("core/reviews", {
                          organizationId: chosen[0].organizationId,
                          taskIds: selected,
                        }),
                      );
                    })
                  }
                >
                  预览选定任务
                </Button>
              )}
            </div>
            <DataTable label="积压任务列表">
              <table>
                <thead>
                  <tr>
                    <th>选择</th>
                    <th>商户</th>
                    <th>任务</th>
                    <th>挂起原因</th>
                    <th>创建时间</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <input
                          aria-label={`选择任务 ${r.messageId}`}
                          type="checkbox"
                          disabled={actor.role !== "OWNER"}
                          checked={selected.includes(r.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, r.id]
                                : selected.filter((id) => id !== r.id),
                            )
                          }
                        />
                      </td>
                      <td className="mono">{r.organizationId}</td>
                      <td>
                        {r.kind}
                        <small>{r.messageId}</small>
                      </td>
                      <td>{r.reason}</td>
                      <td>{time(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <Empty>当前没有待审核的积压任务。</Empty>}
            </DataTable>
          </Card>
        )}
        {section === "告警中心" && (
          <Card className="list-card">
            {listSearch}
            <DataTable label="告警列表">
              <table>
                <thead>
                  <tr>
                    <th>告警</th>
                    <th>商户</th>
                    <th>状态</th>
                    <th>时间</th>
                    <th>处理</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.kind}</strong>
                        <small>{r.message}</small>
                      </td>
                      <td className="mono">{r.organizationId || "平台"}</td>
                      <td>
                        <Badge value={r.status} />
                      </td>
                      <td>{time(r.createdAt)}</td>
                      <td>
                        {actor.role !== "VIEWER" &&
                          r.organizationId &&
                          r.status === "OPEN" && (
                            <Button
                              className="secondary"
                              onClick={() =>
                                run(async () => {
                                  const merchant = await api(
                                    `core/organizations/${r.organizationId}`,
                                  );
                                  setPending({
                                    action: `alert-resolve:${r.id}`,
                                    tenant: merchant.sendingTenants[0],
                                    org: r.organizationId,
                                  });
                                })
                              }
                            >
                              标记已处理
                            </Button>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredRows.length && (
                <Empty>{term ? "没有匹配的记录。" : "暂无告警记录。"}</Empty>
              )}
            </DataTable>
          </Card>
        )}
        {section === "操作记录" && (
          <Card className="list-card">
            {listSearch}
            <DataTable label="业务操作记录">
              <table>
                <thead>
                  <tr>
                    <th>操作 / 请求 ID</th>
                    <th>操作者</th>
                    <th>原因</th>
                    <th>结果</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.action}
                        <small className="mono">{r.id}</small>
                      </td>
                      <td>
                        {r.actorId}
                        <small>{label(r.actorRole)}</small>
                      </td>
                      <td>
                        {r.reason}
                        <details>
                          <summary>修改前与结果</summary>
                          <pre>
                            {JSON.stringify(
                              {
                                before: r.before,
                                requested: r.input,
                                result: r.result,
                                error: r.error,
                              },
                              null,
                              2,
                            )}
                          </pre>
                        </details>
                      </td>
                      <td>
                        <Badge value={r.status} />
                      </td>
                      <td>{time(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredRows.length && (
                <Empty>
                  {term ? "没有匹配的记录。" : "暂无平台业务操作。"}
                </Empty>
              )}
            </DataTable>
          </Card>
        )}
        {section === "管理员管理" && (
          <>
            <Card>
              <h2>邀请平台管理员</h2>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(async () => {
                    const result = await api("admins", {
                      action: "create",
                      email: f.get("email"),
                      role: f.get("role"),
                      reason: f.get("reason"),
                    });
                    setNotice(`请安全传递一次性初始化链接：${result.setupUrl}`);
                    await load();
                  });
                }}
              >
                <label>
                  邮箱
                  <input type="email" name="email" required />
                </label>
                <label>
                  角色
                  <select name="role">
                    <option value="VIEWER">只读人员</option>
                    <option value="OPERATOR">平台运营</option>
                    <option value="OWNER">平台所有者</option>
                  </select>
                </label>
                <label>
                  原因
                  <input name="reason" minLength={5} required />
                </label>
                <Button disabled={busy}>创建账号</Button>
              </form>
            </Card>
            <Card className="list-card">
              {listSearch}
              <DataTable label="平台管理员列表">
                <table>
                  <thead>
                    <tr>
                      <th>账号</th>
                      <th>角色</th>
                      <th>状态</th>
                      <th>管理</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.email}</td>
                        <td>{label(r.role)}</td>
                        <td>{r.active ? "启用" : "停用"}</td>
                        <td>
                          <form
                            className="inline-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              void run(async () => {
                                const result = await api("admins", {
                                  action: f.get("action"),
                                  id: r.id,
                                  role: f.get("role"),
                                  reason: f.get("reason"),
                                });
                                if (result.setupUrl)
                                  setNotice(`重置链接：${result.setupUrl}`);
                                else
                                  setNotice("账号设置已更新，相关会话已撤销");
                                await load();
                              });
                            }}
                          >
                            <select aria-label="管理员操作" name="action">
                              <option value="revoke">撤销会话</option>
                              <option value="disable">停用账号</option>
                              <option value="reset">重置密码与验证器</option>
                              <option value="role">修改角色</option>
                            </select>
                            <select
                              name="role"
                              aria-label="目标角色"
                              defaultValue={r.role}
                            >
                              <option value="VIEWER">只读</option>
                              <option value="OPERATOR">运营</option>
                              <option value="OWNER">所有者</option>
                            </select>
                            <input
                              name="reason"
                              aria-label="账号操作原因"
                              placeholder="操作原因"
                              minLength={5}
                              required
                            />
                            <Button disabled={busy}>执行</Button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredRows.length && (
                  <Empty>
                    {term ? "没有匹配的管理员。" : "暂无平台管理员。"}
                  </Empty>
                )}
              </DataTable>
            </Card>
            <Card>
              <h2>认证与账号记录</h2>
              {authAudit.map((r) => (
                <p key={r.id} className="audit-line">
                  <time>{time(r.createdAt)}</time>
                  <span>{r.action}</span>
                  <span className="mono">{r.actorId}</span>
                </p>
              ))}
            </Card>
          </>
        )}
      </main>
      {(pending || reauth || review) && (
        <Dialog
          className="modal"
          label={dialogTitle}
          busy={busy}
          onClose={closeDialog}
        >
          <Button
            className="close secondary"
            aria-label="关闭对话框"
            onClick={closeDialog}
            disabled={busy}
          >
            ×
          </Button>
          <h2>{dialogTitle}</h2>
          {error && <Notice tone="critical">{error}</Notice>}
          {reauth ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  await api("auth", {
                    action: "reauth",
                    code: f.get("code"),
                  });
                  setReauth(false);
                  setNotice("已完成身份验证，五分钟内可执行敏感操作");
                });
              }}
            >
              <label>
                验证器验证码
                <input
                  name="code"
                  autoFocus
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  required
                />
              </label>
              <Button disabled={busy}>确认身份</Button>
            </form>
          ) : review ? (
            <>
              <p>
                此次审核仅包含下列 {review.tasks.length}{" "}
                条任务。有效期十五分钟；发送前会再次校验退订和业务状态。
              </p>
              <div className="review-list">
                {[...review.messages, ...review.conversations].map((m: Row) => (
                  <article key={m.id}>
                    <strong>{m.subject}</strong>
                    <p>{m.recipientEmail || m.toEmails.join("、")}</p>
                    <details>
                      <summary>查看正文文本</summary>
                      <pre>{m.previewText || "无正文文本"}</pre>
                    </details>
                    <small>
                      {time(m.createdAt)} · {m.campaignId || "会话 / 自动化"}
                    </small>
                  </article>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(async () => {
                    const merchant = await api(
                      `core/organizations/${review.batch.organizationId}`,
                    );
                    await command({
                      action: f.get("action"),
                      organizationId: review.batch.organizationId,
                      batchId: review.batch.id,
                      version: merchant.sendingTenants[0].version,
                      reason: f.get("reason"),
                    });
                  });
                }}
              >
                <label>
                  审核结果
                  <select name="action">
                    <option value="release">释放选定任务</option>
                    <option value="cancel">取消选定任务</option>
                  </select>
                </label>
                <label>
                  审核原因
                  <input name="reason" minLength={5} required />
                </label>
                <Button disabled={busy}>确认审核结果</Button>
              </form>
            </>
          ) : (
            pending && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(() =>
                    command({
                      action: pending.action.split(":")[0],
                      ...(pending.action.includes(":")
                        ? { alertId: pending.action.split(":")[1] }
                        : {}),
                      organizationId: pending.org,
                      version: pending.tenant.version,
                      reason: f.get("reason"),
                    }),
                  );
                }}
              >
                <p>
                  {pending.action === "resume"
                    ? "仅恢复新邮件发送权限。已挂起的邮件仍需单独审核。"
                    : pending.action === "pause"
                      ? "该商户的新任务和未发送任务将进入待审状态。"
                      : "处理记录将保留在操作日志中。"}
                </p>
                <label>
                  操作原因
                  <input
                    name="reason"
                    minLength={5}
                    maxLength={1000}
                    autoFocus
                    required
                  />
                </label>
                <Button disabled={busy}>确认操作</Button>
              </form>
            )
          )}
        </Dialog>
      )}
    </div>
  );
}
