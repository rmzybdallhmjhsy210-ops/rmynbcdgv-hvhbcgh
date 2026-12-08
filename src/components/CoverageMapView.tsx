import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import type {
  FloorplanNode,
  FloorplanWall,
  RealMeasuredPoint,
  WallMaterial,
  WifiBand,
} from '../types/wifi';
import {
  computePointRssiDbm,
  rssiLabelAr,
  rssiToQualityPercent,
} from '../utils/wifiPhysics';
import { getNativeConnectionStatus, isNativeAndroid } from '../services/madarWifiBridge';

interface CoverageMapViewProps {
  nodes: FloorplanNode[];
  walls: FloorplanWall[];
  isBusy: boolean;
  onSaveFloorplan: (nodes: FloorplanNode[], walls: FloorplanWall[]) => Promise<void>;
}

type ToolMode = 'move' | 'wall' | 'inspect';

const CANVAS_W = 780;
const CANVAS_H = 450;

function rssiToColorRgb(rssi: number): [number, number, number] {
  // Smooth thermal-engineering gradient: -35 dBm (emerald) -> -60 dBm (sky/amber) -> -85 dBm (rose)
  const clamped = Math.max(-92, Math.min(-35, rssi));
  const t = (clamped + 92) / 57; // 0 (weakest) to 1 (strongest)
  if (t >= 0.65) {
    const k = (t - 0.65) / 0.35;
    return [Math.round(16 + (1 - k) * 40), Math.round(185 + k * 20), Math.round(129 - (1 - k) * 20)];
  }
  if (t >= 0.35) {
    const k = (t - 0.35) / 0.3;
    return [Math.round(245 - k * 190), Math.round(158 + k * 27), Math.round(11 + k * 98)];
  }
  const k = t / 0.35;
  return [Math.round(225 + k * 20), Math.round(45 + k * 113), Math.round(72 - k * 61)];
}

