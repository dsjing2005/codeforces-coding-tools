import { useState, type FormEvent } from "react";
import { modelLabel, type ModelSelection } from "./model";

export function SourceAuthorization({ configured, onAuthorize }: {
  configured: boolean;
  onAuthorize: (key: string, secret: string) => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      if (await onAuthorize(key.trim(), secret.trim())) { setKey(""); setSecret(""); }
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel sync-panel">
    <h2>提交源码</h2>
    <details className="review-materials">
      <summary>{configured ? "更新源码授权" : "授权同步自己的源码"}</summary>
      <p>在 <a href="https://codeforces.com/settings/api" target="_blank" rel="noreferrer">Codeforces API 设置</a> 生成当前账号的密钥。授权后会补同步历史提交。</p>
      <form className="review-form" onSubmit={(event) => void submit(event)} autoComplete="off">
        <label>API Key <input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} required /></label>
        <label>API Secret <input type="password" autoComplete="new-password" value={secret} onChange={(event) => setSecret(event.target.value)} required /></label>
        <button className="button small" disabled={busy || !key.trim() || !secret.trim()}>保存授权并同步</button>
      </form>
    </details>
  </section>;
}

export function ModelSettings({ model, busy, onBind, onUnbind }: {
  model: ModelSelection;
  busy: boolean;
  onBind: (key: string) => Promise<boolean>;
  onUnbind: () => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const cloud = model.source === "deepseek";

  async function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onBind(key.trim())) setKey("");
  }

  return <section className="panel sync-panel">
    <h2>AI 模型</h2>
    <p role="status">提示、题解和复盘将使用　{modelLabel(model)}</p>
    <details className="review-materials">
      <summary>{cloud ? "管理 DeepSeek API Key" : "绑定 DeepSeek API Key"}</summary>
      <p>绑定后，提示、题解和复盘都会消耗 DeepSeek API 额度。题卡提示和题解只发送题面材料。复盘还会发送笔记、追问答案、首次提交和首次 AC 的完整源码，以及两者之间的相邻版本改动。有候选变式时会附上题库标注。复盘补练题时会附上原题建议、本题任务和作答结果。解绑或更新 Key 会取消所有尚未发送的云端任务。</p>
      <form className="review-form" onSubmit={(event) => void bind(event)} autoComplete="off">
        <label>DeepSeek API Key <input type="password" autoComplete="new-password" value={key}
          onChange={(event) => setKey(event.target.value)} maxLength={256} disabled={busy} required /></label>
        <div className="action-inline">
          <button className="button small" disabled={busy || !key.trim()}>
            {cloud ? "更新 Key" : "绑定并启用云端"}</button>
          {cloud && <button type="button" className="button small subtle" disabled={busy}
            onClick={async () => { if (await onUnbind()) setKey(""); }}>解绑并切回本地</button>}
        </div>
      </form>
    </details>
  </section>;
}
