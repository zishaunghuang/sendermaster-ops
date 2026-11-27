"use client";

import { useEffect, useState } from "react";
import { MIN_PASSWORD_LENGTH } from "../lib/password-policy";
import { api } from "../lib/api";
import { Brand, Button, Card, Notice } from "./ui";

export default function SignIn({ enrolling = false }: { enrolling?: boolean }) {
  const [setup, setSetup] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [enrollment, setEnrollment] = useState<{
    qr: string;
    secret: string;
  } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);

  useEffect(() => {
    if (!enrolling) return;
    setSetup(new URLSearchParams(location.search).get("setup") ?? "");
    history.replaceState({}, "", "/");
  }, [enrolling]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (enrolling && !setup) {
    return (
      <main className="login">
        <p role="status">正在读取账号启用链接…</p>
      </main>
    );
  }

  return (
    <main className="login">
      <Card className="login-panel" aria-labelledby="login-title">
        <Brand />
        <h1 id="login-title">{setup ? "启用平台账号" : "平台管理员登录"}</h1>
        {error && <Notice tone="critical">{error}</Notice>}
        {codes.length ? (
          <>
            <h2>保存一次性恢复码</h2>
            <p>每个恢复码只能使用一次。请保存在密码管理器中。</p>
            <pre>{codes.join("\n")}</pre>
            <Button
              onClick={() => {
                location.replace("/console");
              }}
            >
              已安全保存，进入后台
            </Button>
          </>
        ) : setup ? (
          <>
            {!enrollment ? (
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () =>
                    setEnrollment(
                      await api("auth", { action: "enroll", token: setup }),
                    ),
                  )
                }
              >
                开始设置验证器
              </Button>
            ) : (
              <>
                <img
                  className="qr"
                  src={enrollment.qr}
                  alt="验证器绑定二维码"
                />
                <p className="muted">无法扫描时，手动输入密钥：</p>
                <code className="secret">{enrollment.secret}</code>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(async () => {
                      const data = await api("auth", {
                        action: "activate",
                        token: setup,
                        password: f.get("password"),
                        code: f.get("code"),
                      });
                      setCodes(data.recoveryCodes);
                    });
                  }}
                >
                  <label>
                    设置密码（至少 {MIN_PASSWORD_LENGTH} 个字符）
                    <input
                      name="password"
                      type="password"
                      minLength={MIN_PASSWORD_LENGTH}
                      maxLength={128}
                      autoComplete="new-password"
                      required
                    />
                  </label>
                  <label>
                    验证器验证码
                    <input
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      required
                    />
                  </label>
                  <Button disabled={busy}>完成绑定</Button>
                </form>
              </>
            )}
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                await api("auth", {
                  action: "login",
                  email: f.get("email"),
                  password: f.get("password"),
                  code: f.get("code"),
                  recovery: f.get("recovery") === "on",
                });
                location.replace("/console");
              });
            }}
          >
            <label>
              平台账号邮箱
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              密码
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
            <label>
              验证器验证码 / 恢复码
              <input
                name="code"
                autoComplete="one-time-code"
                required
                maxLength={80}
              />
            </label>
            <label className="checkbox">
              <input type="checkbox" name="recovery" />
              使用一次性恢复码
            </label>
            <Button disabled={busy}>
              {busy ? "正在验证…" : "登录管理后台"}
            </Button>
            <p className="muted fine">
              仅限获授权的平台管理员。没有公开注册入口。
            </p>
          </form>
        )}
      </Card>
    </main>
  );
}
