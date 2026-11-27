"use client";

import Script from "next/script";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { polarisScriptIntegrity, polarisScriptUrl } from "../lib/polaris";

const Polaris = createContext<"native" | "pending" | "ready">("native");
const polarisElements = [
  "s-section",
  "s-button",
  "s-badge",
  "s-banner",
  "s-select",
  "s-option",
];

export function PolarisRuntime({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);

  return (
    <Polaris.Provider value={ready ? "ready" : "pending"}>
      <Script
        src={polarisScriptUrl}
        integrity={polarisScriptIntegrity}
        crossOrigin="anonymous"
        strategy="afterInteractive"
        onReady={() => {
          void Promise.all(
            polarisElements.map((tag) => customElements.whenDefined(tag)),
          ).then(() => setReady(true));
        }}
      />
      {children}
    </Polaris.Provider>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        S
      </span>
      <strong>
        SenderMaster<small>平台运营</small>
      </strong>
    </div>
  );
}

export function PageHeader({
  title,
  breadcrumb,
  action,
}: {
  title: string;
  breadcrumb?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        {breadcrumb && (
          <nav aria-label="面包屑" className="breadcrumb">
            {breadcrumb}
          </nav>
        )}
        <h1>{title}</h1>
      </div>
      {action}
    </header>
  );
}

export function Card({
  className = "",
  children,
  ...rest
}: ComponentPropsWithoutRef<"section">) {
  const polaris = useContext(Polaris) !== "native";
  const content = <div className="card-body">{children}</div>;
  return (
    <section className={`panel ${className}`} {...rest}>
      {polaris
        ? createElement("s-section", { padding: "none" }, content)
        : content}
    </section>
  );
}

export function DataTable({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function FilterBar(props: ComponentPropsWithoutRef<"form">) {
  return <form {...props} className="toolbar" />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

type Tone = "neutral" | "success" | "warning" | "critical" | "info";

export function StatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  const polaris = useContext(Polaris) === "ready";
  return polaris ? (
    createElement("s-badge", { tone }, children)
  ) : (
    <span className={`badge badge-${tone}`}>{children}</span>
  );
}

export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: Exclude<Tone, "neutral">;
}) {
  const polaris = useContext(Polaris) === "ready";
  return (
    <div
      className={polaris ? "ops-notice" : `ops-notice notice notice-${tone}`}
      role={polaris ? undefined : tone === "critical" ? "alert" : "status"}
    >
      {polaris ? createElement("s-banner", { tone }, children) : children}
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({
  className,
  type,
  onClick,
  disabled,
  children,
  "aria-label": label,
  ...rest
}: ButtonProps) {
  const polaris = useContext(Polaris) === "ready";
  const submit = useRef<HTMLButtonElement>(null);
  const buttonType = type ?? (onClick ? "button" : "submit");
  if (
    !polaris ||
    className?.split(" ").includes("link") ||
    rest["aria-pressed"] !== undefined
  ) {
    return (
      <button
        {...rest}
        className={className}
        type={buttonType}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
      >
        {children}
      </button>
    );
  }

  const critical = className?.split(" ").includes("danger-button");
  const secondary = className?.split(" ").includes("secondary");
  return (
    <>
      {buttonType === "submit" && (
        <button type="submit" hidden ref={submit} disabled={disabled} />
      )}
      {createElement(
        "s-button",
        {
          ...rest,
          className,
          type: buttonType === "reset" ? "reset" : "button",
          disabled,
          accessibilityLabel: label,
          tone: critical ? "critical" : undefined,
          variant: secondary || critical ? "secondary" : "primary",
          onClick: (event: React.MouseEvent<HTMLElement>) => {
            onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
            if (!event.defaultPrevented && !disabled) submit.current?.click();
          },
        },
        children,
      )}
    </>
  );
}

type Option = { value: string; label: string };

export function SelectField({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const polaris = useContext(Polaris) === "ready";

  return (
    <div className="ops-select">
      {polaris ? (
        createElement(
          "s-select",
          {
            label,
            value,
            disabled,
            onChange: (event: Event) =>
              onChange((event.currentTarget as HTMLSelectElement).value),
          },
          options.map((option) =>
            createElement(
              "s-option",
              {
                key: option.value,
                value: option.value,
                selected: option.value === value,
              },
              option.label,
            ),
          ),
        )
      ) : (
        <label className="select-field">
          {label}
          <select
            disabled={disabled}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function Dialog({
  label,
  busy,
  onClose,
  className = "",
  returnFocus,
  children,
}: {
  label: string;
  busy: boolean;
  onClose: () => void;
  className?: string;
  returnFocus?: HTMLElement;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = returnFocus ?? document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
      const control =
        opener.shadowRoot?.querySelector<HTMLElement>("button") ?? opener;
      control.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`ops-dialog ${className}`}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

export function Tabs({
  label,
  tabs,
  selected,
  onChange,
}: {
  label: string;
  tabs: readonly string[];
  selected: string;
  onChange: (tab: string) => void;
}) {
  return (
    <div className="ops-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab}
          id={`merchant-tab-${index}`}
          type="button"
          role="tab"
          aria-controls="merchant-tab-panel"
          aria-selected={selected === tab}
          tabIndex={selected === tab ? 0 : -1}
          onClick={() => onChange(tab)}
          onKeyDown={(event) => {
            const next = {
              ArrowLeft: (index + tabs.length - 1) % tabs.length,
              ArrowRight: (index + 1) % tabs.length,
              Home: 0,
              End: tabs.length - 1,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            onChange(tabs[next]);
            event.currentTarget.parentElement
              ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
              [next]?.focus();
          }}
        >
          {tab}
        </button>
      ))}
    </div>
  );
}
