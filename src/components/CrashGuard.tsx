// 當機保護：任何畫面錯誤都不能只剩一片黑。案件資料存在手機裡，重新載入就會回到原進度
import { Component, type ReactNode } from 'react';

export class CrashGuard extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: '' };

  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h2>⚠ 畫面發生錯誤</h2>
        <p>
          <b>案件資料還在</b>，都存在這支手機裡。按下面的按鈕就會回到原來的進度。
        </p>
        <button className="btn go full" onClick={() => location.reload()}>
          重新載入，回到案件
        </button>
        <p className="muted small">一直出現時，請截圖這個畫面回報：{this.state.error.slice(0, 160)}</p>
      </div>
    );
  }
}