export const CoverageMapView: React.FC<CoverageMapViewProps> = ({
  nodes: initialNodes,
  walls: initialWalls,
  isBusy,
  onSaveFloorplan,
}) => {
  const nativeMode = isNativeAndroid();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [nodes, setNodes] = useState<FloorplanNode[]>(initialNodes);
  const [walls, setWalls] = useState<FloorplanWall[]>(initialWalls);
  const [measuredPoints, setMeasuredPoints] = useState<RealMeasuredPoint[]>([]);
  const [tool, setTool] = useState<ToolMode>('move');
  const [wallMaterial, setWallMaterial] = useState<WallMaterial>('brick');
  const [bandFilter, setBandFilter] = useState<'all' | WifiBand>('all');

  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [drawingWallStart, setDrawingWallStart] = useState<{ x: number; y: number } | null>(null);
  const [cursorPoint, setCursorPoint] = useState<{ x: number; y: number }>({ x: 400, y: 225 });
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    setNodes(initialNodes);
    setWalls(initialWalls);
  }, [initialNodes, initialWalls]);

  const inspectedRssi = useMemo(
    () =>
      computePointRssiDbm(
        cursorPoint.x,
        cursorPoint.y,
        nodes,
        walls,
        0.055,
        bandFilter === 'all' ? undefined : bandFilter
      ),
    [cursorPoint, nodes, walls, bandFilter]
  );

  // Render heatmap + architectural walls + AP nodes onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const step = 10;
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.ceil(CANVAS_W / step);
    offscreen.height = Math.ceil(CANVAS_H / step);
    const octx = offscreen.getContext('2d');
    if (octx) {
      const imgData = octx.createImageData(offscreen.width, offscreen.height);
      const activeFilter = bandFilter === 'all' ? undefined : bandFilter;

      for (let gy = 0; gy < offscreen.height; gy++) {
        for (let gx = 0; gx < offscreen.width; gx++) {
          const px = gx * step + step / 2;
          const py = gy * step + step / 2;
          const rssi = computePointRssiDbm(px, py, nodes, walls, 0.055, activeFilter);
          const [r, g, b] = rssiToColorRgb(rssi);
          const idx = (gy * offscreen.width + gx) * 4;
          imgData.data[idx] = r;
          imgData.data[idx + 1] = g;
          imgData.data[idx + 2] = b;
          imgData.data[idx + 3] = 155;
        }
      }
      octx.putImageData(imgData, 0, 0);
    }

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle architectural grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= CANVAS_W; x += 30) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let y = 0; y <= CANVAS_H; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(offscreen, 0, 0, CANVAS_W, CANVAS_H);

    // Draw walls
    for (const wall of walls) {
      ctx.beginPath();
      ctx.moveTo(wall.x1, wall.y1);
      ctx.lineTo(wall.x2, wall.y2);
      ctx.lineCap = 'round';
      if (wall.material === 'concrete') {
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 5;
      } else if (wall.material === 'brick') {
        ctx.strokeStyle = '#fdba74';
        ctx.lineWidth = 4;
      } else if (wall.material === 'drywall') {
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2.5;
      } else {
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 2;
      }
      ctx.stroke();
    }

    // Wall preview when drawing
    if (drawingWallStart) {
      ctx.beginPath();
      ctx.moveTo(drawingWallStart.x, drawingWallStart.y);
      ctx.lineTo(cursorPoint.x, cursorPoint.y);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw AP / Repeater nodes
    for (const node of nodes) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, 16, 0, Math.PI * 2);
      ctx.fillStyle = node.type === 'router' ? '#0284c7' : '#0d9488';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px "IBM Plex Sans Arabic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(node.label, node.x, node.y - 22);
    }

    // Draw real measured walk-test pins
    for (const mp of measuredPoints) {
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, 11, 0, Math.PI * 2);
      ctx.fillStyle = mp.rssiDbm >= -60 ? '#10b981' : mp.rssiDbm >= -72 ? '#f59e0b' : '#ef4444';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${mp.rssiDbm}`, mp.x, mp.y + 3.5);
    }

    // Probe crosshair
    ctx.beginPath();
    ctx.arc(cursorPoint.x, cursorPoint.y, 5, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }, [nodes, walls, measuredPoints, bandFilter, drawingWallStart, cursorPoint]);

  const toCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_W / rect.width;
    const scaleY = CANVAS_H / rect.height;
    return {
      x: Math.max(10, Math.min(CANVAS_W - 10, Math.round((clientX - rect.left) * scaleX))),
      y: Math.max(10, Math.min(CANVAS_H - 10, Math.round((clientY - rect.top) * scaleY))),
    };
  };

  const startPointer = (pt: { x: number; y: number }) => {
    setCursorPoint(pt);
    if (tool === 'move') {
      const hit = nodes.find((n) => Math.hypot(n.x - pt.x, n.y - pt.y) <= 28);
      if (hit) {
        setDraggingNodeId(hit.id);
      }
    } else if (tool === 'wall') {
      setDrawingWallStart(pt);
    }
  };

  const movePointer = (pt: { x: number; y: number }) => {
    setCursorPoint(pt);
    if (tool === 'move' && draggingNodeId) {
      setNodes((prev) =>
        prev.map((n) => (n.id === draggingNodeId ? { ...n, x: pt.x, y: pt.y } : n))
      );
    }
  };

  const endPointer = (pt: { x: number; y: number }) => {
    if (tool === 'move') {
      setDraggingNodeId(null);
    } else if (tool === 'wall' && drawingWallStart) {
      if (Math.hypot(pt.x - drawingWallStart.x, pt.y - drawingWallStart.y) >= 15) {
        const newWall: FloorplanWall = {
          id: `w-${Date.now()}`,
          x1: drawingWallStart.x,
          y1: drawingWallStart.y,
          x2: pt.x,
          y2: pt.y,
          material: wallMaterial,
        };
        setWalls((prev) => [...prev, newWall]);
      }
      setDrawingWallStart(null);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    startPointer(toCanvasPoint(e.clientX, e.clientY));
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    movePointer(toCanvasPoint(e.clientX, e.clientY));
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    endPointer(toCanvasPoint(e.clientX, e.clientY));
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 0) return;
    startPointer(toCanvasPoint(e.touches[0].clientX, e.touches[0].clientY));
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 0) return;
    movePointer(toCanvasPoint(e.touches[0].clientX, e.touches[0].clientY));
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const touch = e.changedTouches[0];
    endPointer(touch ? toCanvasPoint(touch.clientX, touch.clientY) : cursorPoint);
  };

  const handleRecordRealMeasurement = async () => {
    const conn = await getNativeConnectionStatus();
    if (!conn || !conn.connected) {
      setSaveMessage('اتصل بشبكة واي فاي أولاً لتسجيل قراءة الإشارة الحقيقية على الخريطة.');
      return;
    }
    const point: RealMeasuredPoint = {
      id: `mp-${Date.now()}`,
      x: cursorPoint.x,
      y: cursorPoint.y,
      rssiDbm: conn.rssiDbm,
      ssid: conn.ssid,
      measuredAt: new Date().toLocaleTimeString('ar-EG'),
    };
    setMeasuredPoints((prev) => [...prev, point]);
    setSaveMessage(`تم تثبيت قراءة حقيقية (${conn.rssiDbm} dBm) لشبكة ${conn.ssid} عند الموضع المحدد.`);
  };

  const handleAddRepeater = () => {
    const count = nodes.filter((n) => n.type === 'repeater').length + 1;
    setNodes((prev) => [
      ...prev,
      {
        id: `rep-${Date.now()}`,
        label: `مقوّي ${count}`,
        type: 'repeater',
        x: 380,
        y: 220,
        txPowerDbm: 18,
        band: '5GHz',
      },
    ]);
  };

  const handleRemoveLastRepeater = () => {
    setNodes((prev) => {
      const repeaters = prev.filter((n) => n.type === 'repeater');
      if (repeaters.length === 0) return prev;
      const lastId = repeaters[repeaters.length - 1].id;
      return prev.filter((n) => n.id !== lastId);
    });
  };

  const handleSave = async () => {
    setSaveMessage(null);
    await onSaveFloorplan(nodes, walls);
    setSaveMessage('تم حفظ مخطط التغطية والعوائق بنجاح.');
  };

  const inspectedQuality = rssiToQualityPercent(inspectedRssi);

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              خريطة التغطية اللاسلكية وتوهين الجدران
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              اسحب الراوتر أو المقوّيات لاختبار التغطية الفعلية عبر الجدران الخرسانية والزجاجية
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {nativeMode && (
              <button
                type="button"
                onClick={handleRecordRealMeasurement}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>تثبيت قراءة الهاتف الحقيقية</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleAddRepeater}
              className="px-3.5 py-2 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>إضافة مقوّي إشارة</span>
            </button>
            <button
              type="button"
              onClick={handleRemoveLastRepeater}
              className="px-3.5 py-2 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>إزالة آخر مقوّي</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleSave}
              className="px-4 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>حفظ المخطط</span>
            </button>
          </div>
        </div>

        {saveMessage && (
          <div role="status" className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            {saveMessage}
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="أداة الخريطة">
              <button
                type="button"
                onClick={() => setTool('move')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md ${
                  tool === 'move'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                تحريك الراوتر والمقوّي
              </button>
              <button
                type="button"
                onClick={() => setTool('wall')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md ${
                  tool === 'wall'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                رسم جدار عازل
              </button>
              <button
                type="button"
                onClick={() => setTool('inspect')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md ${
                  tool === 'inspect'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                فحص الإشارة
              </button>
            </div>

            {tool === 'wall' && (
              <div className="flex items-center gap-2">
                <label htmlFor="wall-mat" className="text-xs text-slate-500">
                  نوع الجدار:
                </label>
                <select
                  id="wall-mat"
                  value={wallMaterial}
                  onChange={(e) => setWallMaterial(e.target.value as WallMaterial)}
                  className="px-2.5 py-1.5 min-h-[36px] text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="concrete">خرسانة مسلحة (12 dB-)</option>
                  <option value="brick">طوب / حجر (8 dB-)</option>
                  <option value="drywall">جبس / خشب (3.5 dB-)</option>
                  <option value="glass">زجاج (2 dB-)</option>
                </select>
                <button
                  type="button"
                  onClick={() => setWalls(initialWalls)}
                  className="p-2 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                  aria-label="إعادة الجدران الافتراضية"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="عرض نطاق التغطية">
            {(['all', '2.4GHz', '5GHz'] as const).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBandFilter(b)}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md ${
                  bandFilter === b
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {b === 'all' ? 'كلا النطاقين' : b}
              </button>
            ))}
          </div>
        </div>

        {/* Interactive Canvas + Live Point Telemetry */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-9 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              data-testid="coverage-canvas"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={() => {
                setDraggingNodeId(null);
                setDrawingWallStart(null);
              }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="w-full h-auto block cursor-crosshair touch-none"
            />
          </div>

          <div className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-5 bg-slate-50/60 dark:bg-slate-950/50">
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  قراءة الإشارة عند المؤشر
                </div>
                <div className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                  {inspectedRssi} dBm
                </div>
                <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  الجودة: {rssiLabelAr(inspectedRssi)} ({inspectedQuality}%)
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  دليل الألوان والعوائق
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>تغطية ممتازة</span>
                  <span className="font-mono" dir="ltr">-35 .. -55 dBm</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>تغطية متوسطة</span>
                  <span className="font-mono" dir="ltr">-56 .. -72 dBm</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>منطقة ميتة / ضعيفة</span>
                  <span className="font-mono" dir="ltr">&lt; -75 dBm</span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
              <div>نقاط البث النشطة: <strong className="font-mono text-slate-800 dark:text-slate-200">{nodes.length}</strong></div>
              <div>الجدران المرسومة: <strong className="font-mono text-slate-800 dark:text-slate-200">{walls.length}</strong></div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
