import React, { useMemo, useState } from 'react';
import type { SurroundingNetwork, WifiBand } from '../types/wifi';
import { channelToCenterFreqMHz } from '../utils/wifiPhysics';

interface SpectrumChartProps {
  networks: SurroundingNetwork[];
  band: WifiBand;
  recommendedChannel: number;
  activeManagedChannel: number;
}

const PALETTE = [
  '#0284c7',
  '#0d9488',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#2563eb',
  '#059669',
];

export const SpectrumChart: React.FC<SpectrumChartProps> = ({
  networks,
  band,
  recommendedChannel,
  activeManagedChannel,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const filtered = useMemo(
    () => networks.filter((n) => n.band === band),
    [networks, band]
  );

  const width = 920;
  const height = 270;
  const padLeft = 52;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minFreq = band === '2.4GHz' ? 2400 : 5150;
  const maxFreq = band === '2.4GHz' ? 2485 : 5845;
  const minDbm = -98;
  const maxDbm = -25;

  const freqToX = (freq: number) =>
    padLeft + ((freq - minFreq) / (maxFreq - minFreq)) * plotW;
  const dbmToY = (dbm: number) =>
    padTop + ((maxDbm - dbm) / (maxDbm - minDbm)) * plotH;

  const axisChannels =
    band === '2.4GHz'
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
      : [36, 40, 44, 48, 52, 60, 100, 149, 153, 157, 161, 165];

  const dbmTicks = [-30, -45, -60, -75, -90];

  const recFreq = channelToCenterFreqMHz(band, recommendedChannel);
  const recX = freqToX(recFreq);

  const curves = useMemo(() => {
    return filtered.map((net, idx) => {
      const center = channelToCenterFreqMHz(band, net.channel);
      const halfSpan = net.widthMHz / 2;
      const skirt = band === '2.4GHz' ? 2.5 : 4;
      const xLeftOuter = freqToX(Math.max(minFreq, center - halfSpan - skirt));
      const xLeftInner = freqToX(Math.max(minFreq, center - halfSpan * 0.62));
      const xCenter = freqToX(center);
      const xRightInner = freqToX(Math.min(maxFreq, center + halfSpan * 0.62));
      const xRightOuter = freqToX(Math.min(maxFreq, center + halfSpan + skirt));

      const yBase = dbmToY(-95);
      const yPeak = dbmToY(Math.max(-92, Math.min(-28, net.rssiDbm)));

      const d = [
        `M ${xLeftOuter.toFixed(1)} ${yBase.toFixed(1)}`,
        `C ${xLeftInner.toFixed(1)} ${yBase.toFixed(1)}, ${xLeftInner.toFixed(1)} ${yPeak.toFixed(1)}, ${xCenter.toFixed(1)} ${yPeak.toFixed(1)}`,
        `C ${xRightInner.toFixed(1)} ${yPeak.toFixed(1)}, ${xRightInner.toFixed(1)} ${yBase.toFixed(1)}, ${xRightOuter.toFixed(1)} ${yBase.toFixed(1)}`,
      ].join(' ');

      const fillD = `${d} L ${xLeftOuter.toFixed(1)} ${yBase.toFixed(1)} Z`;
      const color = net.isManaged ? '#0284c7' : PALETTE[(idx + 1) % PALETTE.length];

      return {
        net,
        d,
        fillD,
        xCenter,
        yPeak,
        color,
      };
    });
  }, [filtered, band, minFreq, maxFreq]);

  const hoveredCurve = curves.find((c) => c.net.id === hoveredId) || null;

  return (
    <div className="relative w-full" data-testid="spectrum-chart">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex items-center gap-4">
          <span>
            النطاق المعروض: <strong className="font-mono text-slate-900 dark:text-slate-100" dir="ltr">{band}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            قناتك الحالية: <strong className="font-mono text-sky-700 dark:text-sky-400" dir="ltr">CH {activeManagedChannel}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            القناة المثلى: <strong className="font-mono text-emerald-700 dark:text-emerald-400" dir="ltr">CH {recommendedChannel}</strong>
          </span>
        </div>
        {hoveredCurve && (
          <div className="font-mono text-xs text-slate-800 dark:text-slate-200" dir="ltr">
            {hoveredCurve.net.ssid} · CH {hoveredCurve.net.channel} ({hoveredCurve.net.widthMHz}MHz) · {hoveredCurve.net.rssiDbm} dBm
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[640px] select-none"
          role="img"
          aria-label={`مخطط الطيف الترددي لنطاق ${band}`}
        >
          {/* Horizontal dBm grid lines */}
          {dbmTicks.map((dbm) => {
            const y = dbmToY(dbm);
            return (
              <g key={dbm}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  direction="ltr"
                  className="fill-slate-500 dark:fill-slate-400 font-mono text-[10px]"
                >
                  {dbm}
                </text>
              </g>
            );
          })}

          {/* Noise floor baseline */}
          <line
            x1={padLeft}
            y1={dbmToY(-95)}
            x2={width - padRight}
            y2={dbmToY(-95)}
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1"
          />

          {/* Optimal channel marker band */}
          <line
            x1={recX}
            y1={padTop}
            x2={recX}
            y2={dbmToY(-95)}
            stroke="#10b981"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
          <text
            x={recX}
            y={padTop - 8}
            textAnchor="middle"
            direction="ltr"
            className="fill-emerald-700 dark:fill-emerald-400 font-mono text-[10px] font-semibold"
          >
            OPT CH {recommendedChannel}
          </text>

          {/* Vertical channel axis labels */}
          {axisChannels.map((ch) => {
            const x = freqToX(channelToCenterFreqMHz(band, ch));
            const isActive = ch === activeManagedChannel;
            return (
              <g key={ch}>
                <line
                  x1={x}
                  y1={padTop}
                  x2={x}
                  y2={dbmToY(-95)}
                  className="stroke-slate-100 dark:stroke-slate-800/70"
                  strokeWidth="1"
                />
                <text
                  x={x}
                  y={height - 14}
                  textAnchor="middle"
                  className={`font-mono text-[11px] ${
                    isActive
                      ? 'fill-sky-700 dark:fill-sky-400 font-bold'
                      : 'fill-slate-500 dark:fill-slate-400'
                  }`}
                >
                  {ch}
                </text>
              </g>
            );
          })}

          {/* Network signal envelopes */}
          {curves.map(({ net, d, fillD, xCenter, yPeak, color }) => {
            const isHovered = hoveredId === net.id;
            const dimmed = hoveredId !== null && !isHovered;
            return (
              <g
                key={net.id}
                className="cursor-pointer transition-opacity duration-150"
                style={{ opacity: dimmed ? 0.25 : 1 }}
                onMouseEnter={() => setHoveredId(net.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <path
                  d={fillD}
                  fill={color}
                  fillOpacity={net.isManaged ? 0.22 : isHovered ? 0.2 : 0.08}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={net.isManaged || isHovered ? 2.5 : 1.75}
                />
                <text
                  x={xCenter}
                  y={Math.max(padTop + 10, yPeak - 6)}
                  textAnchor="middle"
                  className="font-mono text-[10px] font-semibold stroke-white dark:stroke-slate-900"
                  strokeWidth="3"
                  paintOrder="stroke"
                  fill={color}
                >
                  {net.isManaged ? `${net.ssid} (أنت)` : net.ssid.slice(0, 14)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
