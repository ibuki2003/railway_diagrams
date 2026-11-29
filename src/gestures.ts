// 時間軸の操作: ホイール/ピンチで拡大縮小、ドラッグ/横スクロールで移動。

import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import type { View } from "./Diagram";

const MIN_PX_PER_MIN = 0.3;
const MAX_PX_PER_MIN = 60;
/** これ以上動いたらタップ (クリック) ではなくドラッグとみなす */
const DRAG_THRESHOLD = 4;

const clampScale = (k: number) => Math.min(MAX_PX_PER_MIN, Math.max(MIN_PX_PER_MIN, k));

/** 画面上の x (要素の左端基準) にある時刻 anchor を保ったまま倍率を変える */
function zoomAt(v: View, x: number, pxPerMin: number, xAfter = x): View {
  const k = clampScale(pxPerMin);
  const t = v.t0 + x / v.pxPerMin;
  return { pxPerMin: k, t0: t - xAfter / k };
}

/**
 * el 上の操作で view を更新する。ドラッグやピンチの直後のクリックは
 * 選択操作にならないよう握りつぶす。
 */
export function useTimeAxisGestures(
  ref: RefObject<HTMLElement | null>,
  view: View,
  setView: Dispatch<SetStateAction<View>>,
) {
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    const el = ref.current!;
    const left = () => el.getBoundingClientRect().left;

    type Pt = { x: number; y: number };
    const pointers = new Map<number, Pt>();
    // 指の本数が変わるたびに取り直す、操作開始時の状態
    let start = { view: viewRef.current, pts: new Map<number, Pt>() };
    let moved = false;
    const snapshot = () => {
      start = { view: viewRef.current, pts: new Map(pointers) };
    };

    const onDown = (e: PointerEvent) => {
      if (pointers.size === 0) moved = false;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      snapshot();
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const ids = [...start.pts.keys()].filter((id) => pointers.has(id));
      const v = start.view;
      if (ids.length >= 2) {
        const [p0, p1] = ids.slice(0, 2).map((id) => start.pts.get(id)!);
        const [q0, q1] = ids.slice(0, 2).map((id) => pointers.get(id)!);
        const d0 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const d1 = Math.hypot(q1.x - q0.x, q1.y - q0.y);
        if (d0 < 1) return;
        moved = true;
        const l = left();
        setView(zoomAt(v, (p0.x + p1.x) / 2 - l, v.pxPerMin * (d1 / d0), (q0.x + q1.x) / 2 - l));
      } else if (ids.length === 1) {
        const dx = e.clientX - start.pts.get(ids[0])!.x;
        if (Math.abs(dx) > DRAG_THRESHOLD) moved = true;
        if (moved) setView({ ...v, t0: v.t0 - dx / v.pxPerMin });
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      snapshot();
    };
    const onClickCapture = (e: MouseEvent) => {
      if (moved) e.stopPropagation();
      moved = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // 描画を待たずに続けて届くので、最新の view に積み上げる
      const x = e.clientX - left();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        setView((v) => ({ ...v, t0: v.t0 + (e.deltaX || e.deltaY) / v.pxPerMin }));
      } else {
        setView((v) => zoomAt(v, x, v.pxPerMin * Math.exp(-e.deltaY * 0.002)));
      }
    };

    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClickCapture, { capture: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClickCapture, { capture: true });
      el.removeEventListener("wheel", onWheel);
    };
  }, [ref, setView]);
}
