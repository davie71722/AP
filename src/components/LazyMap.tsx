// 地圖延後載入；載入失敗（離線、剛更新版本）只顯示提示，不影響其他操作
import { Component, lazy, Suspense, type ComponentProps, type ReactNode } from 'react';

const MapView = lazy(() => import('./MapView').then((m) => ({ default: m.MapView })));

class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return <p className="small muted map-note">地圖無法載入：請重新整理頁面，或改用 GPS、搜尋、快選設定位置</p>;
    return this.props.children;
  }
}

export function LazyMap(props: ComponentProps<typeof MapView>) {
  return (
    <MapBoundary>
      <Suspense fallback={<div className="empty">地圖載入中…</div>}>
        <MapView {...props} />
      </Suspense>
    </MapBoundary>
  );
}
