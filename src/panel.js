/**
 * 面板：把一次巡检结果渲成一个**单文件 HTML**。
 *
 * 为什么是单文件而不是客户端插件：双击就能开，不需要装、不需要起服务、不发一个请求。
 * 勾掉的句子导出成 `{"rejected":[...]}`，下次调用 register_patrol 时传回去就是否决库。
 */

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;padding:24px;background:#141210;color:#e9e3da;
  font:15px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
.wrap{max-width:760px;margin:0 auto}
h1{font-size:19px;font-weight:600;margin:0 0 6px}
.meta{color:#9c948c;font-size:13px;margin-bottom:20px}
.card{background:#1b1816;border:1px solid #2c2724;border-radius:14px;padding:14px 16px;margin:10px 0}
.card.dropped{opacity:.42}
.row{display:flex;gap:10px;align-items:flex-start}
input[type=checkbox]{margin-top:5px;accent-color:#c9a06a;width:16px;height:16px;flex:none}
.q{font-size:15px;color:#f0eae2}
.why{color:#a89f96;font-size:13px;margin-top:6px}
.fix{color:#c9a06a;font-size:13px;margin-top:2px}
.badge{display:inline-block;font-size:12px;color:#8d857c;border:1px solid #37312d;
  border-radius:999px;padding:1px 8px;margin-right:6px}
.bar{position:sticky;bottom:0;background:#141210f2;border-top:1px solid #2c2724;
  padding:12px 0;margin-top:18px;display:flex;gap:10px;flex-wrap:wrap}
button{background:#c9a06a;color:#1a1613;border:0;border-radius:9px;padding:9px 14px;
  font-size:14px;font-weight:600;cursor:pointer}
button.ghost{background:transparent;color:#c9a06a;border:1px solid #4a3f33}
pre{background:#0f0d0c;border:1px solid #2c2724;border-radius:10px;padding:10px;
  font-size:12px;overflow:auto;max-height:180px}
.empty{color:#9c948c}
`;

/** 本地时间戳。以前用 toISOString()，面板上会比本地时间早 8 小时。 */
export function localStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function renderHtml(result, options = {}) {
  const title = options.title || "语域巡检";
  const stamp = options.generatedAt || localStamp();
  const findings = result.findings || [];

  const cards = findings
    .map(
      (f) => `<div class="card" data-id="${esc(f.id)}" data-label="${esc(f.label)}" data-excerpt="${esc(String(f.evidence).slice(0, 30))}">
  <div class="row">
    <input type="checkbox" checked aria-label="要改这一句">
    <div>
      <div class="q"><span class="badge">${esc(f.label)}</span>第 ${f.line} 行</div>
      <div class="q">「${esc(f.evidence)}」</div>
      <div class="why">为什么算：${esc(f.why)}</div>
      <div class="fix">怎么改：${esc(f.fix)}</div>
    </div>
  </div>
</div>`,
    )
    .join("\n");

  const body = findings.length
    ? cards
    : `<div class="card empty">这一类里没挑出句子。可能真的干净，也可能是判据没覆盖到——别急着下结论。</div>`;

  const stats = findings.length
    ? `扫了 ${result.stats?.lines ?? 0} 条消息，挑出 ${findings.length} 句，落在 ${result.stats?.categoriesHit ?? 0} 类里。取消勾选＝否决，导出的就是否决库。`
    : `扫了 ${result.stats?.lines ?? 0} 条消息。`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <h1>${esc(title)}</h1>
  <div class="meta">${esc(stats)}<br>生成于 ${esc(stamp)}</div>
  ${body}
  <div class="bar">
    <button id="copy">复制否决清单</button>
    <button class="ghost" id="download">下载 JSON</button>
    <button class="ghost" id="clear">全部取消</button>
  </div>
  <pre id="out">{"rejected":[]}</pre>
  <div class="meta">把这段 JSON 传给 register_patrol 的 rejected 参数，被否决的句子下次不再出现。</div>
</div>
<script>
const cards=[...document.querySelectorAll('.card[data-id]')];
const out=document.getElementById('out');
function rejected(){
  return cards.filter(c=>!c.querySelector('input').checked)
    .map(c=>({id:c.dataset.id,label:c.dataset.label||'',excerpt:c.dataset.excerpt||''}));
}
function sync(){
  cards.forEach(c=>c.classList.toggle('dropped',!c.querySelector('input').checked));
  out.textContent=JSON.stringify({rejected:rejected()},null,2);
}
cards.forEach(c=>c.querySelector('input').addEventListener('change',sync));
document.getElementById('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(out.textContent);document.getElementById('copy').textContent='已复制';}
  catch(e){document.getElementById('copy').textContent='复制失败，手动选';}
  setTimeout(()=>document.getElementById('copy').textContent='复制否决清单',1200);
};
document.getElementById('download').onclick=()=>{
  const blob=new Blob([out.textContent],{type:'application/json'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='patrol-rejected.json';a.click();
  URL.revokeObjectURL(a.href);
};
document.getElementById('clear').onclick=()=>{cards.forEach(c=>c.querySelector('input').checked=false);sync();};
sync();
</script>
</body>
</html>
`;
}
