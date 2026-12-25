// 手機返回鍵防呆：先關閉打開的面板；沒有面板時提示「再按一次返回鍵離開」，避免誤按直接離開系統
type Fn = () => void;
const stack: Fn[] = [];

/** 面板打開時登記「返回」要做的事，關閉時取消登記 */
export function onBack(fn: Fn): () => void {
  stack.push(fn);
  return () => {
    const i = stack.lastIndexOf(fn);
    if (i >= 0) stack.splice(i, 1);
  };
}

let installed = false;
export function installBackGuard(toast: (msg: string) => void) {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const guard = () => history.pushState({ mciGuard: Date.now() }, '');
  guard();
  let last = 0;
  window.addEventListener('popstate', () => {
    const top = stack.pop();
    if (top) {
      top();
      guard();
      return;
    }
    const now = Date.now();
    if (now - last < 2000) {
      history.back();
      return;
    }
    last = now;
    toast('再按一次返回鍵離開');
    guard();
  });
}
