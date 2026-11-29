// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/enhancedCharts.js (Planner 92d154d2c, 2026-11-24) — keep the two identical;
// change it there first, then copy. Types: enhancedCharts.d.ts.
import { init, use } from 'echarts/core';
import { CustomChart, HeatmapChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

use([CustomChart, HeatmapChart, DataZoomComponent, GridComponent, TooltipComponent, VisualMapComponent, SVGRenderer]);

const mounted = new Map();
const cleanup = new MutationObserver(records => {
  if (!records.some(record => record.removedNodes.length)) return;
  for (const [element, dispose] of mounted) {
    if (!element.isConnected) dispose();
  }
});

const axisLabel = { color: '#a9b8d9', overflow: 'truncate', width: 84 };
const gridLine = { lineStyle: { color: 'rgba(145, 166, 216, 0.14)' } };
const tooltip = { renderMode: 'richText', confine: true, trigger: 'item', backgroundColor: '#242b42', textStyle: { color: '#eef2ff' } };

function heatmap(chart) {
  const names = chart.series.map(s => s.name || 'Value');
  const data = chart.series.flatMap((s, y) => s.values.flatMap((value, x) => value === null ? [] : [[x, y, value]]));
  const values = data.map(point => point[2]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  return {
    grid: { top: 12, bottom: 78, left: 92, right: 12 },
    xAxis: { type: 'category', data: chart.x, axisLabel, splitArea: { show: true } },
    yAxis: { type: 'category', data: names, inverse: true, axisLabel },
    visualMap: {
      min, max: min === max ? max + (Math.abs(max) * 0.1 || 1) : max,
      orient: 'horizontal', left: 'center', bottom: 4, calculable: true, itemWidth: 10, itemHeight: 112,
      textStyle: { color: '#a9b8d9' }, inRange: { color: ['#253451', '#406fa5', '#79dce7'] }
    },
    tooltip: { ...tooltip, formatter: ({ value: [x, y, value] }) => `${names[y]} · ${chart.x[x]} · ${value}${chart.unit ? ' ' + chart.unit : ''}` },
    series: [{
      type: 'heatmap', data,
      label: { show: chart.x.length < 9, color: '#fff', textBorderColor: '#243455', textBorderWidth: 2 },
      itemStyle: { borderColor: '#20283e', borderWidth: 2, borderRadius: 6 },
      emphasis: { itemStyle: { borderColor: '#fff', borderWidth: 2 } }
    }]
  };
}

function timeline(chart) {
  const data = chart.entries.map((item, i) => [i, Date.parse(item.start), Date.parse(item.end)]);
  return {
    grid: { top: 12, bottom: 65, left: 92, right: 18 },
    xAxis: {
      type: 'time', axisLabel: { ...axisLabel, hideOverlap: true }, splitLine: { show: true, ...gridLine },
      min: Math.min(...data.map(d => d[1])) - 43200000,
      max: Math.max(...data.map(d => d[2])) + 43200000
    },
    yAxis: { type: 'category', inverse: true, data: chart.entries.map(item => item.label), axisLabel },
    tooltip: {
      ...tooltip,
      formatter: ({ dataIndex }) => {
        const { label, start, end, status } = chart.entries[dataIndex];
        return `${label}\n${start} → ${end}${status ? ' · ' + status : ''}`;
      }
    },
    dataZoom: [{ type: 'slider', xAxisIndex: 0, bottom: 5, height: 20, filterMode: 'none', textStyle: { color: '#a9b8d9' } }],
    series: [{
      type: 'custom', data, encode: { x: [1, 2], y: 0 },
      renderItem(params, api) {
        const start = api.coord([api.value(1), api.value(0)]);
        const end = api.coord([api.value(2), api.value(0)]);
        const { x, width } = params.coordSys;
        const left = Math.max(x, start[0] - 3);
        const right = Math.min(x + width, Math.max(end[0], start[0] + 3));
        if (right <= left) return;
        const blocked = chart.entries[params.dataIndex].status === 'blocked';
        return {
          type: 'rect', shape: { x: left, y: start[1] - 6, width: right - left, height: 12, r: 6 },
          style: { fill: blocked ? '#e58ab2' : '#79c9ef' },
          emphasis: { style: { stroke: '#fff', lineWidth: 1 } }
        };
      }
    }]
  };
}

export function mountEnhancedChart(element, chart) {
  const instance = init(element, null, { renderer: 'svg' });
  const resize = new ResizeObserver(() => {
    if (element.clientWidth && element.clientHeight) instance.resize();
  });
  const dispose = () => {
    resize.disconnect();
    instance.dispose();
    mounted.delete(element);
    if (!mounted.size) cleanup.disconnect();
  };
  try {
    instance.setOption({
      animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 350, useUTC: true,
      ...(chart.type === 'heatmap' ? heatmap(chart) : timeline(chart))
    });
    mounted.set(element, dispose);
    resize.observe(element);
    cleanup.observe(document.body, { childList: true, subtree: true });
  } catch (error) {
    dispose();
    throw error;
  }
}
