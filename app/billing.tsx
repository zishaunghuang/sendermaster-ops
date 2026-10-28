"use client";
import { useEffect, useRef, useState } from "react";
type Data = Record<string, any>;
const money = (cents: number | null | undefined) =>
  cents == null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(cents / 100);
const date = (value?: string) =>
  value ? new Date(value).toLocaleString("zh-CN") : "—";
const names: Record<string, string> = {
  EMAIL: "邮件",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  PUSH: "Web Push",
  ACTIVE: "订阅有效",
  NONE: "未订阅",
  PENDING: "付款待确认",
  PAST_DUE: "付款失败",
  CANCELED: "已结束",
  CONFLICT: "需要核实",
  UNKNOWN: "待核实",
  PAUSED: "暂停",
  EXPIRED: "已到期",
  DRAFT: "草稿",
  PUBLISHED: "已发布",
  RETIRED: "已停售",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  RUNNING: "处理中",
};
export async function billingApi(path: string, input?: unknown) {
  const res = await fetch("/api/core/billing/" + path, {
    method: input === undefined ? "GET" : "POST",
    headers: input === undefined ? {} : { "content-type": "application/json" },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? "计费操作未完成");
  return value;
}
function useCommands() {
  const ids = useRef(new Map<string, string>());
  return async (path: string, input: Data) => {
    const key = JSON.stringify({ path, input });
    const id = ids.current.get(key) ?? crypto.randomUUID();
    ids.current.set(key, id);
    const result = await billingApi(path, { ...input, operationId: id });
    if (result.state !== "SUCCEEDED")
      throw new Error(
        `操作 ${result.id}：${names[result.state] ?? result.state}。请核实结果，不要重复创建操作。`,
      );
    return result;
  };
}
function Meter({
  label,
  used,
  limit,
  bonus = 0,
}: {
  label: string;
  used?: number;
  limit?: number | null;
  bonus?: number;
}) {
  const known = typeof used === "number" && limit !== undefined;
  return (
    <div className="billing-meter">
      <span>{label}</span>
      <div>
        <strong>{known ? used.toLocaleString() : "—"}</strong>
        <span>
          {" "}
          /{" "}
          {known
            ? limit === null
              ? "不限量"
              : limit!.toLocaleString()
            : "待核实"}
        </span>
        {known && limit !== null && limit! > 0 && (
          <b>{Math.round((used / limit!) * 100)}%</b>
        )}
      </div>
      {known && limit !== null && limit! > 0 ? (
        <progress
          aria-label={label}
          value={Math.min(used, limit!)}
          max={limit!}
        />
      ) : (
        <div className="billing-track" />
      )}
      <small>
        {known && limit !== null
          ? `剩余 ${Math.max(0, limit! - used).toLocaleString()}`
          : known
            ? "本期不限量"
            : "额度核实后展示"}
        {bonus > 0 ? ` · 含本期赠送 ${bonus.toLocaleString()}` : ""}
      </small>
    </div>
  );
}

function BillingDialog({
  label,
  busy,
  onClose,
  children,
}: {
  label: string;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => {
      ref.current?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="billing-modal"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

export function TenantBilling({
  organizationId,
  role,
}: {
  organizationId: string;
  role: string;
}) {
  const [data, setData] = useState<Data | null>(null),
    [siteId, setSiteId] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState(""),
    [planKey, setPlanKey] = useState(""),
    [reason, setReason] = useState(""),
    [effective, setEffective] = useState("next_billing_date"),
    [quote, setQuote] = useState<Data | null>(null),
    [grant, setGrant] = useState(false),
    [duration, setDuration] = useState(""),
    [priceEditor, setPriceEditor] = useState(false);
  const command = useCommands(),
    version = useRef(0);
  const owner = role === "OWNER";
  const load = async () => {
    const v = ++version.current;
    try {
      const next = await billingApi(
        `organization/${encodeURIComponent(organizationId)}${siteId ? "?siteId=" + encodeURIComponent(siteId) : ""}`,
      );
      if (v === version.current) setData(next);
    } catch (e) {
      if (v === version.current) setError((e as Error).message);
    }
  };
  useEffect(() => {
    setData(null);
    setError("");
    setChannel("");
    setQuote(null);
    setPriceEditor(false);
    setNotice("");
    void load();
    return () => {
      version.current++;
    };
  }, [organizationId, siteId]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!data)
    return (
      <section className="panel">
        {error ? (
          <p role="alert" className="notice error">
            {error}
            <button onClick={load}>重试</button>
          </p>
        ) : (
          "正在读取站点套餐…"
        )}
      </section>
    );
  if (!data.selected)
    return <section className="panel">此组织暂无站点。</section>;
  const usage = data.commerce?.usage,
    account = data.account,
    subscriptions = data.commerce?.channelSubscriptions?.subscriptions ?? [];
  const email = (data.plans ?? []).find(
    (p: Data) => p.key === (usage?.planKey ?? account?.planKey ?? "free"),
  );
  const contracts = [{ channel: "EMAIL", ...account }, ...subscriptions];
  const active = contracts.filter((c: Data) => c.status === "ACTIVE");
  const total = active.some(
    (c: Data) => !data.plans.find((p: Data) => p.key === c.planKey),
  )
    ? null
    : active.reduce(
        (n: number, c: Data) =>
          n +
          (data.plans.find((p: Data) => p.key === c.planKey)?.priceCents ?? 0),
        0,
      );
  const editable = owner && data.canMutate;
  const choices = (data.plans ?? []).filter(
    (p: Data) => p.channel === channel && p.purchasable,
  );
  const operationInput = {
    siteId: data.selected.id,
    environment: data.environment,
    reason,
  };
  const open = (ch: string) => {
    setChannel(ch);
    setPlanKey("");
    setReason("");
    setQuote(null);
    setEffective("next_billing_date");
    setDuration("");
  };
  const renewal = (ch: string, action: string) =>
    run(async () => {
      await command("manage", { ...operationInput, channel: ch, action });
      setNotice("续订设置已提交，刷新后确认支付方状态。");
      setChannel("");
    });
  return (
    <div className="billing-content">
      <div className="billing-site-row">
        <label>
          站点
          <select
            aria-label="计费站点"
            disabled={busy}
            value={data.selected.id}
            onChange={(e) => setSiteId(e.target.value)}
          >
            {data.sites.map((s: Data) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <span className="badge">
          {data.environment === "TEST" ? "测试环境" : "正式环境"}
        </span>
        <span className="mono">{data.selected.id}</span>
        <span>
          {account?.provider ??
            (data.selected.integrationPlatform === "custom"
              ? "DODO"
              : "SHOPIFY")}
        </span>
        <button
          className="secondary"
          disabled={busy || !editable}
          onClick={() =>
            run(async () => {
              await command("sync", {
                siteId: data.selected.id,
                environment: data.environment,
                reason: "运营手动核实订阅与付款状态",
              });
            })
          }
        >
          核实订阅状态
        </button>
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {!data.canMutate && (
        <p className="notice">
          {data.selected.integrationPlatform === "shopify"
            ? "Shopify 站点在这里查看合同；套餐变更由 Shopify 付款流程处理。"
            : "此站点尚未开放 Dodo 付款，请先完成支付配置。"}
        </p>
      )}
      <section className="panel billing-total">
        <div>
          <span>月度订阅合计</span>
          <h2>
            {money(total)} <small>/ 月</small>
          </h2>
        </div>
        <p>各渠道独立续费，税费与实际扣款以支付方账单为准。</p>
        <span className="muted">最近核实 {date(account?.lastSyncedAt)}</span>
      </section>
      <section className="panel" aria-label="邮件套餐">
        <div className="billing-card-heading">
          <div>
            <h2>
              邮件套餐{" "}
              <span className="badge">
                {names[account?.status ?? "NONE"] ?? account?.status}
              </span>
            </h2>
            <p>
              {email?.name ?? account?.planKey ?? "免费套餐"} ·{" "}
              {money(email?.priceCents)} / 月
              {email?.scopeSiteId ? " · 专属价格" : ""}
            </p>
          </div>
          <div>
            <small>
              {account?.cancelAtPeriodEnd ? "权益结束" : "下次续费"}{" "}
              {date(account?.currentPeriodEnd)}
            </small>
            <button
              className="secondary"
              disabled={!editable || busy}
              onClick={() => open("EMAIL")}
            >
              更换邮件套餐
            </button>
          </div>
        </div>
        <div className="billing-email-meters">
          <Meter
            label="邮件联系人"
            used={usage?.contacts}
            limit={usage?.contactLimit}
          />
          <Meter
            label="邮件发送（含预留）"
            used={usage?.emails}
            limit={usage?.emailLimit}
            bonus={usage?.bonusEmails}
          />
        </div>
        {data.commerce?.scheduledPlanKey && (
          <p className="notice">
            已预约下期切换：
            {data.plans.find(
              (p: Data) => p.key === data.commerce.scheduledPlanKey,
            )?.name ?? data.commerce.scheduledPlanKey}
          </p>
        )}
      </section>
      <div className="billing-channel-grid">
        {["SMS", "WHATSAPP"].map((ch) => {
          const s = subscriptions.find((s: Data) => s.channel === ch);
          const p = data.plans.find((p: Data) => p.key === s?.planKey);
          return (
            <section
              className="panel"
              key={ch}
              aria-label={names[ch] + "月套餐"}
            >
              <h2>
                {names[ch]} 月套餐{" "}
                <span className="badge">
                  {names[s?.status ?? "NONE"] ?? s?.status}
                </span>
              </h2>
              <p>
                {money(s?.priceCents)} / 月{ch === "SMS" ? " · 美国" : ""}
                {p?.scopeSiteId ? " · 专属价格" : ""}
              </p>
              <Meter
                label={ch === "SMS" ? "本期使用段数" : "本期使用条数"}
                used={
                  !s?.syncFailed && s?.status === "ACTIVE" ? s.used : undefined
                }
                limit={s?.units}
                bonus={s?.bonusUnits}
              />
              {s?.syncFailed && (
                <p className="notice">订阅核实延迟，额度暂不展示。</p>
              )}
              <p>
                {s?.cancelAtPeriodEnd ? "权益结束" : "下次续费"}{" "}
                {date(s?.currentPeriodEnd)}
              </p>
              {s?.scheduledPlanKey && (
                <p className="notice">
                  已预约下期变更：
                  {data.plans.find((p: Data) => p.key === s.scheduledPlanKey)
                    ?.name ?? s.scheduledPlanKey}
                </p>
              )}
              <button
                className="secondary"
                disabled={!editable || busy}
                onClick={() => open(ch)}
              >
                更换 {names[ch]} 套餐
              </button>
            </section>
          );
        })}
      </div>
      <section className="panel" aria-label="Web Push">
        <h2>Web Push</h2>
        <Meter
          label="本期发送（含预留）"
          used={usage?.push}
          limit={usage?.pushLimit}
        />
        <p className="muted">
          沿用当前站点权益；独立售价确认后再开放订阅管理。
        </p>
      </section>
      <div className="billing-card-heading">
        <p>CRM、数据分析、A/B 测试免费；技术专家服务按付费套餐权益提供。</p>
        <button
          className="secondary"
          disabled={!editable || busy}
          onClick={() => {
            setGrant(true);
            setReason("");
          }}
        >
          赠送本期额度
        </button>
      </div>
      {owner && (
        <button
          className="secondary"
          onClick={() => setPriceEditor(!priceEditor)}
        >
          {priceEditor ? "收起专属定价" : "为此站点创建专属价格"}
        </button>
      )}
      {priceEditor && (
        <PricingManager role={role} scopeSiteId={data.selected.id} />
      )}
      {(data.terms ?? []).length > 0 && (
        <section className="panel">
          <h2>限时专属价格</h2>
          {data.terms.map((t: Data) => (
            <p key={t.id}>
              {names[t.channel]} · {date(t.startsAt)} 至 {date(t.endsAt)} ·
              到期恢复{" "}
              {data.plans.find((p: Data) => p.key === t.revertKey)?.name ??
                t.revertKey}{" "}
              ·{" "}
              {t.state === "REVIEW"
                ? "需要核实恢复结果"
                : t.state === "COMPLETED"
                  ? "已恢复"
                  : t.state === "SUPERSEDED"
                    ? "已被后续变更替代"
                    : "按约定等待切换"}
            </p>
          ))}
        </section>
      )}
      <section className="panel">
        <h2>电话号码</h2>
        {data.numbers.length ? (
          data.numbers.map((n: Data) => (
            <p key={n.id}>
              {n.externalId} · {n.country ?? "—"} · {n.status}
            </p>
          ))
        ) : (
          <p className="muted">暂无在用号码。</p>
        )}
        <p className="muted">号码费用独立核算，不计入上述渠道月费。</p>
        {(data.numberCosts ?? []).map((c: Data) => (
          <p key={c.id}>
            {date(c.occurredAt)} · {c.purpose} · {c.currency}{" "}
            {c.amountMicros == null
              ? "待对账"
              : (c.amountMicros / 1000000).toFixed(4)}{" "}
            · {c.status}
          </p>
        ))}
      </section>
      <section className="panel">
        <h2>额度赠送记录</h2>
        {data.grants.length ? (
          data.grants.map((g: Data) => (
            <p key={g.id}>
              {names[g.channel]} +{g.units.toLocaleString()} · {g.reason} ·{" "}
              {date(g.expiresAt)} 失效
            </p>
          ))
        ) : (
          <p className="muted">暂无赠送额度。</p>
        )}
      </section>
      <section className="panel">
        <h2>计费操作记录</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>操作</th>
                <th>原因</th>
                <th>操作人</th>
                <th>状态 / 操作 ID</th>
              </tr>
            </thead>
            <tbody>
              {data.records.map((r: Data) => (
                <tr key={r.id}>
                  <td>{date(r.createdAt)}</td>
                  <td>{r.action}</td>
                  <td>{r.reason}</td>
                  <td>{r.actorId}</td>
                  <td>
                    {r.result?.pending
                      ? "已提交，待支付方核实"
                      : (names[r.state] ?? r.state)}
                    <small>{r.id}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {channel && (
        <BillingDialog
          label="更换套餐"
          busy={busy}
          onClose={() => {
            setChannel("");
            setQuote(null);
          }}
        >
          <h2>{names[channel]} 套餐与续订</h2>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <p>变更不会重置已使用额度。请先查看价格和生效时间。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (quote) {
                  const result = await command("confirm", {
                    ...operationInput,
                    quoteOperationId: quote.id,
                  });
                  setNotice(
                    result.result?.merchantPaymentRequired
                      ? "已生成变更，需商户在账单页完成付款。"
                      : "套餐变更已提交，等待支付方核实。",
                  );
                  setChannel("");
                } else {
                  const r = await command("preview", {
                    ...operationInput,
                    channel,
                    planKey,
                    effective,
                    ...(duration ? { durationMonths: Number(duration) } : {}),
                  });
                  setQuote(r);
                }
              });
            }}
          >
            <label>
              目标月套餐
              <select
                required
                disabled={busy || !!quote}
                value={planKey}
                onChange={(e) => {
                  setPlanKey(e.target.value);
                  setDuration("");
                }}
              >
                <option value="">选择套餐</option>
                {choices.map((p: Data) => (
                  <option key={p.key} value={p.key}>
                    {p.name} · {money(p.priceCents)} / 月
                    {p.scopeSiteId ? " · 专属价格" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              生效时间
              <select
                disabled={busy || !!quote}
                value={effective}
                onChange={(e) => setEffective(e.target.value)}
              >
                <option value="next_billing_date">下个账期</option>
                {channel === "EMAIL" && (
                  <option value="immediately">
                    邮件升级立即生效，按支付方补差价
                  </option>
                )}
              </select>
            </label>
            {choices.find((p: Data) => p.key === planKey)?.scopeSiteId && (
              <label>
                专属价格持续账期数（留空则持续生效）
                <input
                  type="number"
                  min={1}
                  max={36}
                  disabled={busy || !!quote}
                  value={duration}
                  onChange={(e) => {
                    setDuration(e.target.value);
                    setEffective("next_billing_date");
                  }}
                />
              </label>
            )}
            <label>
              修改原因
              <textarea
                minLength={5}
                maxLength={1000}
                required
                disabled={busy || !!quote}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {quote && (
              <div className="notice">
                <p>
                  本次应收：{money(quote.result.amountCents)} · 下期月费：
                  {money(quote.result.nextPriceCents)}
                </p>
                <p>
                  生效时间：
                  {quote.result.effectiveAt
                    ? date(quote.result.effectiveAt)
                    : "付款核实后生效"}
                </p>
                {quote.result.contactWarning && (
                  <p>{quote.result.contactWarning}</p>
                )}
                {quote.result.term && (
                  <p>
                    持续 {quote.result.term.months} 个账期后恢复原套餐：
                    {data.plans.find(
                      (p: Data) => p.key === quote.result.term.revertKey,
                    )?.name ?? quote.result.term.revertKey}
                    。已取消续订时不会自动恢复续订。
                  </p>
                )}
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setChannel("");
                  setQuote(null);
                }}
              >
                关闭
              </button>
              {quote && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => setQuote(null)}
                >
                  重新选择
                </button>
              )}
              <button disabled={busy || !planKey || reason.length < 5}>
                {quote ? "确认套餐变更" : "预览费用"}
              </button>
            </div>
            <div className="actions billing-renewal-actions">
              {["cancel", "resume", "cancel-scheduled"].map((action) => (
                <button
                  key={action}
                  type="button"
                  className="secondary"
                  disabled={busy || reason.length < 5 || !!quote}
                  onClick={() => {
                    if (
                      window.confirm(
                        (
                          {
                            cancel: "确认在本期结束后取消续订？",
                            resume: "确认恢复自动续订？",
                            "cancel-scheduled": "确认撤销已预约的套餐变更？",
                          } as Data
                        )[action],
                      )
                    )
                      void renewal(channel, action);
                  }}
                >
                  {
                    (
                      {
                        cancel: "取消续订",
                        resume: "恢复续订",
                        "cancel-scheduled": "撤销预约变更",
                      } as Data
                    )[action]
                  }
                </button>
              ))}
            </div>
          </form>
        </BillingDialog>
      )}
      {grant && (
        <BillingDialog
          label="赠送本期额度"
          busy={busy}
          onClose={() => setGrant(false)}
        >
          <h2>赠送本期额度</h2>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const selection = String(f.get("period")).split("|");
                await command("grant", {
                  ...operationInput,
                  channel: selection[0],
                  periodId: selection[1],
                  units: Number(f.get("units")),
                  expiresAt: new Date(String(f.get("expires"))).toISOString(),
                });
                setGrant(false);
                setNotice("本期赠送额度已发放，原始用量保留。");
              });
            }}
          >
            <label>
              渠道 / 当前账期
              <select name="period" required>
                {data.periods.flatMap((p: Data) => {
                  const ch = p.periodKey.startsWith("SMS:")
                    ? "SMS"
                    : p.periodKey.startsWith("WHATSAPP:")
                      ? "WHATSAPP"
                      : "EMAIL";
                  return (ch === "EMAIL" ? ["EMAIL", "PUSH"] : [ch]).map(
                    (c) => (
                      <option key={c + p.id} value={c + "|" + p.id}>
                        {names[c]} · 截止 {date(p.endsAt)}
                      </option>
                    ),
                  );
                })}
              </select>
            </label>
            <label>
              赠送数量
              <input
                type="number"
                name="units"
                min={1}
                max={100000000}
                required
              />
            </label>
            <label>
              失效时间（不能超过账期结束）
              <input name="expires" type="datetime-local" required />
            </label>
            <label>
              赠送原因
              <textarea
                minLength={5}
                required
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setGrant(false)}
              >
                取消
              </button>
              <button disabled={busy || !data.periods.length}>确认赠送</button>
            </div>
          </form>
        </BillingDialog>
      )}
    </div>
  );
}
export function PricingManager({
  role,
  scopeSiteId,
}: {
  role: string;
  scopeSiteId?: string;
}) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState(false),
    [selected, setSelected] = useState<Data | null>(null),
    [baseKey, setBaseKey] = useState("");
  const command = useCommands();
  const load = async () => {
    try {
      setData(await billingApi("catalog"));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!data)
    return <section className="panel">{error || "正在读取套餐目录…"}</section>;
  const base = data.plans.find((p: Data) => p.key === baseKey);
  return (
    <div className="billing-content">
      <div className="billing-card-heading">
        <div>
          <h2>
            套餐与定价{" "}
            <span className="badge">
              {data.environment === "TEST" ? "测试环境" : "正式环境"}
            </span>
          </h2>
          <p>
            新价格以版本发布。已有订阅保留原合同，可单独为客户创建专属价格。
          </p>
        </div>
        <button
          disabled={role !== "OWNER" || busy}
          onClick={() => {
            setDraft(true);
            setBaseKey("");
          }}
        >
          新建价格版本
        </button>
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      <section className="panel">
        <h2>标准套餐</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>渠道 / 套餐</th>
                <th>额度</th>
                <th>月费</th>
                <th>销售状态</th>
              </tr>
            </thead>
            <tbody>
              {data.plans
                .filter((p: Data) => !p.scopeSiteId)
                .map((p: Data) => (
                  <tr key={p.key}>
                    <td>
                      {names[p.channel]} · {p.name}
                    </td>
                    <td>
                      {p.channel === "EMAIL"
                        ? `${p.contacts.toLocaleString()} 人 / ${p.emails.toLocaleString()} 封`
                        : `${p.units.toLocaleString()} ${p.channel === "SMS" ? "美国段" : "条"}`}
                    </td>
                    <td>{money(p.priceCents)}</td>
                    <td>
                      {p.purchasable
                        ? "可购买"
                        : p.key === "free"
                          ? "免费"
                          : "未开放新购买"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <h2>价格版本与专属价格</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>版本 / 范围</th>
                <th>月费</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.versions.map((v: Data) => (
                <tr key={v.id}>
                  <td>
                    {v.name}
                    <small>
                      {v.scopeSiteId
                        ? "仅站点 " + v.scopeSiteId
                        : "公开标准价格"}{" "}
                      · {v.key}
                    </small>
                  </td>
                  <td>{money(v.priceCents)}</td>
                  <td>
                    {names[v.state] ?? v.state}
                    {v.state === "PUBLISHED" && !v.forSale
                      ? " · 仅保留已有合同"
                      : ""}
                  </td>
                  <td>
                    <button
                      className="secondary"
                      disabled={
                        role !== "OWNER" || busy || v.state === "RETIRED"
                      }
                      onClick={() => setSelected(v)}
                    >
                      {v.state === "PUBLISHED" ? "停售新购买" : "核实并发布"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data.versions.length && <p className="muted">暂无新增价格版本。</p>}
      </section>
      <section className="panel">
        <h2>价格操作记录</h2>
        {(data.operations ?? []).map((r: Data) => (
          <p key={r.id}>
            {date(r.createdAt)} · {r.action} · {r.reason} · {r.actorId} ·{" "}
            {names[r.state] ?? r.state}
            <small>{r.id}</small>
          </p>
        ))}
        {!(data.operations ?? []).length && (
          <p className="muted">暂无价格操作记录。</p>
        )}
      </section>
      {draft && (
        <BillingDialog
          label="新建价格版本"
          busy={busy}
          onClose={() => setDraft(false)}
        >
          <h2>新建价格版本</h2>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const input: Data = {
                  environment: data.environment,
                  baseKey,
                  name: f.get("name"),
                  priceCents: Math.round(Number(f.get("price")) * 100),
                  reason: f.get("reason"),
                };
                if (f.get("site")) input.scopeSiteId = f.get("site");
                if (base?.channel === "EMAIL") {
                  input.contacts = Number(f.get("contacts"));
                  input.emails = Number(f.get("emails"));
                } else input.units = Number(f.get("units"));
                await command("prices/draft", input);
                setDraft(false);
                setNotice(
                  "草稿已保存。填写对应的 Dodo 月付商品 ID，核实金额后发布。",
                );
              });
            }}
          >
            <label>
              基础套餐
              <select
                required
                value={baseKey}
                onChange={(e) => setBaseKey(e.target.value)}
              >
                <option value="">选择额度基础</option>
                {data.plans
                  .filter((p: Data) => p.key !== "free")
                  .map((p: Data) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              显示名称
              <input name="name" required maxLength={100} />
            </label>
            <label>
              月费（USD，税前）
              <input
                name="price"
                type="number"
                min="0.01"
                step="0.01"
                max={1000000}
                required
              />
            </label>
            {base?.channel === "EMAIL" ? (
              <div key={baseKey}>
                <label>
                  联系人上限
                  <input
                    name="contacts"
                    type="number"
                    min={1}
                    defaultValue={base.contacts}
                    required
                  />
                </label>
                <label>
                  每月邮件额度
                  <input
                    name="emails"
                    type="number"
                    min={1}
                    defaultValue={base.emails}
                    required
                  />
                </label>
              </div>
            ) : (
              base && (
                <label key={baseKey}>
                  每月
                  {base.channel === "SMS" ? "美国 SMS 段数" : "WhatsApp 条数"}
                  <input
                    name="units"
                    type="number"
                    min={1}
                    defaultValue={base.units}
                    required
                  />
                </label>
              )
            )}
            <label>
              专属站点 ID（留空则为公开标准价格）
              <input
                name="site"
                defaultValue={scopeSiteId}
                readOnly={Boolean(scopeSiteId)}
                maxLength={128}
              />
            </label>
            <label>
              修改原因
              <textarea name="reason" minLength={5} maxLength={1000} required />
            </label>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setDraft(false)}
              >
                取消
              </button>
              <button disabled={busy || !base}>保存草稿</button>
            </div>
          </form>
        </BillingDialog>
      )}
      {selected && (
        <BillingDialog
          label="发布价格"
          busy={busy}
          onClose={() => setSelected(null)}
        >
          <h2>
            {selected.state === "PUBLISHED"
              ? "停售此版本的新购买"
              : "核实并发布价格"}
          </h2>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <p>
            {selected.name} · {money(selected.priceCents)} / 月
          </p>
          <p>
            已有订阅和历史价格保留。发布前将核实 Dodo
            商品的金额、币种和月付周期。
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                await command(
                  selected.state === "PUBLISHED"
                    ? "prices/retire"
                    : "prices/publish",
                  {
                    environment: data.environment,
                    priceKey: selected.key,
                    reason: f.get("reason"),
                    ...(selected.state === "PUBLISHED"
                      ? {}
                      : { productId: f.get("product") }),
                  },
                );
                setSelected(null);
                setNotice("价格版本已更新，已有订阅未被自动改价。");
              });
            }}
          >
            {selected.state !== "PUBLISHED" && (
              <label>
                Dodo 月付商品 ID
                <input name="product" required pattern="[a-zA-Z0-9_-]{1,128}" />
              </label>
            )}
            <label>
              操作原因
              <textarea name="reason" minLength={5} maxLength={1000} required />
            </label>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setSelected(null)}
              >
                取消
              </button>
              <button disabled={busy}>
                确认{selected.state === "PUBLISHED" ? "停售" : "核实发布"}
              </button>
            </div>
          </form>
        </BillingDialog>
      )}
    </div>
  );
}
