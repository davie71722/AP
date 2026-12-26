// 逐格離線算圖：自己控制每一格的捲動、手指位置與點擊漣漪，用 2 倍截圖組成
// 畫面是真的在動（不是截圖切換），而且保有完整解析度
const fs = require('fs');

const FPS = 25;
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

const OVERLAY = `(${(() => {
  const d = document.createElement('div');
  d.id = '__fg';
  d.style.cssText = 'position:fixed;left:-99px;top:-99px;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:radial-gradient(circle at 36% 32%,rgba(255,255,255,.92),rgba(255,255,255,.45) 62%,rgba(255,255,255,.3));border:2px solid rgba(255,255,255,.98);box-shadow:0 3px 14px rgba(0,0,0,.65);z-index:2147483647;pointer-events:none;opacity:0';
  const r = document.createElement('div');
  r.id = '__rp';
  r.style.cssText = 'position:fixed;left:-99px;top:-99px;border-radius:50%;border:3px solid #58a6ff;z-index:2147483646;pointer-events:none;opacity:0';
  document.documentElement.append(d, r);
  // 每一格由外部設定狀態，不用 CSS 動畫，時間才精準
  window.__fg = {
    set(x, y, op, sc) { d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.opacity = op; d.style.transform = `scale(${sc})`; },
    ripple(x, y, rad, op) { r.style.left = x + 'px'; r.style.top = y + 'px'; r.style.width = r.style.height = rad * 2 + 'px'; r.style.margin = `-${rad}px 0 0 -${rad}px`; r.style.opacity = op; },
  };
}).toString()})()`;

class Reel {
  constructor(pg, dir) {
    this.pg = pg; this.dir = dir; this.n = 0; this.list = [];
    this.fx = 195; this.fy = 700; this.fop = 0;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  async ensure() { if (!(await this.pg.evaluate(() => !!window.__fg))) await this.pg.evaluate(OVERLAY); }
  /** 畫一格 */
  async shot(dur = 1 / FPS) {
    const name = `${String(this.n++).padStart(5, '0')}.jpg`;
    await this.pg.screenshot({ path: `${this.dir}/${name}`, type: 'jpeg', quality: 92 });
    this.list.push([name, dur]);
    return name;
  }
  /** 靜止：重複上一格（只佔一個檔案） */
  hold(sec) { if (this.list.length) this.list[this.list.length - 1][1] += sec; }
  async setFinger(x, y, op = 1, sc = 1) {
    this.fx = x; this.fy = y; this.fop = op;
    await this.pg.evaluate(([x, y, o, s]) => window.__fg.set(x, y, o, s), [x, y, String(op), sc]);
  }
  async ripple(x, y, rad, op) { await this.pg.evaluate(([x, y, r, o]) => window.__fg.ripple(x, y, r, String(o)), [x, y, rad, op]); }
  /** 手指移到某點（逐格內插） */
  async moveTo(x, y, sec = 0.5) {
    const N = Math.max(2, Math.round(sec * FPS));
    const [x0, y0, o0] = [this.fx, this.fy, this.fop];
    for (let i = 1; i <= N; i++) {
      const k = ease(i / N);
      await this.setFinger(x0 + (x - x0) * k, y0 + (y - y0) * k, o0 + (1 - o0) * Math.min(1, i / 5));
      await this.shot();
    }
  }
  /** 點擊：縮放＋漣漪，中途真的觸發 click */
  async tapHere(doClick) {
    const N = 11;
    for (let i = 0; i < N; i++) {
      const k = i / (N - 1);
      await this.setFinger(this.fx, this.fy, 1, i < 3 ? 0.72 : 1);
      await this.ripple(this.fx, this.fy, 12 + 44 * k, k < 0.15 ? 0 : (1 - k) * 0.95);
      if (i === 2 && doClick) await doClick();
      await this.shot();
    }
    await this.ripple(-99, -99, 0, 0);
  }
  /** 平滑捲動 */
  async scrollBy(dy, sec = 0.9, sel) {
    const N = Math.max(2, Math.round(sec * FPS));
    const s0 = await this.pg.evaluate((s) => (s ? document.querySelector(s) : document.scrollingElement).scrollTop, sel ?? null);
    for (let i = 1; i <= N; i++) {
      const v = s0 + dy * ease(i / N);
      await this.pg.evaluate(([v, s]) => ((s ? document.querySelector(s) : document.scrollingElement).scrollTop = v), [v, sel ?? null]);
      // 手指跟著一起移動（模擬滑動）
      await this.setFinger(this.fx, this.fy - (dy > 0 ? 1 : -1) * Math.min(150, Math.abs(dy)) * ease(i / N) / 3, 1);
      await this.shot();
    }
  }
  /** 平滑捲到某元素（置中），回傳是否找到 */
  async scrollToEl(sel, sec = 1.0, box) {
    const l = this.pg.locator(sel).first();
    if (!(await l.count())) return false;
    const d = await l.evaluate((el, b) => {
      const c = b ? document.querySelector(b) : document.scrollingElement;
      const r = el.getBoundingClientRect();
      const cr = b ? c.getBoundingClientRect() : { top: 0, height: innerHeight };
      return r.top - cr.top - cr.height / 2 + r.height / 2;
    }, box ?? null);
    await this.scrollBy(d, sec, box);
    return true;
  }

  /** 逐字輸入 */
  async type(sel, text, perChar = 0.1) {
    for (const ch of text) {
      await this.pg.locator(sel).first().type(ch);
      const N = Math.max(1, Math.round(perChar * FPS));
      for (let i = 0; i < N; i++) await this.shot();
    }
  }
  write(path) {
    const L = [];
    for (const [f, d] of this.list) L.push(`file '${this.dir}/${f}'`, `duration ${d.toFixed(4)}`);
    L.push(`file '${this.dir}/${this.list[this.list.length - 1][0]}'`);
    fs.writeFileSync(path, L.join('\n') + '\n');
    return this.list.reduce((a, x) => a + x[1], 0);
  }
}
module.exports = { Reel, FPS, OVERLAY };
